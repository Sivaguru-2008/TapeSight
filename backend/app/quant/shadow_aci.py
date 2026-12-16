"""Unbiased 5-second Shadow-Probe Adaptive Conformal Inference (Gibbs & Candes, NeurIPS 2021).

Every probe interval a virtual Buy and Sell probe of q0 lots is spawned. After the probe
horizon the realised adverse mid drift is measured; the residual against the online ridge
point-prediction feeds a sliding conformal buffer, and alpha_t adapts so empirical coverage
tracks 1 - alpha_target even under non-stationarity.
"""
from __future__ import annotations

import math
from collections import deque
from dataclasses import dataclass

import numpy as np

from ..microstructure.orderbook import MarketState, side_sign


@dataclass
class ShadowProbe:
    side: str
    phi: np.ndarray
    d_hat: float
    mid0: float
    due_tick: int
    due_time: float
    spawned_tick: int
    spot0: float = 0.0
    delta0: float = 0.0


class OnlineRidge:
    """Recursive least squares with L2 prior (equivalent to online ridge regression)."""

    def __init__(self, dim: int, lam: float = 5.0, w0=None):
        self.P = np.eye(dim) / lam
        self.w = np.zeros(dim) if w0 is None else np.asarray(w0, float)

    def predict(self, phi: np.ndarray) -> float:
        return float(self.w @ phi)

    def update(self, phi: np.ndarray, y: float, forget: float = 0.995) -> None:
        Pphi = self.P @ phi
        k = Pphi / (forget + phi @ Pphi)
        self.w = self.w + k * (y - self.w @ phi)
        self.P = (self.P - np.outer(k, Pphi)) / forget


def phi_vector(state: MarketState, side: str) -> np.ndarray:
    return np.array([
        1.0,
        state.spread_bps,
        max(0.0, state.ofi_against_for(side)),
        math.log(1.0 / max(state.depth_ratio, 1e-6)),
        state.basis_bps,
    ])


class ShadowACI:
    def __init__(
        self,
        alpha_target: float = 0.10,
        gamma: float = 0.025,
        window: int = 200,
        q0: float = 25.0,
        probe_every_ticks: int = 10,
        horizon_ticks: int = 15,
        probe_every_sec: float = 5.0,
        horizon_sec: float = 10.0,
        clock: str = "ticks",
        seed: int = 11,
    ):
        self.alpha_target = alpha_target
        self.gamma = gamma
        self.W = window
        self.q0 = q0
        self.alpha_t = alpha_target
        rng = np.random.default_rng(seed)
        self.buffer: deque[float] = deque(rng.normal(2.0, 3.5, window).tolist(), maxlen=window)
        # sensible economic prior: drift grows with spread, opposing flow and thin depth
        self.model = OnlineRidge(5, lam=5.0, w0=[0.5, 0.15, 6.0, 3.0, 0.05])
        self.pending: list[ShadowProbe] = []
        self.probe_every_ticks = probe_every_ticks
        self.horizon_ticks = horizon_ticks
        self.probe_every_sec = probe_every_sec
        self.horizon_sec = horizon_sec
        self.clock = clock
        self._last_spawn_tick = -10**9
        self._last_spawn_time = -1e18
        self.n_real = 0
        self.n_covered = 0
        self.n_scored = 0
        self.history: deque[dict] = deque(maxlen=300)
        self.last_q = self.q_conf()

    # --------------------------------------------------------------- conformal
    def q_conf(self) -> float:
        a = float(np.clip(self.alpha_t, 0.01, 0.45))
        return float(np.quantile(np.fromiter(self.buffer, float), 1.0 - a))

    def predict_drift_bps(self, side: str, state: MarketState) -> float:
        return max(0.0, self.model.predict(phi_vector(state, side)))

    def upper_bound_bps(self, side: str, qty: float, state: MarketState) -> float:
        c_book = state.book_walk_bps(side, qty)
        d_hat = self.predict_drift_bps(side, state)
        return max(state.spread_bps / 2.0, c_book + d_hat + max(0.0, self.q_conf()))

    @property
    def warmup_progress(self) -> float:
        return min(1.0, self.n_real / self.W)

    @property
    def empirical_coverage(self) -> float:
        return self.n_covered / self.n_scored if self.n_scored else float("nan")

    def step(self, phi: np.ndarray, actual_cost: float) -> dict:
        """One ACI update for a resolved probe with features phi and realised adverse cost."""
        d_hat = max(0.0, self.model.predict(phi))
        q = self.q_conf()
        err = 1.0 if actual_cost > d_hat + q else 0.0
        self.n_scored += 1
        self.n_covered += int(err == 0.0)
        self.alpha_t = float(np.clip(self.alpha_t + self.gamma * (self.alpha_target - err), 0.005, 0.45))
        self.buffer.append(actual_cost - d_hat)
        self.model.update(phi, actual_cost)
        self.n_real += 1
        self.last_q = self.q_conf()
        rec = {"d_hat": round(d_hat, 3), "actual": round(actual_cost, 3), "bound": round(d_hat + q, 3), "covered": err == 0.0, "alpha_t": round(self.alpha_t, 4)}
        self.history.append(rec)
        return rec

    # --------------------------------------------------------------- probes
    def on_tick(self, state: MarketState) -> list[dict]:
        """Spawn probes on schedule and resolve due ones. Returns resolved probe records."""
        resolved = []
        if not state.book.valid:
            return resolved
        mid = state.mid
        t, now = state.tick, state.sim_time
        still = []
        for p in self.pending:
            due = (t >= p.due_tick) if self.clock == "ticks" else (now >= p.due_time)
            if due:
                move = mid - p.mid0
                if state.is_option and p.spot0 > 0:
                    # options income books are delta-hedged: adverse drift = hedged premium move
                    move -= p.delta0 * (state.spot_price - p.spot0)
                cost = -side_sign(p.side) * move / p.mid0 * 1e4
                rec = self.step(p.phi, cost)
                rec.update(side=p.side, tick=t)
                resolved.append(rec)
            else:
                still.append(p)
        self.pending = still
        spawn = (t - self._last_spawn_tick >= self.probe_every_ticks) if self.clock == "ticks" else (now - self._last_spawn_time >= self.probe_every_sec)
        if spawn:
            self._last_spawn_tick, self._last_spawn_time = t, now
            for side in ("buy", "sell"):
                phi = phi_vector(state, side)
                self.pending.append(ShadowProbe(side, phi, max(0.0, self.model.predict(phi)), mid, t + self.horizon_ticks, now + self.horizon_sec, t,
                                                state.spot_price, float(state.greeks.get("delta", 0.0)) if state.is_option else 0.0))
        return resolved

    def snapshot(self) -> dict:
        cov = self.empirical_coverage
        return {
            "alpha_t": round(self.alpha_t, 4),
            "q_conf": round(self.q_conf(), 3),
            "warmup_progress": round(self.warmup_progress, 3),
            "coverage": None if math.isnan(cov) else round(cov, 4),
            "n_probes": self.n_scored,
            "pending": len(self.pending),
        }

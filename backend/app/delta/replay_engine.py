"""Deterministic multi-regime L2 replay generator + live judge fault injector.

The engine emits messages in the *same schema as Delta's public WebSocket*
(l2_orderbook snapshots, all_trades, v2/ticker) so that live and replay data share one
parsing path (MarketHub.handle_message).
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

SCENARIOS = ("CALM_LIQUID", "SUNDAY_FLASH_CRASH", "MOMENTUM_BREAKOUT_SURGE", "OPTIONS_SPREAD_BLOWOUT", "THIN_BOOK")
SCENARIO_LABELS = {
    "CALM_LIQUID": "Calm Liquid",
    "SUNDAY_FLASH_CRASH": "Sunday Flash Crash",
    "MOMENTUM_BREAKOUT_SURGE": "Momentum Breakout Surge",
    "OPTIONS_SPREAD_BLOWOUT": "Options Spread Blowout",
    "THIN_BOOK": "Thin Book",
}


@dataclass
class RegimeParams:
    spread_bps: tuple[float, float]
    level_size: tuple[float, float]
    bid_depth_mult: float
    ask_depth_mult: float
    drift_bps_tick: float
    vol_bps_tick: float
    buy_flow: float        # expected aggressive buy lots / tick
    sell_flow: float       # expected aggressive sell lots / tick
    basis_bps: float


REGIMES = {
    "CALM_LIQUID": RegimeParams((2.5, 3.5), (15, 30), 1.0, 1.0, 0.0, 0.55, 3.2, 3.2, 1.0),
    "THIN_BOOK": RegimeParams((5.0, 8.0), (2, 5), 0.30, 0.30, 0.0, 1.0, 1.4, 1.4, 3.0),
    "SUNDAY_FLASH_CRASH": RegimeParams((18.0, 35.0), (15, 30), 0.25, 0.45, -1.6, 6.0, 1.0, 16.0, 34.0),
    "MOMENTUM_BREAKOUT_SURGE": RegimeParams((3.5, 5.5), (10, 20), 0.80, 0.55, 2.2, 1.8, 11.0, 2.0, 6.0),
    "OPTIONS_SPREAD_BLOWOUT": RegimeParams((2.5, 3.5), (15, 30), 1.0, 1.0, -0.6, 1.2, 2.5, 5.5, 2.0),
}


class ReplayEngine:
    def __init__(self, seed: int = 7, symbol: str = "BTCUSD", start_price: float = 94230.0, hz: float = 8.0, tick_size: float = 0.5,
                 with_options: bool = True):
        self.with_options = with_options
        self.rng = np.random.default_rng(seed)
        self.seed = seed
        self.symbol = symbol
        self.start_price = start_price
        self.mid = start_price
        self.fair = start_price
        self.dev = 0.0
        self.hz = hz
        self.dt = 1.0 / hz
        self.tick_size = tick_size
        self.scenario = "CALM_LIQUID"
        self.cur = REGIMES["CALM_LIQUID"]
        self._blend = 1.0
        self._prev = self.cur
        self.t = 0
        self.sim_time = 0.0
        self.paused_until = -1.0
        self.revert_at: float | None = None
        self.revert_to = "CALM_LIQUID"
        self.extra_drift: list[tuple[int, int, float]] = []   # (from_tick, until_tick, bps/tick)
        self.mark = start_price
        self.last = start_price
        self.depth_scale = 1.0
        # options leg
        self.option_symbol = "BTC-95000-C"
        self.strike = 95000.0
        self.opt_iv_base = 52.0
        self.opt_iv = 52.0
        self.opt_spread_bps = 18.0
        self.opt_mid = self._bs_call(self.mid, self.strike, self.opt_iv / 100, 7 / 365)

    # ------------------------------------------------------------------ control
    def set_scenario(self, name: str, revert_after_sec: float | None = None) -> None:
        if name not in REGIMES:
            raise ValueError(f"unknown scenario {name}")
        if revert_after_sec is not None:
            self.revert_to = self.scenario if self.scenario != name else "CALM_LIQUID"
            self.revert_at = self.sim_time + revert_after_sec
        else:
            self.revert_at = None
        self._prev = self._current_params()
        self._blend = 0.0
        self.scenario = name
        self.cur = REGIMES[name]

    def inject_crash(self, duration_sec: float = 20.0) -> None:
        self.set_scenario("SUNDAY_FLASH_CRASH", revert_after_sec=duration_sec)

    def pause_clock(self, seconds: float, wall_now: float) -> None:
        self.paused_until = wall_now + seconds

    def is_paused(self, wall_now: float) -> bool:
        return wall_now < self.paused_until

    def add_drift(self, bps_per_tick: float, n_ticks: int, start_offset: int = 0) -> None:
        self.extra_drift.append((self.t + start_offset, self.t + start_offset + n_ticks, bps_per_tick))

    def _current_params(self) -> RegimeParams:
        if self._blend >= 1.0:
            return self.cur
        a, b, w = self._prev, self.cur, self._blend
        mix = lambda x, y: x + (y - x) * w
        return RegimeParams(
            (mix(a.spread_bps[0], b.spread_bps[0]), mix(a.spread_bps[1], b.spread_bps[1])),
            (mix(a.level_size[0], b.level_size[0]), mix(a.level_size[1], b.level_size[1])),
            mix(a.bid_depth_mult, b.bid_depth_mult), mix(a.ask_depth_mult, b.ask_depth_mult),
            b.drift_bps_tick, mix(a.vol_bps_tick, b.vol_bps_tick), mix(a.buy_flow, b.buy_flow), mix(a.sell_flow, b.sell_flow),
            mix(a.basis_bps, b.basis_bps),
        )

    # ------------------------------------------------------------------ helpers
    @staticmethod
    def _bs_call(S: float, K: float, sigma: float, T: float) -> float:
        from math import erf, log, sqrt
        N = lambda x: 0.5 * (1 + erf(x / sqrt(2)))
        d1 = (log(S / K) + 0.5 * sigma * sigma * T) / (sigma * sqrt(T))
        d2 = d1 - sigma * sqrt(T)
        return S * N(d1) - K * N(d2)

    def _greeks(self, S: float, K: float, sigma: float, T: float) -> dict:
        from math import erf, exp, log, pi, sqrt
        N = lambda x: 0.5 * (1 + erf(x / sqrt(2)))
        n = lambda x: exp(-x * x / 2) / sqrt(2 * pi)
        d1 = (log(S / K) + 0.5 * sigma * sigma * T) / (sigma * sqrt(T))
        return {
            "delta": round(N(d1), 4),
            "gamma": round(n(d1) / (S * sigma * sqrt(T)), 8),
            "vega": round(S * n(d1) * sqrt(T) / 100, 4),
            "theta": round(-(S * n(d1) * sigma) / (2 * sqrt(T)) / 365, 4),
        }

    def _round(self, p: float) -> float:
        return round(p / self.tick_size) * self.tick_size

    def _levels(self, mid: float, spread_bps: float, size_rng, bid_mult: float, ask_mult: float, n: int = 10, tick: float | None = None):
        tick = tick or self.tick_size
        half = mid * spread_bps / 2e4
        bb = math.floor((mid - half) / tick) * tick
        ba = math.ceil((mid + half) / tick) * tick
        if ba <= bb:
            ba = bb + tick
        step = max(tick, round(mid * 0.6e-4 / tick) * tick)
        lo, hi = size_rng
        bids, asks = [], []
        for i in range(n):
            qb = max(1, int(round(self.rng.uniform(lo, hi) * bid_mult * (1 + 0.04 * i))))
            qa = max(1, int(round(self.rng.uniform(lo, hi) * ask_mult * (1 + 0.04 * i))))
            bids.append({"limit_price": f"{bb - i * step:.2f}", "size": qb})
            asks.append({"limit_price": f"{ba + i * step:.2f}", "size": qa})
        return bids, asks

    # ------------------------------------------------------------------ step
    def step(self) -> list[dict]:
        """Advance one tick and return Delta-schema messages."""
        if self.revert_at is not None and self.sim_time >= self.revert_at:
            self.set_scenario(self.revert_to)
        self._blend = min(1.0, self._blend + 0.25)
        P = self._current_params()
        self.t += 1
        self.sim_time += self.dt

        drift = P.drift_bps_tick
        self.extra_drift = [(a, u, d) for a, u, d in self.extra_drift if u > self.t - 1]
        drift += sum(d for a, u, d in self.extra_drift if a < self.t <= u)
        # fair value random walk + transient AR(1) microstructure deviation (bid-ask bounce)
        ret = drift + 0.6 * P.vol_bps_tick * self.rng.standard_normal()
        self.fair *= 1 + ret * 1e-4
        # Guard against multi-hour exponential drift if a directional scenario stays active
        self.fair = max(self.start_price * 0.55, min(self.start_price * 1.85, self.fair))
        self.dev = 0.75 * self.dev + 0.66 * max(1.0, P.vol_bps_tick) * 1.5 * self.rng.standard_normal()
        self.dev = max(-300.0, min(300.0, self.dev))
        self.mid = self.fair * (1 + self.dev * 1e-4)

        spread = self.rng.uniform(*P.spread_bps)
        bids, asks = self._levels(self.mid, spread, P.level_size, P.bid_depth_mult * self.depth_scale, P.ask_depth_mult * self.depth_scale)
        best_bid, best_ask = float(bids[0]["limit_price"]), float(asks[0]["limit_price"])

        msgs: list[dict] = []
        trades = []
        for aggressor, lam in (("buy", P.buy_flow), ("sell", P.sell_flow)):
            n = self.rng.poisson(max(lam, 0.0) / 3.0)
            for _ in range(n):
                size = int(max(1, self.rng.geometric(1 / 3.0)))
                price = best_ask if aggressor == "buy" else best_bid
                trades.append({"symbol": self.symbol, "price": f"{price:.2f}", "size": size, "buyer_role": "taker" if aggressor == "buy" else "maker",
                               "seller_role": "taker" if aggressor == "sell" else "maker", "timestamp": int(self.sim_time * 1e6)})
        if trades:
            self.last = float(trades[-1]["price"])
        # mark price is index-smoothed; in a crash the last-traded print dislocates below/above mark
        self.mark = 0.8 * self.mark + 0.2 * self.mid
        sign = -1 if drift < 0 else 1
        last_for_ticker = self.mark * (1 + sign * P.basis_bps * 1e-4)
        msgs.append({"type": "l2_orderbook", "symbol": self.symbol, "buy": bids, "sell": asks, "timestamp": int(self.sim_time * 1e6)})
        for tr in trades:
            msgs.append({"type": "all_trades", **tr})
        msgs.append({"type": "v2/ticker", "symbol": self.symbol, "mark_price": f"{self.mark:.2f}", "close": f"{last_for_ticker:.2f}",
                     "spot_price": f"{self.mid * (1 - 0.5e-4):.2f}", "oi": "12450", "contract_type": "perpetual_futures",
                     "quotes": {"best_bid": f"{best_bid:.2f}", "best_ask": f"{best_ask:.2f}"}})

        # options leg (simulated continuously so the options pipeline has history; blows out in its scenario)
        if not self.with_options:
            return msgs
        if self.scenario == "OPTIONS_SPREAD_BLOWOUT":
            target_spread, target_iv = 95.0, self.opt_iv_base + 14.0
        else:
            target_spread, target_iv = 18.0, self.opt_iv_base
        self.opt_spread_bps += 0.08 * (target_spread - self.opt_spread_bps) + self.rng.normal(0, 0.8)
        self.opt_spread_bps = max(8.0, self.opt_spread_bps)
        self.opt_iv += 0.15 * (target_iv - self.opt_iv) + self.rng.normal(0, 0.05)
        T = 7 / 365
        self.opt_mid = self._bs_call(self.mid, self.strike, self.opt_iv / 100, T)
        o_depth = 0.25 if self.scenario == "OPTIONS_SPREAD_BLOWOUT" else 1.0
        ob, oa = self._levels(self.opt_mid, self.opt_spread_bps, (4, 12), o_depth, o_depth, n=8, tick=0.5)
        msgs.append({"type": "l2_orderbook", "symbol": self.option_symbol, "buy": ob, "sell": oa, "timestamp": int(self.sim_time * 1e6)})
        msgs.append({"type": "v2/ticker", "symbol": self.option_symbol, "mark_price": f"{self.opt_mid:.2f}", "contract_type": "call_options",
                     "spot_price": f"{self.mid:.2f}", "strike_price": str(self.strike),
                     "greeks": self._greeks(self.mid, self.strike, self.opt_iv / 100, T), "quotes": {"mark_iv": f"{self.opt_iv:.3f}"}})
        return msgs

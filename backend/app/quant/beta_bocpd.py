"""Closed-form beta-divergence doubly robust Bayesian Online Changepoint Detection
(Knoblauch, Jewson & Damoulas, NeurIPS 2018) over a 3-D microstructure stress vector.

All message passing is done in the log domain for numerical stability.
"""
from __future__ import annotations

import math

import numpy as np


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


class CausalStandardizer:
    """z(.) using causal running mean/std (EWMA). Updates are winsorised so that a
    crash does not instantly become the new normal."""

    def __init__(self, dims: int, alpha: float = 0.004, warmup: int = 60):
        self.alpha = alpha
        self.warmup = warmup
        self.n = 0
        self.mean = np.zeros(dims)
        self.var = np.ones(dims)

    def transform(self, raw: np.ndarray, update: bool = True) -> np.ndarray:
        raw = np.asarray(raw, dtype=float)
        if self.n == 0:
            self.mean = raw.copy()
            self.var = np.full_like(raw, 0.05)
        std = np.sqrt(np.maximum(self.var, 1e-4))
        z = (raw - self.mean) / std
        if update:
            self.n += 1
            a = max(self.alpha, 1.0 / self.n) if self.n < self.warmup else self.alpha
            clipped = self.mean + np.clip(raw - self.mean, -2 * std, 2 * std)
            d = clipped - self.mean
            self.mean = self.mean + a * d
            self.var = (1 - a) * (self.var + a * d * d)
            self.var = np.maximum(self.var, 0.01)
        return z


class BetaBOCPD:
    def __init__(
        self,
        dims: int = 3,
        r_max: int = 150,
        hazard: float = 1.0 / 60.0,
        beta: float = 0.20,
        prior_mean=None,
        prior_var=None,
        prior_n: float = 0.5,
        min_var: float = 0.02,
    ):
        self.d = dims
        self.R = r_max
        self.H = hazard
        self.beta = beta
        self.prior_mean = np.zeros(dims) if prior_mean is None else np.asarray(prior_mean, float)
        self.prior_var = np.full(dims, 1.5) if prior_var is None else np.asarray(prior_var, float)
        self.prior_n = prior_n
        self.min_var = min_var
        self.reset()

    # ------------------------------------------------------------------ state
    def reset(self) -> None:
        R1 = self.R + 1
        # Start in a "long established" regime so the detector is not born screaming.
        self.log_p = np.full(R1, -np.inf)
        self.log_p[self.R] = 0.0
        self.n = np.full((R1, self.d), self.prior_n)
        self.mu = np.tile(self.prior_mean, (R1, 1))
        self.S = self.n * self.prior_var  # weighted sum of squares (incl. prior pseudo-mass)
        self.n[self.R] = 10.0
        self.S[self.R] = 10.0 * np.minimum(self.prior_var, 1.0)
        self.p_raw = 0.0
        self.p_shift = 0.0
        self.s_stress = 0.0
        self.t = 0

    @property
    def var(self) -> np.ndarray:
        return np.maximum(self.S / self.n, self.min_var)

    def run_length_posterior(self) -> np.ndarray:
        return np.exp(self.log_p)

    # ------------------------------------------------------------------ math
    def log_beta_likelihood(self, x: np.ndarray, mu: np.ndarray, var: np.ndarray) -> np.ndarray:
        """l_beta(x; mu, sigma^2) summed over dims, vectorised over run lengths."""
        b = self.beta
        norm = (2.0 * math.pi * var) ** (-b / 2.0)
        term1 = (1.0 / b) * norm * np.exp(-b * (x - mu) ** 2 / (2.0 * var))
        term2 = norm / (1.0 + b) ** 1.5
        return np.sum(term1 - term2, axis=-1)

    def update(self, x) -> float:
        x = np.asarray(x, dtype=float)
        self.t += 1
        var = self.var
        log_w = self.log_beta_likelihood(x, self.mu, var)  # shape (R+1,)
        lp = self.log_p + log_w
        log1mH, logH = math.log(1 - self.H), math.log(self.H)

        new = np.full_like(self.log_p, -np.inf)
        new[1:] = lp[:-1] + log1mH                                  # growth r -> r+1
        new[self.R] = np.logaddexp(new[self.R], lp[self.R] + log1mH)  # truncation: R stays R
        new[0] = np.logaddexp.reduce(lp) + logH                     # changepoint mass
        new -= np.logaddexp.reduce(new)

        # beta-weighted conjugate updates of sufficient statistics, then shift
        omega = np.exp(-self.beta * (x - self.mu) ** 2 / (2.0 * var))
        n_new = self.n + omega
        mu_new = self.mu + omega * (x - self.mu) / n_new
        S_new = self.S + omega * (x - self.mu) * (x - mu_new)
        n_s = np.empty_like(self.n)
        mu_s = np.empty_like(self.mu)
        S_s = np.empty_like(self.S)
        n_s[1:], mu_s[1:], S_s[1:] = n_new[:-1], mu_new[:-1], S_new[:-1]
        # run R absorbs both the old R-1 -> R growth and R -> R; keep the longer history
        n_s[self.R], mu_s[self.R], S_s[self.R] = n_new[self.R], mu_new[self.R], S_new[self.R]
        n_s[0], mu_s[0], S_s[0] = self.prior_n, self.prior_mean, self.prior_n * self.prior_var
        self.n, self.mu, self.S, self.log_p = n_s, mu_s, S_s, new

        p = np.exp(new)
        self.p_raw = float(np.sum(p[:7]))
        self.s_stress = _sigmoid(float(np.mean(x)) - 0.8)
        gate = 1.0 if self.p_raw > 0.20 else 0.0
        self.p_shift = float(np.clip(0.55 * self.p_raw + 0.45 * self.s_stress * gate, 0.0, 1.0))
        return self.p_shift

    def map_run_length(self) -> int:
        return int(np.argmax(self.log_p))


class RegimeDetector:
    """Builds x_t = [z(log max(S,0.5)), |OFI|, z(log(1/D))] and feeds beta-BOCPD."""

    def __init__(self, **kw):
        self.std = CausalStandardizer(2)
        self.bocpd = BetaBOCPD(prior_mean=[0.0, 0.25, 0.0], prior_var=[1.5, 0.12, 1.5], **kw)
        self.last_x = np.zeros(3)
        self.latched = 0.0

    @property
    def p_shift(self) -> float:
        """beta-BOCPD regime-break score with a stress latch: once a break is detected the
        score is held (slow decay) for as long as the stress vector stays elevated, so a
        persisting crash is not 'forgotten' after the new run length grows past 6 ticks.
        When stress normalises (crash -> calm) the latch releases quickly."""
        return max(self.bocpd.p_shift, self.latched)

    def update_raw(self, log_spread: float, abs_ofi: float, log_inv_depth: float) -> float:
        z = self.std.transform(np.array([log_spread, log_inv_depth]))
        x = np.array([float(np.clip(z[0], -12, 12)), abs_ofi, float(np.clip(z[1], -12, 12))])
        self.last_x = x
        p = self.bocpd.update(x)
        decay = 0.995 if self.bocpd.s_stress > 0.50 else 0.80
        self.latched = max(p, self.latched * decay)
        return self.p_shift

    def snapshot(self) -> dict:
        return {
            "p_shift": round(self.p_shift, 4),
            "p_shift_instant": round(self.bocpd.p_shift, 4),
            "p_raw": round(self.bocpd.p_raw, 4),
            "s_stress": round(self.bocpd.s_stress, 4),
            "map_run_length": self.bocpd.map_run_length(),
            "x": [round(float(v), 3) for v in self.last_x],
        }

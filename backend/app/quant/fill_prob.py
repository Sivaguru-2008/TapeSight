"""Online calibrated passive fill-probability model (logistic regression + SGD + Brier tracking)."""
from __future__ import annotations

import math

import numpy as np

from ..microstructure.orderbook import MarketState


def _sigmoid(z: float) -> float:
    z = max(-30.0, min(30.0, z))
    return 1.0 / (1.0 + math.exp(-z))


class FillProbModel:
    """P(passive post-only order of qty fills within tau seconds | book state).

    Features: [1, log(1 + qty/queue_at_touch), log(1+tau), ofi_toward, log(1/D), vol_bps_per_sec].
    ofi_toward > 0 means flow is coming *toward* our resting order (we get hit/lifted).
    """

    def __init__(self, lr: float = 0.05):
        self.w = np.array([-0.2, -0.9, 1.15, 2.2, 0.15, 0.25])
        self.lr = lr
        self.n = 0
        self.brier_sum = 0.0

    def features(self, side: str, qty: float, tau: float, state: MarketState) -> np.ndarray:
        b = state.book
        if b.valid:
            touch_q = b.bids[0][1] if side == "buy" else b.asks[0][1]
        else:
            touch_q = 1.0
        ofi_toward = state.ofi_against_for(side)  # opposing aggressive flow hits our passive order
        return np.array([
            1.0,
            math.log1p(qty / max(touch_q, 1e-6)),
            math.log1p(max(tau, 0.0)),
            ofi_toward,
            math.log(1.0 / max(state.depth_ratio, 1e-6)),
            min(state.vol_bps_per_sec, 10.0),
        ])

    def predict_prob(self, side: str, qty: float, tau: float, state: MarketState) -> float:
        return _sigmoid(float(self.w @ self.features(side, qty, tau, state)))

    def update(self, phi: np.ndarray, filled: bool) -> None:
        p = _sigmoid(float(self.w @ phi))
        y = 1.0 if filled else 0.0
        self.brier_sum += (p - y) ** 2
        self.n += 1
        self.w = self.w + self.lr * (y - p) * phi - self.lr * 1e-3 * self.w

    @property
    def brier(self) -> float | None:
        return round(self.brier_sum / self.n, 4) if self.n else None

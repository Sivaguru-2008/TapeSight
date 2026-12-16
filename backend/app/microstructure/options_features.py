"""Options microstructure pipeline: spread, depth ratio, underlying-perp OFI, IV jump, Greeks.
VPIN is deliberately NOT computed for options (illiquid options stall volume buckets)."""
from __future__ import annotations

from .orderbook import MarketState


class OptionsFeatureEngine:
    def __init__(self, state: MarketState, underlying: MarketState | None = None, depth_alpha: float = 0.005, iv_alpha: float = 0.004):
        self.state = state
        self.underlying = underlying
        self.depth_alpha = depth_alpha
        self.iv_alpha = iv_alpha
        self.iv_baseline = 0.0

    def on_book(self, now_s: float) -> None:
        st = self.state
        b = st.book
        if not b.valid:
            return
        st.tick += 1
        n5 = b.depth_n(5)
        st.depth_baseline = n5 if st.depth_baseline <= 0 else (1 - self.depth_alpha) * st.depth_baseline + self.depth_alpha * n5
        st.depth_ratio = min(5.0, max(0.05, n5 / max(st.depth_baseline, 1e-6)))
        if self.underlying is not None:
            st.underlying_ofi = self.underlying.ofi
        st.vpin = 0.0

    def on_ticker(self, mark: float | None = None, mark_iv: float | None = None, greeks: dict | None = None, spot: float | None = None) -> None:
        st = self.state
        if mark:
            st.mark_price = mark
            st.last_price = st.last_price or mark
        if spot:
            st.spot_price = spot
        if mark_iv is not None:
            iv = float(mark_iv)
            if iv < 5:  # Delta sometimes reports IV as a fraction
                iv *= 100
            st.iv = iv
            self.iv_baseline = iv if self.iv_baseline <= 0 else (1 - self.iv_alpha) * self.iv_baseline + self.iv_alpha * iv
            st.iv_jump = abs(iv - self.iv_baseline)
        if greeks:
            st.greeks = {k: round(float(greeks[k]), 6) for k in ("delta", "gamma", "theta", "vega") if k in greeks and greeks[k] is not None}

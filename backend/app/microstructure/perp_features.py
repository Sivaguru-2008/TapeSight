"""Perpetual microstructure features: Top-of-book OFI (Cont-Kukanov-Stoikov 2014),
volume-bucket VPIN, Mark-Last basis, depth ratio and realised micro-volatility."""
from __future__ import annotations

import math
from collections import deque

from .orderbook import MarketState


class OFITracker:
    """e_t^b - e_t^a, rolling 20-tick sum / rolling avg top-3 queue, squashed with tanh."""

    def __init__(self, window: int = 20, norm_scale: float = 6.0):
        self.window = window
        self.raw: deque[float] = deque(maxlen=window)
        self.prev: tuple[float, float, float, float] | None = None
        self.avg_q3 = 0.0
        self.norm_scale = norm_scale
        self.value = 0.0

    def update(self, bids, asks) -> float:
        if not bids or not asks:
            return self.value
        pb, qb = bids[0]
        pa, qa = asks[0]
        q3 = 0.5 * (sum(q for _, q in bids[:3]) + sum(q for _, q in asks[:3]))
        self.avg_q3 = q3 if self.avg_q3 == 0 else 0.97 * self.avg_q3 + 0.03 * q3
        if self.prev is not None:
            ppb, pqb, ppa, pqa = self.prev
            e_b = (qb if pb >= ppb else 0.0) - (pqb if pb <= ppb else 0.0)
            e_a = (qa if pa <= ppa else 0.0) - (pqa if pa >= ppa else 0.0)
            self.raw.append(e_b - e_a)
        self.prev = (pb, qb, pa, qa)
        s = sum(self.raw)
        self.value = math.tanh(s / max(self.norm_scale * self.avg_q3, 1e-9))
        return self.value


class VPINTracker:
    """Volume-synchronised probability of informed trading over M volume buckets."""

    def __init__(self, bucket_volume: float = 60.0, n_buckets: int = 20):
        self.vb = bucket_volume
        self.m = n_buckets
        self.buckets: deque[float] = deque(maxlen=n_buckets)
        self.cur_buy = 0.0
        self.cur_sell = 0.0
        self.value = 0.0

    def add_trade(self, size: float, aggressor: str) -> float:
        remaining = float(size)
        while remaining > 0:
            room = self.vb - (self.cur_buy + self.cur_sell)
            take = min(room, remaining)
            if aggressor == "buy":
                self.cur_buy += take
            else:
                self.cur_sell += take
            remaining -= take
            if self.cur_buy + self.cur_sell >= self.vb - 1e-9:
                self.buckets.append(abs(self.cur_buy - self.cur_sell) / self.vb)
                self.cur_buy = self.cur_sell = 0.0
        if self.buckets:
            self.value = sum(self.buckets) / len(self.buckets)
        return self.value


def mark_last_basis_bps(mark: float, last: float) -> float:
    if mark <= 0 or last <= 0:
        return 0.0
    return abs(mark - last) / mark * 1e4


def update_vol_bps_per_sec(eng, st: MarketState, mid: float, now_s: float) -> None:
    """Realised micro-volatility in bps per second, measured on a bounce-filtered mid
    (EWMA-smoothed) over ~1 s windows so bid-ask bounce is not mistaken for drift."""
    eng._smooth = mid if eng._smooth is None else 0.8 * eng._smooth + 0.2 * mid
    eng._hist.append((now_s, eng._smooth))
    ref = None
    for t, m in reversed(eng._hist):
        if now_s - t >= 1.0:
            ref = (t, m)
            break
    if ref is not None:
        dt = max(1e-3, now_s - ref[0])
        r = abs(eng._smooth - ref[1]) / ref[1] * 1e4 / dt
        eng._absret = 0.97 * eng._absret + 0.03 * r
        st.vol_bps_per_sec = eng._absret


class PerpFeatureEngine:
    """Owns all rolling feature state for one perpetual and writes into MarketState."""

    def __init__(self, state: MarketState, depth_alpha: float = 0.005):
        self.state = state
        self.ofi = OFITracker()
        self.vpin = VPINTracker()
        self.depth_alpha = depth_alpha
        self._smooth: float | None = None
        self._hist: deque[tuple[float, float]] = deque(maxlen=400)
        self._absret = 0.5  # EWMA of |1-second move| of the bounce-filtered mid, bps

    def on_book(self, now_s: float) -> None:
        st = self.state
        b = st.book
        if not b.valid:
            return
        st.tick += 1
        st.ofi = self.ofi.update(b.bids, b.asks)
        n5 = b.depth_n(5)
        st.depth_baseline = n5 if st.depth_baseline <= 0 else (1 - self.depth_alpha) * st.depth_baseline + self.depth_alpha * n5
        st.depth_ratio = min(5.0, max(0.05, n5 / max(st.depth_baseline, 1e-6)))
        update_vol_bps_per_sec(self, st, b.mid, now_s)
        if st.mark_price > 0 and st.last_price > 0:
            st.basis_bps = mark_last_basis_bps(st.mark_price, st.last_price)

    def on_trade(self, size: float, aggressor: str, price: float | None = None) -> None:
        self.state.vpin = self.vpin.add_trade(size, aggressor)
        if price:
            self.state.last_price = price

    def on_ticker(self, mark: float | None = None, last: float | None = None, spot: float | None = None, oi: float | None = None,
                  funding_rate: float | None = None, turnover_usd: float | None = None, mark_change_24h: float | None = None,
                  oi_value_usd: float | None = None) -> None:
        st = self.state
        if mark:
            st.mark_price = mark
        if last:
            st.last_price = last
        if spot:
            st.spot_price = spot
        if oi is not None:
            st.oi = oi
        if funding_rate is not None:
            st.funding_rate = funding_rate
        if turnover_usd is not None:
            st.turnover_usd = turnover_usd
        if mark_change_24h is not None:
            st.mark_change_24h = mark_change_24h
        if oi_value_usd is not None:
            st.oi_value_usd = oi_value_usd
        st.basis_bps = mark_last_basis_bps(st.mark_price, st.last_price)

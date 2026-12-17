"""Sorted Level-2 book, exact VWAP book-walk, spread, depth ratio and the live MarketState."""
from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from typing import Iterable

DEPTH_EXHAUSTION_PENALTY_BPS = 35.0


def side_sign(side: str) -> int:
    return 1 if side.lower() == "buy" else -1


def _parse_level(lvl) -> tuple[float, float]:
    if isinstance(lvl, dict):
        p = lvl.get("limit_price", lvl.get("price"))
        q = lvl.get("size", lvl.get("depth", 0))
        return float(p), float(q)
    return float(lvl[0]), float(lvl[1])


class L2Book:
    """Price-sorted L2 book. bids descending, asks ascending."""

    def __init__(self, bids: Iterable = (), asks: Iterable = ()):
        self._bids: dict[float, float] = {}
        self._asks: dict[float, float] = {}
        self.bids: list[tuple[float, float]] = []
        self.asks: list[tuple[float, float]] = []
        if bids or asks:
            self.apply_snapshot(bids, asks)

    # ---------------------------------------------------------------- updates
    def apply_snapshot(self, bids: Iterable, asks: Iterable) -> None:
        self._bids = {}
        self._asks = {}
        for lvl in bids:
            p, q = _parse_level(lvl)
            if q > 0:
                self._bids[p] = q
        for lvl in asks:
            p, q = _parse_level(lvl)
            if q > 0:
                self._asks[p] = q
        self._resort()

    def apply_update(self, side: str, price: float, size: float) -> None:
        book = self._bids if side in ("buy", "bid", "bids") else self._asks
        if size <= 0:
            book.pop(price, None)
        else:
            book[price] = size
        self._resort()

    def _resort(self) -> None:
        self.bids = sorted(self._bids.items(), key=lambda x: -x[0])
        self.asks = sorted(self._asks.items(), key=lambda x: x[0])

    # ---------------------------------------------------------------- metrics
    @property
    def valid(self) -> bool:
        return bool(self.bids) and bool(self.asks) and self.bids[0][0] < self.asks[0][0]

    @property
    def best_bid(self) -> float:
        return self.bids[0][0]

    @property
    def best_ask(self) -> float:
        return self.asks[0][0]

    @property
    def mid(self) -> float:
        return 0.5 * (self.best_bid + self.best_ask)

    @property
    def spread_bps(self) -> float:
        return (self.best_ask - self.best_bid) / self.mid * 1e4

    def depth_n(self, n: int = 5) -> float:
        return sum(q for _, q in self.bids[:n]) + sum(q for _, q in self.asks[:n])

    def side_depth(self, side: str, n: int = 5) -> float:
        lv = self.bids if side == "bid" else self.asks
        return sum(q for _, q in lv[:n])

    def vwap(self, side: str, qty: float) -> tuple[float, float]:
        """Walk the opposing side. Returns (vwap, visible_filled_qty)."""
        levels = self.asks if side_sign(side) > 0 else self.bids
        remaining = float(qty)
        notional = 0.0
        filled = 0.0
        for p, q in levels:
            take = min(q, remaining)
            notional += take * p
            filled += take
            remaining -= take
            if remaining <= 1e-12:
                break
        if remaining > 1e-12:
            worst = levels[-1][0] if levels else self.mid
            pen = worst * (1 + side_sign(side) * DEPTH_EXHAUSTION_PENALTY_BPS * 1e-4)
            notional += remaining * pen
        return notional / max(qty, 1e-12), filled

    def book_walk_bps(self, side: str, qty: float) -> float:
        """c_book(side, q) = |P_vwap(q) - P_mid| / P_mid * 1e4  (>= half-spread)."""
        if qty <= 0 or not self.valid:
            return 0.0
        v, _ = self.vwap(side, qty)
        return abs(v - self.mid) / self.mid * 1e4

    def top(self, n: int = 10) -> dict:
        return {"bids": [[p, q] for p, q in self.bids[:n]], "asks": [[p, q] for p, q in self.asks[:n]]}


@dataclass
class MarketState:
    """Everything the controller needs to know about one instrument right now."""

    symbol: str = "BTCUSD"
    contract_type: str = "perpetual_futures"
    book: L2Book = field(default_factory=L2Book)
    last_message_monotonic_ms: float = field(default_factory=lambda: time.monotonic() * 1000)
    clock_override_ms: float | None = None   # replay engines may own the clock
    sim_time: float = 0.0
    tick: int = 0
    mark_price: float = 0.0
    last_price: float = 0.0
    spot_price: float = 0.0
    oi: float = 0.0
    funding_rate: float = 0.0
    turnover_usd: float = 0.0
    mark_change_24h: float = 0.0
    oi_value_usd: float = 0.0
    depth_ratio: float = 1.0
    depth_baseline: float = 0.0
    ofi: float = 0.0
    vpin: float = 0.0
    basis_bps: float = 0.0
    vol_bps_per_sec: float = 0.5
    # options pipeline
    iv: float = 0.0
    iv_jump: float = 0.0
    greeks: dict = field(default_factory=dict)
    underlying_ofi: float = 0.0
    strike: float = 0.0
    source: str = "REPLAY"

    @property
    def is_option(self) -> bool:
        return self.contract_type in ("call_options", "put_options")

    @property
    def age_ms(self) -> float:
        now = self.clock_override_ms if self.clock_override_ms is not None else time.monotonic() * 1000
        return max(0.0, now - self.last_message_monotonic_ms)

    def touch(self) -> None:
        self.last_message_monotonic_ms = time.monotonic() * 1000

    @property
    def mid(self) -> float:
        return self.book.mid if self.book.valid else self.last_price

    @property
    def spread_bps(self) -> float:
        return self.book.spread_bps if self.book.valid else 0.0

    @property
    def cost_scale(self) -> float:
        """Multiplier converting premium-bps (option book units) into bps of underlying notional,
        the unit Delta charges option fees in. 1.0 for perpetuals."""
        if self.is_option and self.spot_price > 0 and self.mid > 0:
            return self.mid / self.spot_price
        return 1.0

    @property
    def effective_ofi(self) -> float:
        """Options use the underlying perpetual's OFI (no VPIN on illiquid options)."""
        return self.underlying_ofi if self.is_option else self.ofi

    def ofi_against_for(self, side: str) -> float:
        return -side_sign(side) * self.effective_ofi

    def book_walk_bps(self, side: str, qty: float) -> float:
        return self.book.book_walk_bps(side, qty)

    def snapshot(self) -> dict:
        b = self.book
        return {
            "symbol": self.symbol,
            "contract_type": self.contract_type,
            "mid": round(self.mid, 2),
            "best_bid": b.best_bid if b.valid else None,
            "best_ask": b.best_ask if b.valid else None,
            "spread_bps": round(self.spread_bps, 3),
            "depth_ratio": round(self.depth_ratio, 3),
            "depth5": round(b.depth_n(5), 2) if b.valid else 0,
            "ofi": round(self.effective_ofi, 3),
            "vpin": None if self.is_option else round(self.vpin, 3),
            "basis_bps": round(self.basis_bps, 2),
            "iv": round(self.iv, 2),
            "iv_jump": round(self.iv_jump, 2),
            "greeks": self.greeks,
            "mark_price": round(self.mark_price, 2),
            "last_price": round(self.last_price, 2),
            "spot_price": round(self.spot_price, 2),
            "funding_rate": round(self.funding_rate, 6),
            "turnover_usd": round(self.turnover_usd, 0),
            "mark_change_24h": round(self.mark_change_24h, 2),
            "oi_value_usd": round(self.oi_value_usd, 0),
            "vol_bps_per_sec": round(self.vol_bps_per_sec, 3),
            "age_ms": round(self.age_ms, 1),
            "book": b.top(10) if b.valid else {"bids": [], "asks": []},
            "tick": self.tick,
            "source": self.source,
        }


def stress_vector_inputs(state: MarketState) -> tuple[float, float, float]:
    """Raw (pre-standardisation) stress inputs: log spread, |OFI|, log(1/D)."""
    return (
        math.log(max(state.spread_bps, 0.5)),
        abs(state.effective_ofi),
        math.log(1.0 / max(state.depth_ratio, 1e-6)),
    )

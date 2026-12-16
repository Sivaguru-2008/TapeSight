"""Conservative L2 queue-depletion & trade-through paper fill simulator.

A resting post-only order joins the BACK of the queue at its price level. It only fills when
cumulative opposing aggressive volume printed at (or through) its price exceeds the queue
ahead of it, or when the market trades through / crosses its price.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from ..microstructure.orderbook import L2Book, side_sign


@dataclass
class MarketFill:
    qty: float
    avg_price: float
    filled_visible: float


def market_fill(book: L2Book, side: str, qty: float) -> MarketFill:
    v, filled = book.vwap(side, qty)
    return MarketFill(qty, v, filled)


@dataclass
class PassiveOrder:
    side: str
    qty: float
    price: float
    queue_ahead: float
    placed_t: float
    deadline_t: float
    filled: float = 0.0
    fill_notional: float = 0.0
    done: bool = False
    events: list = field(default_factory=list)

    @property
    def remaining(self) -> float:
        return self.qty - self.filled

    def _fill(self, q: float, why: str) -> None:
        q = min(q, self.remaining)
        if q <= 0:
            return
        self.filled += q
        self.fill_notional += q * self.price
        self.events.append((why, q))
        if self.remaining <= 1e-9:
            self.done = True

    def on_trade(self, size: float, aggressor: str, price: float | None) -> None:
        if self.done or price is None:
            return
        # we are hit only by opposing aggressors at/through our price
        if self.side == "buy" and aggressor == "sell" and price <= self.price + 1e-9:
            through = price < self.price - 1e-9
        elif self.side == "sell" and aggressor == "buy" and price >= self.price - 1e-9:
            through = price > self.price + 1e-9
        else:
            return
        if through:
            self.queue_ahead = 0.0
            self._fill(size, "trade_through")
            return
        eat = min(self.queue_ahead, size)
        self.queue_ahead -= eat
        if size - eat > 0:
            self._fill(size - eat, "queue")

    def on_book(self, book: L2Book) -> None:
        if self.done or not book.valid:
            return
        s = side_sign(self.side)
        # crossed: opposite touch at/through our price => we'd have been taken
        if (s > 0 and book.best_ask <= self.price) or (s < 0 and book.best_bid >= self.price):
            self._fill(self.remaining, "crossed")
            return
        # our level moved away from the touch; queue in front of us cannot grow, but if the
        # market improved past us we are now the best price only if nobody is in front
        same_level = [q for p, q in (book.bids if s > 0 else book.asks) if abs(p - self.price) < 1e-9]
        if same_level:
            self.queue_ahead = min(self.queue_ahead, same_level[0])
        elif (s > 0 and self.price > book.best_bid) or (s < 0 and self.price < book.best_ask):
            self.queue_ahead = 0.0

    @property
    def avg_price(self) -> float:
        return self.fill_notional / self.filled if self.filled else self.price


def place_passive(book: L2Book, side: str, qty: float, now: float, tau: float) -> PassiveOrder:
    """post_only limit at best bid (buy) / best ask (sell); join the back of the visible queue."""
    if side_sign(side) > 0:
        price, queue = book.best_bid, book.bids[0][1]
    else:
        price, queue = book.best_ask, book.asks[0][1]
    return PassiveOrder(side, qty, price, queue, now, now + tau)

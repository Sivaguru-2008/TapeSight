"""Hard operational invariants: idempotency, position sync, 2s feed-lag, exit-safety."""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Optional

from ..config import IDEMPOTENCY_COOLDOWN_SEC, FEED_LAG_LIMIT_MS


@dataclass
class Order:
    symbol: str
    side: str
    qty: int
    intent: str = "ENTRY"           # ENTRY | EXIT
    reduce_only: bool = False
    webhook_id: Optional[str] = None
    archetype: str = "MEAN_REVERSION"
    bot_position: Optional[float] = None   # what the bot *thinks* its position is before this order
    source: str = "webhook"
    created_ms: float = field(default_factory=lambda: time.time() * 1000)

    @property
    def is_exit(self) -> bool:
        return self.reduce_only or self.intent.upper() == "EXIT"


class SafetyGuards:
    def __init__(self, cooldown_sec: float = IDEMPOTENCY_COOLDOWN_SEC, desync_tolerance: float = 0.5, clock=time.monotonic):
        self.cooldown = cooldown_sec
        self.tol = desync_tolerance
        self.clock = clock
        self._seen: dict[str, float] = {}
        self.exchange_positions: dict[str, float] = {}
        self.feed_lag_limit_ms = FEED_LAG_LIMIT_MS

    def peek_duplicate_webhook(self, order: Order) -> bool:
        if not order.webhook_id:
            return False
        now = self.clock()
        t = self._seen.get(order.webhook_id)
        return t is not None and (now - t) < self.cooldown

    def is_duplicate_webhook(self, order: Order) -> bool:
        if not order.webhook_id:
            return False
        now = self.clock()
        # evict stale ids
        if len(self._seen) > 5000:
            self._seen = {k: v for k, v in self._seen.items() if now - v < self.cooldown}
        t = self._seen.get(order.webhook_id)
        if t is not None and now - t < self.cooldown:
            return True
        self._seen[order.webhook_id] = now
        return False

    def has_position_desync(self, order: Order) -> bool:
        if order.bot_position is None:
            return False
        exch = self.exchange_positions.get(order.symbol, 0.0)
        return abs(float(order.bot_position) - exch) > self.tol

    def feed_is_stale(self, age_ms: float) -> bool:
        return age_ms > self.feed_lag_limit_ms

    def apply_fill(self, symbol: str, side: str, qty: float) -> None:
        sgn = 1 if side == "buy" else -1
        self.exchange_positions[symbol] = self.exchange_positions.get(symbol, 0.0) + sgn * qty

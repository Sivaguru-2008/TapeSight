"""Live Delta Exchange public WebSocket client with auto-reconnect.

No API key is required for public L2 / ticker / trade streams. Every message is routed to
MarketHub.handle_message; MarketState.touch() tracks last_message_monotonic_ms so age_ms is
continuously measurable.
"""
from __future__ import annotations

import asyncio
import json
import logging

log = logging.getLogger("tapesight.ws")


def subscribe_payload(symbols) -> dict:
    symbols = list(symbols)
    return {
        "type": "subscribe",
        "payload": {
            "channels": [
                {"name": "l2_orderbook", "symbols": symbols},
                {"name": "v2/ticker", "symbols": symbols},
                {"name": "all_trades", "symbols": symbols},
            ]
        },
    }


class DeltaWSClient:
    def __init__(self, url: str, symbols, on_message, on_status=None):
        self.url = url
        self.symbols = list(symbols)
        self.on_message = on_message
        self.on_status = on_status or (lambda s: None)
        self.connected = False
        self._stop = asyncio.Event()
        self.failures = 0

    async def connect_once(self, timeout: float = 6.0) -> None:
        import websockets

        async with websockets.connect(self.url, open_timeout=timeout, ping_interval=20, max_size=2**22) as ws:
            await ws.send(json.dumps(subscribe_payload(self.symbols)))
            self.connected = True
            self.failures = 0
            self.on_status("LIVE")
            async for raw in ws:
                if self._stop.is_set():
                    break
                try:
                    msg = json.loads(raw)
                except ValueError:
                    continue
                if isinstance(msg, dict):
                    self.on_message(msg)

    async def run(self, max_failures_before_fallback: int = 2) -> None:
        backoff = 1.0
        while not self._stop.is_set():
            try:
                await self.connect_once()
            except asyncio.CancelledError:
                raise
            except Exception as e:  # network down / DNS failure / closed
                log.warning("Delta WS error: %s", e)
            self.connected = False
            self.failures += 1
            if self.failures >= max_failures_before_fallback:
                self.on_status("OFFLINE")
            await asyncio.sleep(min(backoff, 15.0))
            backoff *= 2

    def stop(self) -> None:
        self._stop.set()

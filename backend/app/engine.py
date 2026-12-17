"""TapeSight engine: wires market source (replay or live), MarketHub, router and fault injector."""
from __future__ import annotations

import time

from .config import Settings
from .db import Store
from .delta.replay_engine import ReplayEngine
from .delta.rest_client import DeltaRESTClient
from .config import DELTA_ENDPOINTS
from .market_hub import MarketHub
from .execution.router import Router
from .execution.safety_guards import Order
from .quant.controller import default_profiles


class TapeSightEngine:
    def __init__(self, settings: Settings, store: Store | None = None):
        self.settings = settings
        self.store = store or Store(":memory:")
        self.profiles = default_profiles()
        self.active_archetype = "MEAN_REVERSION"
        self.active_symbol = "BTCUSD"
        self.reset_market()

    def reset_market(self) -> None:
        self.replay = ReplayEngine(seed=self.settings.seed, hz=self.settings.replay_hz)
        self.hub = MarketHub(aci_clock="ticks")
        self.hub.source = "REPLAY"
        self.hub.time_fn = lambda: self.replay.sim_time
        env = DELTA_ENDPOINTS.get(self.settings.api_env, DELTA_ENDPOINTS["testnet"])
        self.rest = DeltaRESTClient(env["rest"], self.settings.api_key, self.settings.api_secret)
        self.router = Router(self.hub, self.profiles, self.settings, self.store, self.rest)
        self.replay_hub = self.hub
        self.live_hub: MarketHub | None = None
        self.live_option_symbol: str | None = None
        self.source_status = "OFFLINE REPLAY"
        self.live = False

    def available_symbols(self) -> list[str]:
        if self.live:
            syms = list(self.settings.symbols)
            if self.live_option_symbol and self.live_option_symbol not in syms:
                syms.append(self.live_option_symbol)
            return syms
        return ["BTCUSD", self.replay.option_symbol]

    # ---------------------------------------------------------------- live wiring
    def use_live(self) -> None:
        """Switch to the live Delta hub (separate state: live prices never mix with replay)."""
        if self.live_hub is None:
            self.live_hub = MarketHub(aci_clock="time")
            self.live_hub.source = "LIVE"
            self.live_hub.time_fn = time.time
        self.live = True
        self.hub = self.live_hub
        self.router.switch_hub(self.hub)
        if self.hub.get(self.active_symbol).state.is_option:
            self.active_symbol = "BTCUSD"
        self.source_status = "LIVE DELTA WS"

    def use_replay(self) -> None:
        self.live = False
        self.hub = self.replay_hub
        self.router.switch_hub(self.hub)
        if self.active_symbol not in (self.replay.symbol, self.replay.option_symbol):
            self.active_symbol = self.replay.symbol
        self.source_status = "OFFLINE REPLAY"

    def on_live_message(self, msg: dict) -> None:
        if self.live_hub is None:
            return
        kind = self.live_hub.handle_message(msg)
        if kind == "book" and self.live:
            self.router.on_tick(msg.get("symbol"))

    # ---------------------------------------------------------------- replay pump
    def replay_step(self, wall_now: float | None = None) -> bool:
        wall_now = time.monotonic() if wall_now is None else wall_now
        if self.replay.is_paused(wall_now):
            return False
        for m in self.replay.step():
            kind = self.hub.handle_message(m)
            if kind == "book":
                self.router.on_tick(m["symbol"])
        return True

    def run_ticks(self, n: int) -> None:
        for _ in range(n):
            self.replay_step(wall_now=float("inf"))

    # ---------------------------------------------------------------- orders
    def preview(self, edge_bps: float | None = None, **kw) -> dict:
        kw.setdefault("archetype", self.active_archetype)
        kw.setdefault("symbol", self.active_symbol)
        o = Order(**kw)
        return self.router.preview(o, edge_bps_override=edge_bps)

    def submit(self, edge_bps: float | None = None, **kw) -> dict:
        kw.setdefault("archetype", self.active_archetype)
        kw.setdefault("symbol", self.active_symbol)
        o = Order(**kw)
        return self.router.submit(o, edge_bps_override=edge_bps)

    def p99_latency_ms(self) -> float:
        lat = sorted(self.router.latencies)
        if not lat:
            return 0.0
        return lat[min(len(lat) - 1, int(0.99 * len(lat)))]

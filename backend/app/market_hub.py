"""MarketHub: one parsing path for live Delta WS messages and replay messages.
Maintains per-symbol MarketState, feature engines, beta-BOCPD detector and Shadow ACI."""
from __future__ import annotations

import time
from collections import deque

from .microstructure.orderbook import MarketState, stress_vector_inputs
from .microstructure.perp_features import PerpFeatureEngine
from .microstructure.options_features import OptionsFeatureEngine
from .quant.beta_bocpd import RegimeDetector
from .quant.shadow_aci import ShadowACI
from .quant.fill_prob import FillProbModel


def _f(x, default=None):
    try:
        return float(x)
    except (TypeError, ValueError):
        return default


class Instrument:
    def __init__(self, symbol: str, contract_type: str, underlying: "Instrument | None" = None, aci_clock: str = "ticks"):
        self.state = MarketState(symbol=symbol, contract_type=contract_type)
        if self.state.is_option:
            self.features = OptionsFeatureEngine(self.state, underlying.state if underlying else None)
        else:
            self.features = PerpFeatureEngine(self.state)
        self.regime = RegimeDetector()
        self.aci = ShadowACI(
            clock=aci_clock,
            probe_every_sec=2.5 if aci_clock == "time" else 5.0,
            horizon_sec=5.0 if aci_clock == "time" else 10.0,
        )
        self.fill_model = FillProbModel()
        self.history: deque[dict] = deque(maxlen=240)

    def on_book_tick(self, now_s: float) -> None:
        st = self.state
        st.sim_time = now_s
        self.features.on_book(now_s)
        if not st.book.valid:
            return
        self.regime.update_raw(*stress_vector_inputs(st))
        self.aci.on_tick(st)


class MarketHub:
    def __init__(self, aci_clock: str = "ticks"):
        self.instruments: dict[str, Instrument] = {}
        self.aci_clock = aci_clock
        self.source = "REPLAY"
        self.time_fn = None  # replay sets a sim clock; live uses wall time
        self.message_count = 0
        self._own_listeners: list = []

    def get(self, symbol: str, contract_type: str | None = None) -> Instrument:
        inst = self.instruments.get(symbol)
        if inst is None:
            ct = contract_type or ("call_options" if symbol.endswith("-C") or symbol.startswith("C-") else
                                   "put_options" if symbol.endswith("-P") or symbol.startswith("P-") else "perpetual_futures")
            underlying = None
            if ct in ("call_options", "put_options"):
                und_sym = "SOLUSD" if "SOL" in symbol else "ETHUSD" if "ETH" in symbol else "BTCUSD"
                underlying = self.get(und_sym, "perpetual_futures")
            inst = Instrument(symbol, ct, underlying, aci_clock=self.aci_clock)
            inst.state.source = self.source
            self.instruments[symbol] = inst
        return inst

    def now(self) -> float:
        return self.time_fn() if self.time_fn else time.time()

    # ------------------------------------------------------------- parsing
    def handle_message(self, msg: dict) -> str | None:
        typ = msg.get("type", "")
        sym = msg.get("symbol") or msg.get("product_symbol")
        if not sym:
            return None
        self.message_count += 1
        if typ in ("l2_orderbook", "ob_l2", "l2_snapshot", "snapshot"):
            inst = self.get(sym)
            bids = msg.get("buy", msg.get("bids", []))
            asks = msg.get("sell", msg.get("asks", []))
            inst.state.book.apply_snapshot(bids, asks)
            inst.state.touch()
            inst.state.source = self.source
            inst.on_book_tick(self.now())
            inst.history.append(self._hist_point(inst))
            return "book"
        if typ in ("l2_updates", "ob_updates", "update"):
            inst = self.get(sym)
            if msg.get("action") == "snapshot":
                inst.state.book.apply_snapshot(msg.get("bids", []), msg.get("asks", []))
            else:
                for side_key, side in (("bids", "buy"), ("asks", "sell"), ("buy", "buy"), ("sell", "sell")):
                    for lvl in msg.get(side_key, []) or []:
                        p = _f(lvl[0] if isinstance(lvl, (list, tuple)) else lvl.get("limit_price"))
                        q = _f(lvl[1] if isinstance(lvl, (list, tuple)) else lvl.get("size"), 0.0)
                        if p is not None:
                            inst.state.book.apply_update(side, p, q)
            inst.state.touch()
            inst.on_book_tick(self.now())
            inst.history.append(self._hist_point(inst))
            return "book"
        if typ in ("all_trades", "trade", "all_trades_snapshot"):
            inst = self.get(sym)
            trades = msg.get("trades") if typ == "all_trades_snapshot" else [msg]
            for tr in trades or []:
                size = _f(tr.get("size"), 0.0)
                price = _f(tr.get("price"))
                if "side" in tr:
                    aggr = "buy" if str(tr["side"]).lower() == "buy" else "sell"
                elif tr.get("buyer_role") == "taker":
                    aggr = "buy"
                elif tr.get("seller_role") == "taker":
                    aggr = "sell"
                else:
                    aggr = "buy" if price and price >= inst.state.mid else "sell"
                if isinstance(inst.features, PerpFeatureEngine):
                    inst.features.on_trade(size, aggr, price)
                self._trade_listeners(sym, size, aggr, price)
            inst.state.touch()
            return "trade"
        if typ in ("v2/ticker", "ticker"):
            inst = self.get(sym, msg.get("contract_type"))
            quotes = msg.get("quotes") or {}
            if isinstance(inst.features, OptionsFeatureEngine):
                inst.state.strike = _f(msg.get("strike_price"), inst.state.strike) or 0.0
                inst.features.on_ticker(_f(msg.get("mark_price")), _f(quotes.get("mark_iv"), None), msg.get("greeks") or {}, _f(msg.get("spot_price")))
            else:
                inst.features.on_ticker(
                    _f(msg.get("mark_price")),
                    _f(msg.get("close", msg.get("last_price"))),
                    _f(msg.get("spot_price")),
                    _f(msg.get("oi"), None),
                    _f(msg.get("funding_rate"), None),
                    _f(msg.get("turnover_usd"), None),
                    _f(msg.get("mark_change_24h"), None),
                    _f(msg.get("oi_value_usd"), None),
                )
            inst.state.touch()
            return "ticker"
        return None

    # trade listeners (paper sim queue depletion)
    def add_trade_listener(self, fn) -> None:
        self._own_listeners.append(fn)

    def _trade_listeners(self, sym, size, aggr, price) -> None:
        for fn in self._own_listeners:
            fn(sym, size, aggr, price)

    def _hist_point(self, inst: Instrument) -> dict:
        st = inst.state
        return {
            "tick": st.tick,
            "t": round(st.sim_time, 3),
            "mid": round(st.mid, 2),
            "p_shift": round(inst.regime.p_shift * 100, 2),
            "aci_bound": round(inst.aci.upper_bound_bps("buy", 25, st), 2),
            "spread_bps": round(st.spread_bps, 2),
            "depth_ratio": round(st.depth_ratio, 3),
            "ofi": round(st.effective_ofi, 3),
        }

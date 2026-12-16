"""Smart order router: Maker chaser (timeout -> market fallback), auto-slicer, instant market,
protective-pause hold queue with 1-click human override. Works in shadow / paper / live modes."""
from __future__ import annotations

import logging
import time
import uuid
from dataclasses import dataclass, field

from ..config import CONTRACT_VALUE_BTC, CONTRACT_VALUE_ETH, options_fee_bps
from ..microstructure.orderbook import side_sign
from ..quant.controller import ExecutionController, StrategyProfile, Receipt
from .ledger import ExecutionLedger
from .paper_sim import PassiveOrder, market_fill, place_passive
from .safety_guards import Order, SafetyGuards

log = logging.getLogger("tapesight.router")


def contract_value(symbol: str) -> float:
    return CONTRACT_VALUE_ETH if symbol.startswith("ETH") else CONTRACT_VALUE_BTC


@dataclass
class ExecTask:
    receipt: dict
    order: Order
    kind: str                      # MAKER | SLICE
    arrival_mid: float
    arrival_c_book: float
    start_t: float
    passive: PassiveOrder | None = None
    slices_left: list = field(default_factory=list)   # [(due_t, qty)]
    taker_qty: float = 0.0
    taker_notional: float = 0.0
    maker_qty: float = 0.0
    maker_notional: float = 0.0
    timed_out: bool = False
    done: bool = False


class Router:
    def __init__(self, hub, profiles: dict[str, StrategyProfile], settings, store=None, rest=None):
        self.hub = hub
        self.profiles = profiles
        self.settings = settings
        self.store = store
        self.rest = rest
        self.safety = SafetyGuards()
        self.controller = ExecutionController(settings.f_maker, settings.f_taker)
        self.ledger = ExecutionLedger(settings.f_taker, store)
        self.tasks: list[ExecTask] = []
        self.receipts: dict[int, dict] = {}
        self.orders: dict[int, Order] = {}
        self.events: list[dict] = []
        self.latencies: list[float] = []
        self.live_log: list[dict] = []
        self._product_ids: dict[str, int] = {}
        self._hubs_listened = {id(hub)}
        hub.add_trade_listener(self._listener_for(hub))

    def _listener_for(self, hub):
        return lambda *a: self._on_trade(*a) if hub is self.hub else None

    def switch_hub(self, hub) -> None:
        """Change market source. In-flight passive orders on the old source are completed at market."""
        if hub is self.hub:
            return
        for t in self.tasks:
            if not t.done:
                if t.passive:
                    self._take(t, t.passive.remaining)
                for _, q in t.slices_left:
                    self._take(t, q)
                t.slices_left = []
                self._finish(t)
        self.tasks = []
        self.hub = hub
        if id(hub) not in self._hubs_listened:
            self._hubs_listened.add(id(hub))
            hub.add_trade_listener(self._listener_for(hub))

    # ------------------------------------------------------------------ fees
    def fees_for(self, symbol: str) -> tuple[float, float]:
        inst = self.hub.get(symbol)
        if inst.state.is_option:
            st = inst.state
            spot = st.spot_price or self.hub.get("BTCUSD").state.mid or 1.0
            cv = contract_value(symbol)
            # bps of underlying notional (Delta option fees: min(notional*f, 3.5% of premium))
            f = options_fee_bps(cv * spot, cv * max(st.mid, 1e-9), india=self.settings.fee_schedule == "india_gst")
            return f, f
        return self.settings.f_maker, self.settings.f_taker

    def notional(self, symbol: str, qty: float) -> float:
        st = self.hub.get(symbol).state
        if st.is_option:
            spot = st.spot_price or self.hub.get("BTCUSD").state.mid
            return qty * contract_value(symbol) * spot
        return qty * contract_value(symbol) * st.mid

    def _emit(self, kind: str, payload: dict) -> None:
        self.events.append({"type": kind, "data": payload})

    def _save(self, r: dict) -> None:
        self.receipts[r["id"]] = r
        if self.store:
            self.store.upsert_receipt(r)
        self._emit("receipt", r)

    # ------------------------------------------------------------------ submit
    def submit(self, order: Order) -> dict:
        inst = self.hub.get(order.symbol)
        profile = self.profiles.get(order.archetype) or self.profiles["MEAN_REVERSION"]
        order.archetype = profile.name
        self.controller.f_maker, self.controller.f_taker = self.fees_for(order.symbol)
        rec: Receipt = self.controller.evaluate_order(order, inst.state, inst.regime.p_shift, inst.aci, inst.fill_model, profile, self.safety)
        self.latencies.append(rec.latency_ms)
        self.latencies = self.latencies[-2000:]
        r = rec.to_dict()
        r["mode"] = self.settings.mode
        r["source"] = inst.state.source
        self.orders[r["id"]] = order
        st = inst.state
        arrival_c_book = st.cost_scale * st.book_walk_bps(order.side, order.qty)
        if r["guard"] in ("IDEMPOTENCY", "POSITION_SYNC", "IDEMPOTENCY_EXIT_SUPPRESS"):
            r["status"] = "BLOCKED"
            self._save(r)
            self._emit("ledger", self.ledger.record_block(r, self.notional(order.symbol, order.qty)))
            return r
        if r["action"] == "PROTECTIVE_PAUSE":
            r["status"] = "HELD"
            self._save(r)
            _, f_t = self.fees_for(order.symbol)
            self.ledger.register_veto(r, st.mid, f_t + arrival_c_book, self.notional(order.symbol, order.qty), st.tick,
                                      f_t + st.cost_scale * st.spread_bps / 2, st.cost_scale)
            return r
        r["status"] = "EXECUTING"
        self._save(r)
        self._dispatch(r, order, arrival_c_book)
        return r

    def _dispatch(self, r: dict, order: Order, arrival_c_book: float) -> None:
        st = self.hub.get(order.symbol).state
        now = st.sim_time
        task = ExecTask(r, order, "MAKER", st.mid, arrival_c_book, now)
        if r["action"] == "INSTANT_MARKET_FILL":
            self._take(task, order.qty)
            self._finish(task)
            self._live_send(order, "market_order")
            return
        if r["action"] == "SMART_MAKER_LIMIT":
            profile = self.profiles[order.archetype]
            tau = 2.0 if order.is_exit else profile.tau_chase_sec
            task.passive = place_passive(st.book, order.side, order.qty, now, tau)
            r["limit_price"] = task.passive.price
            self._live_send(order, "limit_order", limit_price=task.passive.price, post_only=True)
        else:  # AUTO_SLICED_EXECUTION
            task.kind = "SLICE"
            k = 3 if order.qty >= 15 else 2
            t_slice = 4.0 if order.is_exit else 9.0
            base = order.qty // k
            sizes = [base] * k
            sizes[-1] += order.qty - base * k
            gap = t_slice / max(k - 1, 1)
            task.slices_left = [(now + i * gap, q) for i, q in enumerate(sizes) if q > 0]
            r["slices"] = sizes
        self.tasks.append(task)
        self._advance(task, st)

    # ------------------------------------------------------------------ fills
    def _take(self, task: ExecTask, qty: float) -> None:
        st = self.hub.get(task.order.symbol).state
        if qty <= 0:
            return
        mf = market_fill(st.book, task.order.side, qty)
        task.taker_qty += qty
        task.taker_notional += qty * mf.avg_price

    def _on_trade(self, sym, size, aggr, price) -> None:
        for t in self.tasks:
            if t.passive and not t.done and t.order.symbol == sym:
                t.passive.on_trade(size, aggr, price)

    def on_tick(self, symbol: str) -> None:
        inst = self.hub.get(symbol)
        st = inst.state
        for t in list(self.tasks):
            if t.order.symbol == symbol and not t.done:
                self._advance(t, st)
        self.tasks = [t for t in self.tasks if not t.done]
        for e in self.ledger.audit_vetoes(symbol, st.tick, st.mid):
            self._emit("ledger", e)

    def _advance(self, t: ExecTask, st) -> None:
        now = st.sim_time
        if t.kind == "MAKER" and t.passive:
            t.passive.on_book(st.book)
            if t.passive.done:
                self._learn_fill(t, True)
                self._finish(t)
            elif now >= t.passive.deadline_t:
                # chase timeout: cancel passive remainder, send market fallback
                t.timed_out = True
                self._learn_fill(t, False)
                rem = t.passive.remaining
                self._take(t, rem)
                self._live_send(t.order, "market_order", qty=int(rem))
                self._finish(t)
        elif t.kind == "SLICE":
            due = [s for s in t.slices_left if s[0] <= now + 1e-9]
            t.slices_left = [s for s in t.slices_left if s[0] > now + 1e-9]
            for _, q in due:
                self._take(t, q)
                self._live_send(t.order, "market_order", qty=int(q))
            if not t.slices_left:
                self._finish(t)

    def _learn_fill(self, t: ExecTask, filled: bool) -> None:
        inst = self.hub.get(t.order.symbol)
        prof = self.profiles[t.order.archetype]
        tau = 2.0 if t.order.is_exit else prof.tau_chase_sec
        phi = inst.fill_model.features(t.order.side, t.order.qty, tau, inst.state)
        inst.fill_model.update(phi, filled)

    def _finish(self, t: ExecTask) -> None:
        if t.done:
            return
        t.done = True
        if t.passive:
            t.maker_qty = t.passive.filled
            t.maker_notional = t.passive.fill_notional
        qty = t.maker_qty + t.taker_qty
        if qty <= 0:
            return
        avg = (t.maker_notional + t.taker_notional) / qty
        f_m, f_t = self.fees_for(t.order.symbol)
        fee = (t.maker_qty * f_m + t.taker_qty * f_t) / qty
        r = t.receipt
        overridden = r.get("status") == "OVERRIDDEN"
        if not overridden:
            r["status"] = "FILLED"
        r["fill"] = {"avg_price": round(avg, 4), "maker_qty": t.maker_qty, "taker_qty": t.taker_qty, "fee_bps": round(fee, 3), "timed_out": t.timed_out}
        if self.settings.mode != "shadow":
            self.safety.apply_fill(t.order.symbol, t.order.side, qty)
        e = self.ledger.record_execution(r, qty=qty, avg_price=avg, arrival_mid=t.arrival_mid, arrival_c_book_bps=t.arrival_c_book,
                                         fee_bps=fee, maker_qty=t.maker_qty, notional_usd=self.notional(t.order.symbol, qty),
                                         timed_out=t.timed_out, overridden=overridden,
                                         scale=self.hub.get(t.order.symbol).state.cost_scale)
        if self.store:
            self.store.add_fill({"receipt_id": r["id"], "created_ms": time.time() * 1000, **r["fill"]})
        self._save(r)
        self._emit("ledger", e)

    # ------------------------------------------------------------------ human-in-the-loop
    def override(self, receipt_id: int) -> dict:
        r = self.receipts.get(receipt_id)
        if r is None:
            raise KeyError(receipt_id)
        if r["status"] not in ("HELD", "KEPT_PAUSED"):
            return r
        order = self.orders[receipt_id]
        st = self.hub.get(order.symbol).state
        self.ledger.cancel_veto(receipt_id)
        r["status"] = "OVERRIDDEN"
        r["override_ms"] = time.time() * 1000
        task = ExecTask(r, order, "MAKER", st.mid, st.cost_scale * st.book_walk_bps(order.side, order.qty), st.sim_time)
        self._take(task, order.qty)
        self._live_send(order, "market_order")
        self._finish(task)
        return r

    def keep_paused(self, receipt_id: int) -> dict:
        r = self.receipts.get(receipt_id)
        if r is None:
            raise KeyError(receipt_id)
        if r["status"] == "HELD":
            r["status"] = "KEPT_PAUSED"
            self._save(r)
        return r

    # ------------------------------------------------------------------ live delta orders
    def _live_send(self, order: Order, order_type: str, qty: int | None = None, limit_price: float | None = None, post_only: bool = False) -> None:
        if self.settings.mode != "live" or not (self.rest and self.rest.authenticated):
            return
        import asyncio

        async def go():
            try:
                pid = self._product_ids.get(order.symbol)
                if pid is None:
                    prods = await self.rest.products()
                    for p in prods.get("result", []) or []:
                        self._product_ids[p.get("symbol")] = p.get("id")
                    pid = self._product_ids.get(order.symbol)
                res = await self.rest.place_order(pid or 0, order.symbol, int(qty if qty is not None else order.qty), order.side, order_type,
                                                  limit_price=limit_price, time_in_force="gtc", post_only=post_only,
                                                  reduce_only=order.reduce_only, client_order_id=f"ts-{uuid.uuid4().hex[:12]}")
                self.live_log.append({"order_type": order_type, "response": res})
            except Exception as e:  # never crash the engine on a REST failure
                self.live_log.append({"order_type": order_type, "error": str(e)})

        try:
            asyncio.get_running_loop().create_task(go())
        except RuntimeError:
            pass

    def drain_events(self) -> list[dict]:
        ev, self.events = self.events, []
        return ev

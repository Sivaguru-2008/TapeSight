"""Strategy-aware 4-action Expected-Net-Utility execution controller."""
from __future__ import annotations

import itertools
import math
import time
from dataclasses import dataclass, asdict, field

from ..microstructure.orderbook import MarketState

ACTIONS = ("SMART_MAKER_LIMIT", "AUTO_SLICED_EXECUTION", "INSTANT_MARKET_FILL", "PROTECTIVE_PAUSE")
ACTION_LABELS = {
    "SMART_MAKER_LIMIT": "Smart Maker Limit",
    "AUTO_SLICED_EXECUTION": "Auto-Sliced Orders",
    "INSTANT_MARKET_FILL": "Instant Market Fill",
    "PROTECTIVE_PAUSE": "Protective Pause (Veto)",
}


@dataclass
class StrategyProfile:
    name: str
    label: str
    mu_edge_bps: float
    lambda_decay: float
    tau_chase_sec: float
    cascade_sensitive: bool
    shift_thresh: float
    fail_open: bool = False

    def to_dict(self) -> dict:
        return asdict(self)


def default_profiles() -> dict[str, StrategyProfile]:
    return {
        "MEAN_REVERSION": StrategyProfile("MEAN_REVERSION", "Mean-Rev", 18.0, 0.008, 12.0, True, 0.72),
        "SWING_TREND": StrategyProfile("SWING_TREND", "Swing", 28.0, 0.003, 20.0, True, 0.80),
        "BREAKOUT_MOMENTUM": StrategyProfile("BREAKOUT_MOMENTUM", "Breakout", 32.0, 0.085, 3.0, False, 0.95),
        "OPTIONS_INCOME": StrategyProfile("OPTIONS_INCOME", "Options", 45.0, 0.004, 18.0, True, 0.70),
    }


_receipt_ids = itertools.count(1)


def sync_receipt_counter(min_next_id: int) -> None:
    global _receipt_ids
    _receipt_ids = itertools.count(max(1, int(min_next_id)))


@dataclass
class Receipt:
    id: int
    action: str
    action_label: str
    reason: str
    latency_ms: float
    symbol: str
    side: str
    qty: int
    is_exit: bool
    archetype: str
    archetype_label: str
    webhook_id: str | None
    p_shift: float
    c_conf_bps: float
    c_book_bps: float
    edge_bps: float
    depth_change_pct: float
    ofi: float
    ofi_against: float
    spread_bps: float
    p_fill: float | None
    slice_saving_bps: float | None
    utilities: dict
    mid: float
    guard: str | None = None
    status: str = "DECIDED"            # DECIDED | HELD | KEPT_PAUSED | OVERRIDDEN | EXECUTING | FILLED | BLOCKED
    created_ms: float = field(default_factory=lambda: time.time() * 1000)
    tick: int = 0

    def to_dict(self) -> dict:
        return asdict(self)


def explain_choice(chosen: str, p_fill: float, c_conf: float, slice_saving: float) -> str:
    if chosen == "SMART_MAKER_LIMIT":
        return f"Passive post-only at touch: {p_fill*100:.0f}% fill odds beat paying taker fee + {c_conf:.1f} bps bound"
    if chosen == "AUTO_SLICED_EXECUTION":
        return f"Full size walks thin L2 levels; slicing saves ~{slice_saving:.1f} bps of book impact"
    if chosen == "INSTANT_MARKET_FILL":
        return "Alpha decay outweighs maker discount; take liquidity immediately"
    return "Paused"


class ExecutionController:
    def __init__(self, f_maker: float = 2.36, f_taker: float = 5.90):
        self.f_maker = f_maker
        self.f_taker = f_taker

    def _receipt(self, chosen, order, state, regime_p, profile, t0, reason, utilities=None, guard=None,
                 c_conf=0.0, c_book=0.0, p_fill=None, slice_saving=None, mutate=True) -> Receipt:
        return Receipt(
            id=next(_receipt_ids) if mutate else 0,
            action=chosen,
            action_label=ACTION_LABELS[chosen],
            reason=reason,
            latency_ms=round((time.perf_counter() - t0) * 1000, 3),
            symbol=order.symbol,
            side=order.side,
            qty=int(order.qty),
            is_exit=order.is_exit,
            archetype=profile.name,
            archetype_label=profile.label,
            webhook_id=order.webhook_id,
            p_shift=round(regime_p, 4),
            c_conf_bps=round(c_conf, 2),
            c_book_bps=round(c_book, 2),
            edge_bps=profile.mu_edge_bps,
            depth_change_pct=round((state.depth_ratio - 1.0) * 100, 1),
            ofi=round(state.effective_ofi, 3),
            ofi_against=round(state.ofi_against_for(order.side), 3),
            spread_bps=round(state.spread_bps, 2),
            p_fill=None if p_fill is None else round(p_fill, 3),
            slice_saving_bps=None if slice_saving is None else round(slice_saving, 2),
            utilities=utilities or {},
            mid=round(state.mid, 2),
            guard=guard,
            tick=state.tick,
        )

    def evaluate_order(self, order, state: MarketState, regime_p_shift: float, aci, fill_model, profile: StrategyProfile, safety, mutate: bool = True) -> Receipt:
        t0 = time.perf_counter()
        f_maker, f_taker = self.f_maker, self.f_taker
        R = lambda chosen, reason, **kw: self._receipt(chosen, order, state, regime_p_shift, profile, t0, reason, mutate=mutate, **kw)

        # 1. HARD OPERATIONAL INVARIANTS
        dup = safety.is_duplicate_webhook(order) if mutate else safety.peek_duplicate_webhook(order)
        if dup:
            if order.is_exit:
                # Exit-safety: a duplicated exit is *suppressed*, never vetoed into an unprotected state;
                # the first copy of the exit already executes.
                return R("INSTANT_MARKET_FILL", "Duplicate exit webhook: first copy already routed; duplicate suppressed (no double close)", guard="IDEMPOTENCY_EXIT_SUPPRESS")
            return R("PROTECTIVE_PAUSE", "Duplicate webhook ID blocked by idempotency guard", guard="IDEMPOTENCY")
        if not order.is_exit and safety.has_position_desync(order):
            return R("PROTECTIVE_PAUSE", "Bot-to-exchange position desync detected; blocked to prevent over-leverage", guard="POSITION_SYNC")
        if state.age_ms > safety.feed_lag_limit_ms:
            if order.is_exit or profile.fail_open:
                return R("INSTANT_MARKET_FILL", "Feed lag >2s: Fail-Open / Exit pass-through safety fallback", guard="FEED_LAG")
            return R("PROTECTIVE_PAUSE", "Feed lag >2s: Fail-Closed entry pause", guard="FEED_LAG")

        # 2. COST & FILL PROBABILITY ESTIMATES
        qty = int(order.qty)
        k = state.cost_scale  # options: premium-bps -> bps of underlying notional (fee units)
        c_conf_full = k * aci.upper_bound_bps(order.side, qty, state)
        k_slices = 3 if qty >= 15 else 2
        c_book_full = k * state.book_walk_bps(order.side, qty)
        c_book_slice = k * state.book_walk_bps(order.side, max(1, qty // k_slices))
        ofi_against = state.ofi_against_for(order.side)

        tau = 2.0 if order.is_exit else profile.tau_chase_sec
        p_fill = fill_model.predict_prob(order.side, qty, tau, state)
        passive_adv_bps = max(0.3, k * 0.35 * aci.predict_drift_bps(order.side, state) + 1.5 * max(0.0, ofi_against))
        fallback_cost_bps = c_conf_full + 1.8 * tau * k * state.vol_bps_per_sec

        # 3. EXPECTED NET UTILITY (bps)
        mu = 500.0 if order.is_exit else profile.mu_edge_bps
        lam = 0.04 if order.is_exit else profile.lambda_decay
        u_market = mu - f_taker - c_conf_full
        # passive fill avoids the taker fee and the half-spread (c_conf already contains it)
        u_maker = (
            p_fill * (mu - f_maker - passive_adv_bps)
            + (1.0 - p_fill) * (mu * math.exp(-lam * tau) - f_taker - fallback_cost_bps)
        )
        slice_saving = max(0.0, c_book_full - c_book_slice)
        t_slice = 4.0 if order.is_exit else 9.0
        f_slice = 0.4 * f_maker + 0.6 * f_taker
        u_slice = (
            mu * math.exp(-lam * (t_slice / 2.0))
            - f_slice
            - (c_conf_full - 0.75 * slice_saving)
            - (0.0 if slice_saving > 3.5 else 4.0)
        )
        utilities = {
            "SMART_MAKER_LIMIT": round(u_maker, 2),
            "AUTO_SLICED_EXECUTION": round(u_slice, 2),
            "INSTANT_MARKET_FILL": round(u_market, 2),
        }
        common = dict(utilities=utilities, c_conf=c_conf_full, c_book=c_book_full, p_fill=p_fill, slice_saving=slice_saving)

        # 4. MANDATORY EXIT-SAFETY RULE: exits never get PROTECTIVE_PAUSE
        if order.is_exit:
            if regime_p_shift > 0.75:
                chosen = "AUTO_SLICED_EXECUTION" if slice_saving > 6.0 else "INSTANT_MARKET_FILL"
                return R(chosen, "EXIT-SAFETY RULE: Stop-loss/exit never paused; routed immediately during high stress", **common)
            chosen = max(utilities, key=utilities.get)
            return R(chosen, "EXIT-SAFETY RULE: Guaranteed exit completion optimizing net fill cost", **common)

        # 5. ENTRY REGIME & CONFORMAL EDGE PROTECTION
        utilities["PROTECTIVE_PAUSE"] = 0.0
        toxic_cascade = (
            profile.cascade_sensitive
            and regime_p_shift >= profile.shift_thresh
            and (ofi_against > 0.35 or state.depth_ratio < 0.40 or c_conf_full > profile.mu_edge_bps)
        )
        if toxic_cascade or max(u_maker, u_slice, u_market) < 0.0:
            why = "Toxic cascade + " if toxic_cascade else ""
            return R("PROTECTIVE_PAUSE",
                     f"{why}slippage bound ({c_conf_full:.1f} bps + {f_taker:.2f} bps fee) exceeds {profile.mu_edge_bps:.1f} bps strategy edge",
                     **common)
        chosen = max(("SMART_MAKER_LIMIT", "AUTO_SLICED_EXECUTION", "INSTANT_MARKET_FILL"), key=utilities.get)
        return R(chosen, explain_choice(chosen, p_fill, c_conf_full, slice_saving), **common)

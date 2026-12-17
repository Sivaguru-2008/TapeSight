"""4-Pillar Execution Savings Ledger & Horizon Veto Auditor.

Every executed order is compared against the counterfactual *Standard Delta Bot* (B0):
100% taker at arrival = taker fee + full L2 book-walk at the arrival snapshot.

Pillars
  1. Maker Fees Saved          (f_taker - realised blended fee)  x notional
  2. Spread & Impact Saved     (arrival c_book - realised slippage vs arrival mid) x notional
  3. Net Veto Impact           avoided losses - missed winners on paused entries (horizon audit)
  4. Duplicate/Desync Notional Blocked
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field


@dataclass
class PendingVeto:
    receipt_id: int
    symbol: str
    side: str
    qty: int
    arrival_mid: float
    baseline_cost_bps: float
    notional_usd: float
    due_tick: int
    exit_cost_bps: float
    scale: float = 1.0


@dataclass
class LedgerTotals:
    maker_fees_saved_usd: float = 0.0
    maker_fees_saved_bps_sum: float = 0.0
    spread_impact_saved_usd: float = 0.0
    spread_impact_saved_bps_sum: float = 0.0
    avoided_losses_usd: float = 0.0
    missed_winners_usd: float = 0.0
    blocked_notional_usd: float = 0.0
    blocked_count: int = 0
    executed: int = 0
    timeouts: int = 0
    vetoes_audited: int = 0
    cum_alpha: list = field(default_factory=list)


class ExecutionLedger:
    def __init__(self, f_taker: float, store=None, horizon_ticks: int = 120):
        self.f_taker = f_taker
        self.store = store
        self.horizon = horizon_ticks
        self.t = LedgerTotals()
        self.entries: list[dict] = []
        self.pending_vetoes: list[PendingVeto] = []
        self.standard_bot_cost_usd = 0.0
        self.tapesight_cost_usd = 0.0

    def _push(self, e: dict) -> dict:
        e.setdefault("created_ms", time.time() * 1000)
        self.entries.append(e)
        if self.store:
            self.store.add_ledger(e)
        return e

    def _alpha_point(self) -> None:
        tot = self.total_saved_usd()
        self.t.cum_alpha.append({
            "n": len(self.t.cum_alpha) + 1,
            "usd": round(tot, 4),
            "bps": round(self.t.maker_fees_saved_bps_sum + self.t.spread_impact_saved_bps_sum, 3),
            "standard_bot_cost_usd": round(self.standard_bot_cost_usd, 4),
            "tapesight_cost_usd": round(self.tapesight_cost_usd, 4),
        })

    def record_execution(self, receipt: dict, *, qty: float, avg_price: float, arrival_mid: float, arrival_c_book_bps: float,
                         fee_bps: float, maker_qty: float, notional_usd: float, timed_out: bool, overridden: bool = False,
                         scale: float = 1.0) -> dict:
        s = 1 if receipt["side"] == "buy" else -1
        denom = max(arrival_mid, 1e-9)
        slip_bps = scale * s * (avg_price - arrival_mid) / denom * 1e4   # adverse positive, bps of notional
        fee_saved_bps = self.f_taker - fee_bps
        impact_saved_bps = arrival_c_book_bps - slip_bps
        baseline_cost_bps = self.f_taker + arrival_c_book_bps
        actual_cost_bps = fee_bps + slip_bps
        self.t.executed += 1
        self.t.timeouts += int(timed_out)
        self.t.maker_fees_saved_usd += fee_saved_bps * 1e-4 * notional_usd
        self.t.maker_fees_saved_bps_sum += fee_saved_bps
        self.t.spread_impact_saved_usd += impact_saved_bps * 1e-4 * notional_usd
        self.t.spread_impact_saved_bps_sum += impact_saved_bps
        self.standard_bot_cost_usd += baseline_cost_bps * 1e-4 * notional_usd
        self.tapesight_cost_usd += actual_cost_bps * 1e-4 * notional_usd
        e = self._push({
            "kind": "EXECUTION", "receipt_id": receipt["id"], "symbol": receipt["symbol"], "side": receipt["side"], "qty": qty,
            "action": receipt["action"], "action_label": receipt["action_label"], "is_exit": receipt["is_exit"],
            "avg_price": round(avg_price, 4), "arrival_mid": round(arrival_mid, 4), "maker_qty": maker_qty,
            "fee_bps": round(fee_bps, 3), "slippage_bps": round(slip_bps, 3), "baseline_cost_bps": round(baseline_cost_bps, 3),
            "actual_cost_bps": round(actual_cost_bps, 3), "fee_saved_bps": round(fee_saved_bps, 3), "impact_saved_bps": round(impact_saved_bps, 3),
            "net_saved_bps": round(baseline_cost_bps - actual_cost_bps, 3),
            "net_saved_usd": round((baseline_cost_bps - actual_cost_bps) * 1e-4 * notional_usd, 4),
            "notional_usd": round(notional_usd, 2), "timed_out": timed_out, "overridden": overridden,
        })
        self._alpha_point()
        return e

    def record_block(self, receipt: dict, notional_usd: float) -> dict:
        self.t.blocked_notional_usd += notional_usd
        self.t.blocked_count += 1
        return self._push({"kind": "BLOCKED", "receipt_id": receipt["id"], "symbol": receipt["symbol"], "side": receipt["side"],
                           "qty": receipt["qty"], "guard": receipt.get("guard"), "notional_usd": round(notional_usd, 2),
                           "action_label": receipt["action_label"]})

    def register_veto(self, receipt: dict, arrival_mid: float, baseline_cost_bps: float, notional_usd: float, tick: int, exit_cost_bps: float,
                      scale: float = 1.0) -> None:
        self.pending_vetoes.append(PendingVeto(receipt["id"], receipt["symbol"], receipt["side"], receipt["qty"], arrival_mid,
                                               baseline_cost_bps, notional_usd, tick + self.horizon, exit_cost_bps, scale))

    def cancel_veto(self, receipt_id: int) -> None:
        self.pending_vetoes = [v for v in self.pending_vetoes if v.receipt_id != receipt_id]

    def audit_vetoes(self, symbol: str, tick: int, mid: float) -> list[dict]:
        """Horizon veto audit: what would the paused entry have earned as a market round-trip?"""
        out, keep = [], []
        for v in self.pending_vetoes:
            if v.symbol != symbol or tick < v.due_tick:
                keep.append(v)
                continue
            s = 1 if v.side == "buy" else -1
            gross = v.scale * s * (mid - v.arrival_mid) / max(v.arrival_mid, 1e-9) * 1e4
            hyp = gross - v.baseline_cost_bps - v.exit_cost_bps
            usd = hyp * 1e-4 * v.notional_usd
            if hyp < 0:
                self.t.avoided_losses_usd += -usd
            else:
                self.t.missed_winners_usd += usd
            self.t.vetoes_audited += 1
            out.append(self._push({"kind": "VETO_AUDIT", "receipt_id": v.receipt_id, "symbol": symbol, "side": v.side, "qty": v.qty,
                                   "hypothetical_pnl_bps": round(hyp, 3), "hypothetical_pnl_usd": round(usd, 4),
                                   "verdict": "AVOIDED_LOSS" if hyp < 0 else "MISSED_WINNER", "notional_usd": round(v.notional_usd, 2),
                                   "action_label": "Protective Pause (Veto)"}))
        self.pending_vetoes = keep
        if out:
            self._alpha_point()
        return out

    def total_saved_usd(self) -> float:
        t = self.t
        return t.maker_fees_saved_usd + t.spread_impact_saved_usd + (t.avoided_losses_usd - t.missed_winners_usd)

    def summary(self) -> dict:
        t = self.t
        n = max(t.executed, 1)
        return {
            "maker_fees_saved_usd": round(t.maker_fees_saved_usd, 4),
            "maker_fees_saved_bps_avg": round(t.maker_fees_saved_bps_sum / n, 3),
            "spread_impact_saved_usd": round(t.spread_impact_saved_usd, 4),
            "spread_impact_saved_bps_avg": round(t.spread_impact_saved_bps_sum / n, 3),
            "net_veto_impact_usd": round(t.avoided_losses_usd - t.missed_winners_usd, 4),
            "avoided_losses_usd": round(t.avoided_losses_usd, 4),
            "missed_winners_usd": round(t.missed_winners_usd, 4),
            "blocked_notional_usd": round(t.blocked_notional_usd, 2),
            "blocked_count": t.blocked_count,
            "executed": t.executed,
            "timeouts": t.timeouts,
            "vetoes_audited": t.vetoes_audited,
            "pending_vetoes": len(self.pending_vetoes),
            "total_saved_usd": round(self.total_saved_usd(), 4),
            "standard_bot_cost_usd": round(self.standard_bot_cost_usd, 4),
            "tapesight_cost_usd": round(self.tapesight_cost_usd, 4),
            "cum_alpha": t.cum_alpha[-300:],
        }

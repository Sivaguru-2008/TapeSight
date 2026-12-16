import { useState } from "react";
import { api } from "../api";
import type { Receipt } from "../types";
import { ACTION_COLOR, ACTION_TINT, ARCHETYPE_LABEL, GUARD_LABEL, STATUS_LABEL, fmt } from "../types";

const SHORT: Record<string, string> = { SMART_MAKER_LIMIT: "Maker", AUTO_SLICED_EXECUTION: "Slice", INSTANT_MARKET_FILL: "Mkt" };

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[112px_1fr] gap-2 py-[3px]">
      <span className="text-slate-400">{k}</span>
      <span className="text-slate-100">{children}</span>
    </div>
  );
}

export default function DecisionReceiptCard({ r, onUpdate }: { r: Receipt; onUpdate: (r: Receipt) => void }) {
  const [busy, setBusy] = useState(false);
  const color = ACTION_COLOR[r.action];
  const pauseHeld = r.action === "PROTECTIVE_PAUSE" && (r.status === "HELD" || r.status === "KEPT_PAUSED");
  const stress = r.p_shift >= 0.75 ? "High Stress" : r.p_shift >= 0.4 ? "Elevated" : "Calm";
  const contract = r.symbol.includes("-C") || r.symbol.includes("-P") ? `${r.symbol} Option` : `${r.symbol} Perp`;
  const act = async (path: string) => {
    setBusy(true);
    try {
      onUpdate(await api<Receipt>(path, "POST"));
    } finally {
      setBusy(false);
    }
  };
  const utils = ["SMART_MAKER_LIMIT", "AUTO_SLICED_EXECUTION", "INSTANT_MARKET_FILL"].filter((k) => k in r.utilities);
  return (
    <div className="card overflow-hidden text-[12px]">
      <div className="h-[2px] bg-delta" />
      <div className="p-3">
        <div className="flex items-center justify-between">
          <span className="label">TapeSight · Pre-Trade Receipt</span>
          <span className="pill px-2 py-0.5 num text-[11px] text-slate-300">{fmt(r.latency_ms, 2)} ms · #{String(r.id).padStart(3, "0")}</span>
        </div>
        <div className="mt-2 rounded-md px-3 py-2 text-center font-semibold tracking-wide border"
          style={{ background: ACTION_TINT[r.action], color, borderColor: color + "55" }}>
          ACTION: {r.action_label.toUpperCase()} {r.is_exit ? "(EXIT)" : "(ENTRY)"}
        </div>
        <div className="mt-2 num">
          <Row k="Contract:">{contract} ({r.side === "buy" ? "Buy" : "Sell"} {r.qty}) <span className="text-delta">[{ARCHETYPE_LABEL[r.archetype] ?? r.archetype}]</span></Row>
          <Row k="Regime-Break:">{fmt(r.p_shift * 100, 1)}% <span className="text-slate-400">({stress})</span></Row>
          <Row k="Slippage Bound:">{fmt(r.c_conf_bps, 1)} bps <span className="text-slate-400">(Strategy Edge: {fmt(r.edge_bps, 1)} bps)</span></Row>
          <Row k="L2 Book Depth:">{r.depth_change_pct >= 0 ? "+" : ""}{fmt(r.depth_change_pct, 0)}% vs avg <span className="text-slate-500">|</span> OFI: {fmt(r.ofi, 2)}</Row>
          {utils.length > 0 && (
            <Row k="Net Utilities:">
              {utils.map((k, i) => (
                <span key={k} className={r.action === k ? "font-semibold" : ""} style={{ color: r.action === k ? ACTION_COLOR[k] : undefined }}>
                  {i > 0 && <span className="text-slate-500"> | </span>}{SHORT[k]} {fmt(r.utilities[k], 1)}
                </span>
              ))}
            </Row>
          )}
          {r.p_fill !== null && <Row k="Passive Fill P:">{fmt(r.p_fill * 100, 0)}%{r.limit_price ? ` @ ${r.limit_price}` : ""}{r.slices ? ` · slices ${r.slices.join("/")}` : ""}</Row>}
          <Row k="Reason:"><span className="font-sans">{r.reason}</span></Row>
          {r.guard && <Row k="Guard:"><span className="text-delta font-sans">{GUARD_LABEL[r.guard] ?? r.guard}</span></Row>}
          {r.fill && (
            <Row k="Fill:">
              avg {fmt(r.fill.avg_price, 2)} · maker {r.fill.maker_qty} / taker {r.fill.taker_qty} · fee {fmt(r.fill.fee_bps, 2)} bps
              {r.fill.timed_out && <span className="text-rose"> · chase timed out</span>}
            </Row>
          )}
        </div>
        <div className="mt-2 flex items-center justify-between">
          <span className={`text-[11px] font-semibold ${r.status === "OVERRIDDEN" ? "text-delta" : r.status === "BLOCKED" || r.status === "HELD" ? "text-rose" : "text-mint"}`}>
            {r.status === "OVERRIDDEN" ? "OVERRIDDEN BY TRADER" : STATUS_LABEL[r.status] ?? r.status}
          </span>
          {pauseHeld && (
            <div className="flex gap-2">
              <button disabled={busy || r.status === "KEPT_PAUSED"} onClick={() => act(`/api/receipts/${r.id}/keep`)}
                className="px-2.5 py-1 rounded-md bg-mint/15 text-mint border border-mint/40 hover:bg-mint/25 disabled:opacity-50">
                Keep Paused ✓
              </button>
              <button disabled={busy} onClick={() => act(`/api/receipts/${r.id}/override`)}
                className="px-2.5 py-1 rounded-md bg-delta text-white hover:bg-orange-500 disabled:opacity-50">
                Human Override
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

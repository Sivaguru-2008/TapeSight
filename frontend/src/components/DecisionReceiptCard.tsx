import { useState } from "react";
import { Check, ShieldAlert } from "lucide-react";
import { api } from "../api";
import type { Receipt } from "../types";
import { ACTION_COLOR, ACTION_TINT, ARCHETYPE_LABEL, GUARD_LABEL, STATUS_LABEL, fmt } from "../types";

const UTILITY_ORDER = [
  { key: "SMART_MAKER_LIMIT", label: "Smart Maker" },
  { key: "AUTO_SLICED_EXECUTION", label: "Auto-Slice" },
  { key: "INSTANT_MARKET_FILL", label: "Instant Mkt" },
  { key: "PROTECTIVE_PAUSE", label: "Pause (Veto)" },
];

export default function DecisionReceiptCard({ r, onUpdate }: { r: Receipt; onUpdate: (r: Receipt) => void }) {
  const [busy, setBusy] = useState(false);
  const color = ACTION_COLOR[r.action] ?? "#1D4ED8";
  const tint = ACTION_TINT[r.action] ?? "#EFF6FF";
  const pauseHeld = r.action === "PROTECTIVE_PAUSE" && (r.status === "HELD" || r.status === "KEPT_PAUSED");
  const stress = r.p_shift >= 0.75 ? "High Stress" : r.p_shift >= 0.4 ? "Elevated" : "Calm";

  const act = async (path: string) => {
    setBusy(true);
    try {
      onUpdate(await api<Receipt>(path, "POST"));
    } finally {
      setBusy(false);
    }
  };

  const utilEntries = UTILITY_ORDER.filter((u) => u.key in r.utilities);
  const maxAbsUtil = Math.max(1, ...utilEntries.map((u) => Math.abs(r.utilities[u.key] ?? 0)));

  return (
    <div className="card overflow-hidden text-[12px] flex">
      <div className="w-1 shrink-0" style={{ background: color }} />
      <div className="p-3.5 flex-1 space-y-2.5">
        {/* Top Row: Action Pill + Receipt # */}
        <div className="flex items-center justify-between gap-2">
          <span
            className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1"
            style={{ background: tint, color, borderColor: color + "40" }}
          >
            {r.is_exit && <ShieldAlert size={11} />}
            {r.action_label} ({r.is_exit ? "Exit" : "Entry"})
          </span>
          <span className="num text-[11px] text-slate-400">
            {fmt(r.latency_ms, 2)} ms · #{String(r.id).padStart(3, "0")}
          </span>
        </div>

        {/* Order & Plain-English Why */}
        <div>
          <div className="font-semibold text-slate-900 num text-[12.5px]">
            <span className={r.side === "buy" ? "text-mint" : "text-rose"}>{r.side.toUpperCase()}</span> {r.qty} {r.symbol}{" "}
            <span className="font-sans font-normal text-slate-500 text-[11.5px]">
              · {ARCHETYPE_LABEL[r.archetype] ?? r.archetype}
            </span>
          </div>
          <p className="text-[11.5px] text-slate-600 mt-1 leading-snug">{r.reason}</p>
        </div>

        {/* Compact Key Stats Grid */}
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] bg-slate-50 rounded-lg p-2.5 border border-hair">
          <div className="whitespace-nowrap">
            <span className="text-slate-500">Risk: </span>
            <span className={`num font-semibold ${r.p_shift >= 0.72 ? "text-rose" : "text-slate-900"}`}>
              {fmt(r.p_shift * 100, 1)}% ({stress})
            </span>
          </div>
          <div className="whitespace-nowrap">
            <span className="text-slate-500">Slip/Edge: </span>
            <span className="num font-semibold text-slate-900">
              {fmt(r.c_conf_bps, 1)} / {fmt(r.edge_bps, 1)} bps
            </span>
          </div>
          <div className="whitespace-nowrap">
            <span className="text-slate-500">Depth: </span>
            <span className="num text-slate-800">
              {r.depth_change_pct >= 0 ? "+" : ""}
              {fmt(r.depth_change_pct, 0)}%
            </span>
          </div>
          <div className="whitespace-nowrap">
            <span className="text-slate-500">Fill Odds: </span>
            <span className="num text-slate-800">
              {r.p_fill !== null ? `${fmt(r.p_fill * 100, 0)}%` : "—"}
              {r.limit_price ? ` @ ${r.limit_price}` : ""}
            </span>
          </div>
        </div>

        {/* Net Utility Comparison */}
        {utilEntries.length > 0 && (
          <div className="space-y-1 pt-0.5">
            {utilEntries.map((u) => {
              const val = r.utilities[u.key] ?? 0;
              const isChosen = r.action === u.key;
              const barW = Math.max(4, (Math.abs(val) / maxAbsUtil) * 100);
              const uColor = ACTION_COLOR[u.key] ?? "#64748B";
              return (
                <div key={u.key} className="grid grid-cols-[80px_1fr_46px] items-center gap-2 text-[10.5px]">
                  <span className={isChosen ? "font-semibold text-slate-900" : "text-slate-500"}>{u.label}</span>
                  <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-1.5 rounded-full"
                      style={{
                        width: `${val === 0 ? 10 : barW}%`,
                        background: val < 0 && !isChosen ? "#CBD5E1" : uColor,
                      }}
                    />
                  </div>
                  <span className={`num text-right ${isChosen ? "font-semibold text-slate-900" : "text-slate-500"}`}>
                    {val > 0 ? "+" : ""}
                    {fmt(val, 1)}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {r.guard && (
          <div className="text-[11px] font-semibold text-amber">
            Safety Guard: {GUARD_LABEL[r.guard] ?? r.guard}
          </div>
        )}

        {r.fill && (
          <div className="rounded-lg bg-mint-tint border border-emerald-200 px-2.5 py-1.5 num text-[11px] text-slate-800 flex justify-between">
            <span>
              Filled @ <strong className="text-slate-900">{fmt(r.fill.avg_price, 2)}</strong> ({r.fill.maker_qty}m / {r.fill.taker_qty}t)
            </span>
            <span className="font-semibold text-mint">
              {fmt(r.fill.fee_bps, 2)} bps{r.fill.timed_out ? " · timeout" : ""}
            </span>
          </div>
        )}

        {/* Status + Human Controls */}
        <div className="flex items-center justify-between pt-1 border-t border-hair">
          <span
            className={`text-[11px] font-semibold ${
              r.status === "OVERRIDDEN"
                ? "text-amber"
                : r.status === "BLOCKED" || r.status === "HELD"
                  ? "text-rose"
                  : "text-mint"
            }`}
          >
            {r.status === "OVERRIDDEN" ? "OVERRIDDEN BY TRADER" : STATUS_LABEL[r.status] ?? r.status}
          </span>
          {pauseHeld && (
            <div className="flex gap-1.5">
              <button
                disabled={busy || r.status === "KEPT_PAUSED"}
                onClick={() => act(`/api/receipts/${r.id}/keep`)}
                className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-medium flex items-center gap-1 disabled:opacity-50"
              >
                <Check size={11} /> Keep Paused
              </button>
              <button
                disabled={busy}
                onClick={() => act(`/api/receipts/${r.id}/override`)}
                className="px-2.5 py-1 rounded-md bg-rose hover:bg-red-700 text-white text-[11px] font-semibold disabled:opacity-50"
              >
                Human Override
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api";
import type { LedgerEntry, LedgerSummary } from "../types";
import { fmt, usd } from "../types";

function Kpi({ n, title, value, sub, color }: { n: number; title: string; value: string; sub: string; color: string }) {
  return (
    <div className="card p-4 relative overflow-hidden">
      <div className="absolute top-0 left-0 right-0 h-[2px]" style={{ background: color }} />
      <div className="label">({n}) {title}</div>
      <div className="num text-2xl mt-1" style={{ color }}>{value}</div>
      <div className="text-[11px] text-slate-400 mt-1">{sub}</div>
    </div>
  );
}

export default function TabSavingsLedger() {
  const [data, setData] = useState<{ summary: LedgerSummary; entries: LedgerEntry[] } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api<{ summary: LedgerSummary; entries: LedgerEntry[] }>("/api/ledger").then((d) => alive && setData(d)).catch(() => undefined);
    load();
    const id = window.setInterval(load, 2000);
    return () => { alive = false; window.clearInterval(id); };
  }, []);
  if (!data) return <div className="p-10 text-slate-400">Loading ledger…</div>;
  const s = data.summary;
  const rows = data.entries.slice().reverse();
  return (
    <div className="p-4 space-y-4">
      <div className="grid grid-cols-4 gap-3">
        <Kpi n={1} title="Maker Fees Saved" value={usd(s.maker_fees_saved_usd)} sub={`avg ${fmt(s.maker_fees_saved_bps_avg, 2)} bps / fill vs 5.90 bps taker`} color="#10B981" />
        <Kpi n={2} title="Spread & Impact Saved" value={usd(s.spread_impact_saved_usd)} sub={`avg ${fmt(s.spread_impact_saved_bps_avg, 2)} bps vs arrival L2 book-walk`} color="#38BDF8" />
        <Kpi n={3} title="Net Veto Impact" value={usd(s.net_veto_impact_usd)} sub={`avoided ${usd(s.avoided_losses_usd)} − missed ${usd(s.missed_winners_usd)} · ${s.vetoes_audited} audited, ${s.pending_vetoes} pending`} color="#F97316" />
        <Kpi n={4} title="Duplicate/Desync Blocked" value={usd(s.blocked_notional_usd, 0)} sub={`${s.blocked_count} orders blocked by guards`} color="#F43F5E" />
      </div>
      <div className="card p-4">
        <div className="flex justify-between"><span className="label">Cumulative Execution Alpha (USD saved vs Standard Delta Bot)</span>
          <span className="num text-mint">{usd(s.total_saved_usd)} total · {s.executed} fills · {s.timeouts} chase timeouts</span></div>
        <div className="h-[220px] mt-2">
          <ResponsiveContainer>
            <AreaChart data={s.cum_alpha ?? []} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#10B981" stopOpacity={0.4} /><stop offset="100%" stopColor="#10B981" stopOpacity={0} /></linearGradient>
              </defs>
              <CartesianGrid stroke="#1B2741" vertical={false} />
              <XAxis dataKey="n" stroke="#273552" tick={{ fill: "#4B5B7A", fontSize: 10 }} />
              <YAxis stroke="#273552" tick={{ fill: "#4B5B7A", fontSize: 10 }} />
              <Tooltip contentStyle={{ background: "#121A2D", border: "1px solid #273552", fontSize: 11 }} />
              <Area type="monotone" dataKey="usd" name="USD saved" stroke="#10B981" fill="url(#ga)" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="card p-4">
        <div className="label mb-2">Trade-by-Trade Audit</div>
        <div className="overflow-auto max-h-[420px]">
          <table className="w-full text-[12px]">
            <thead className="text-slate-400 text-left sticky top-0 bg-card">
              <tr>{["#", "Kind", "Order", "Action", "Fee bps", "Slip bps", "Baseline bps", "Actual bps", "Saved bps", "Saved USD", "Notes"].map((h) => <th key={h} className="py-1.5 pr-3 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="num">
              {rows.length === 0 && <tr><td colSpan={11} className="py-4 text-slate-500 font-sans">No ledger entries yet.</td></tr>}
              {rows.map((e, i) => {
                const bad = e.timed_out && (e.net_saved_bps ?? 0) < 0;
                return (
                  <tr key={i} className={`border-t border-hair ${bad ? "bg-rose-tint" : ""}`}>
                    <td className="py-1 pr-3 text-slate-400">{e.receipt_id}</td>
                    <td className="pr-3">{e.kind === "EXECUTION" ? "Fill" : e.kind === "BLOCKED" ? "Blocked" : "Veto Audit"}</td>
                    <td className="pr-3">{e.side?.toUpperCase()} {e.qty} {e.symbol}{e.is_exit ? " (exit)" : ""}</td>
                    <td className="pr-3 font-sans">{e.action_label}</td>
                    <td className="pr-3">{fmt(e.fee_bps)}</td>
                    <td className="pr-3">{fmt(e.slippage_bps)}</td>
                    <td className="pr-3">{fmt(e.baseline_cost_bps)}</td>
                    <td className="pr-3">{fmt(e.actual_cost_bps)}</td>
                    <td className={`pr-3 ${(e.net_saved_bps ?? e.hypothetical_pnl_bps ?? 0) < 0 && e.kind === "EXECUTION" ? "text-rose" : "text-mint"}`}>
                      {e.kind === "VETO_AUDIT" ? fmt(-(e.hypothetical_pnl_bps ?? 0)) : fmt(e.net_saved_bps)}
                    </td>
                    <td className="pr-3">{e.kind === "EXECUTION" ? usd(e.net_saved_usd, 3) : e.kind === "VETO_AUDIT" ? usd(-(e.hypothetical_pnl_usd ?? 0), 3) : usd(e.notional_usd, 0)}</td>
                    <td className="pr-3 font-sans text-slate-400">
                      {bad ? <span className="text-rose">Passive chase timed out → paid market fallback</span> : e.timed_out ? "Chase timeout (fallback)" : ""}
                      {e.overridden ? <span className="text-delta">Overridden by trader</span> : ""}
                      {e.kind === "VETO_AUDIT" ? (e.verdict === "AVOIDED_LOSS" ? "Avoided loss" : <span className="text-rose">Missed winner</span>) : ""}
                      {e.guard ?? ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

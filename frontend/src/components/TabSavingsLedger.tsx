import { useEffect, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, RotateCcw } from "lucide-react";
import { api } from "../api";
import type { LedgerEntry, LedgerSummary } from "../types";
import { fmt, usd } from "../types";

function Kpi({ n, title, value, sub, color }: { n: number; title: string; value: string; sub: string; color: string }) {
  return (
    <div className="card p-4 border-t-[3px]" style={{ borderTopColor: color }}>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {n}. {title}
      </div>
      <div className="num text-2xl font-bold mt-1" style={{ color }}>
        {value}
      </div>
      <div className="text-[11.5px] text-slate-500 mt-1">{sub}</div>
    </div>
  );
}

const ACTION_COLORS: Record<string, string> = {
  "Smart Maker Limit": "#059669",
  "Auto-Sliced Orders": "#0284C7",
  "Instant Market Fill": "#D97706",
  "Protective Pause (Veto)": "#DC2626",
};

export default function TabSavingsLedger() {
  const [data, setData] = useState<{ summary: LedgerSummary; entries: LedgerEntry[] } | null>(null);
  const [kindFilter, setKindFilter] = useState<"ALL" | "EXECUTION" | "BLOCKED" | "VETO_AUDIT">("ALL");
  const [resetting, setResetting] = useState(false);

  const load = () =>
    api<{ summary: LedgerSummary; entries: LedgerEntry[] }>("/api/ledger")
      .then((d) => setData(d))
      .catch(() => undefined);

  useEffect(() => {
    let alive = true;
    const poll = () => {
      api<{ summary: LedgerSummary; entries: LedgerEntry[] }>("/api/ledger")
        .then((d) => alive && setData(d))
        .catch(() => undefined);
    };
    poll();
    const id = window.setInterval(poll, 2000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  const resetLedger = async () => {
    setResetting(true);
    try {
      await api("/api/ledger/reset", "POST");
      await load();
    } finally {
      setResetting(false);
    }
  };

  const exportCsv = () => {
    if (!data) return;
    const headers = ["receipt_id", "kind", "symbol", "side", "qty", "action", "fee_bps", "slippage_bps", "baseline_cost_bps", "actual_cost_bps", "net_saved_bps", "net_saved_usd", "notional_usd"];
    const lines = [
      headers.join(","),
      ...data.entries.map((e) =>
        [
          e.receipt_id,
          e.kind,
          e.symbol,
          e.side,
          e.qty,
          `"${e.action_label ?? ""}"`,
          e.fee_bps ?? "",
          e.slippage_bps ?? "",
          e.baseline_cost_bps ?? "",
          e.actual_cost_bps ?? "",
          e.net_saved_bps ?? "",
          e.net_saved_usd ?? "",
          e.notional_usd,
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "tapesight_savings_ledger.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!data) return <div className="p-10 text-slate-500">Loading savings ledger…</div>;

  const s = data.summary;
  const rows = data.entries
    .slice()
    .reverse()
    .filter((e) => (kindFilter === "ALL" ? true : e.kind === kindFilter));

  const actionCounts = data.entries.reduce<Record<string, number>>((acc, e) => {
    const label = e.action_label || e.kind;
    acc[label] = (acc[label] || 0) + 1;
    return acc;
  }, {});
  const breakdown = Object.entries(actionCounts).map(([name, count]) => ({
    name,
    count,
    color: ACTION_COLORS[name] ?? "#64748B",
  }));

  return (
    <div className="p-4 space-y-4 max-w-[1680px] mx-auto">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi n={1} title="Maker Fees Saved" value={usd(s.maker_fees_saved_usd)} sub={`avg ${fmt(s.maker_fees_saved_bps_avg, 2)} bps / fill vs taker`} color="#059669" />
        <Kpi n={2} title="Slippage & Impact Saved" value={usd(s.spread_impact_saved_usd)} sub={`avg ${fmt(s.spread_impact_saved_bps_avg, 2)} bps vs L2 book-walk`} color="#0284C7" />
        <Kpi n={3} title="Net Veto Impact" value={usd(s.net_veto_impact_usd)} sub={`avoided ${usd(s.avoided_losses_usd)} − missed ${usd(s.missed_winners_usd)}`} color="#D97706" />
        <Kpi n={4} title="Glitches Blocked" value={usd(s.blocked_notional_usd, 0)} sub={`${s.blocked_count} duplicate/desync orders stopped`} color="#DC2626" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-4">
        <div className="card p-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h3 className="text-[13px] font-semibold text-slate-900">Cumulative Execution Alpha (USD Saved vs Blind Taker Bot)</h3>
            <span className={`num font-semibold text-[13px] ${s.total_saved_usd >= 0 ? "text-mint" : "text-rose"}`}>
              {usd(s.total_saved_usd)} total · {s.executed} fills
            </span>
          </div>
          <div className="h-[220px] mt-2">
            <ResponsiveContainer>
              <AreaChart data={s.cum_alpha ?? []} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="ga" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#059669" stopOpacity={0.22} />
                    <stop offset="100%" stopColor="#059669" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="n" stroke="#CBD5E1" tick={{ fill: "#64748B", fontSize: 10 }} />
                <YAxis stroke="#CBD5E1" tick={{ fill: "#64748B", fontSize: 10 }} />
                <Tooltip contentStyle={{ background: "#FFFFFF", border: "1px solid #CBD5E1", fontSize: 11, borderRadius: 8 }} />
                <Area type="monotone" dataKey="usd" name="USD saved" stroke="#059669" strokeWidth={2} fill="url(#ga)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card p-4">
          <h3 className="text-[13px] font-semibold text-slate-900">Routing Breakdown</h3>
          <div className="h-[220px] mt-2">
            {breakdown.length === 0 ? (
              <div className="h-full grid place-items-center text-[12px] text-slate-400">No orders routed yet</div>
            ) : (
              <ResponsiveContainer>
                <BarChart data={breakdown} layout="vertical" margin={{ top: 5, right: 16, left: 10, bottom: 0 }}>
                  <CartesianGrid stroke="#E2E8F0" horizontal={false} />
                  <XAxis type="number" stroke="#CBD5E1" tick={{ fill: "#64748B", fontSize: 10 }} />
                  <YAxis type="category" dataKey="name" width={130} stroke="#CBD5E1" tick={{ fill: "#334155", fontSize: 11 }} />
                  <Tooltip contentStyle={{ background: "#FFFFFF", border: "1px solid #CBD5E1", fontSize: 11, borderRadius: 8 }} />
                  <Bar dataKey="count" name="Orders" radius={[0, 4, 4, 0]}>
                    {breakdown.map((b) => (
                      <Cell key={b.name} fill={b.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-3">
            <h3 className="text-[13px] font-semibold text-slate-900">Trade-by-Trade Audit</h3>
            <div className="flex bg-slate-100 p-0.5 rounded-lg border border-hair text-[11px]">
              {(["ALL", "EXECUTION", "BLOCKED", "VETO_AUDIT"] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setKindFilter(k)}
                  className={`px-2.5 py-1 rounded-md font-medium transition ${
                    kindFilter === k ? "bg-white text-slate-900 shadow-sm font-semibold" : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {k === "ALL" ? "All" : k === "EXECUTION" ? "Fills" : k === "BLOCKED" ? "Blocked" : "Veto Audits"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={exportCsv}
              disabled={data.entries.length === 0}
              className="px-3 py-1.5 rounded-lg border border-hair bg-white hover:bg-slate-50 text-[11.5px] font-medium text-slate-700 flex items-center gap-1.5 disabled:opacity-40"
            >
              <Download size={12} /> Export CSV
            </button>
            <button
              onClick={resetLedger}
              disabled={resetting}
              className="px-3 py-1.5 rounded-lg border border-red-200 bg-rose-tint hover:bg-red-100 text-[11.5px] font-medium text-rose flex items-center gap-1.5 disabled:opacity-40"
            >
              <RotateCcw size={12} /> {resetting ? "Resetting…" : "Reset Session"}
            </button>
          </div>
        </div>

        <div className="overflow-auto max-h-[420px]">
          <table className="w-full text-[12px]">
            <thead className="text-slate-500 text-left sticky top-0 bg-slate-50">
              <tr>
                {["#", "Type", "Order", "Action", "Fee bps", "Slip bps", "Baseline", "Actual", "Saved bps", "Saved USD", "Notes"].map((h) => (
                  <th key={h} className="py-2 px-2 font-semibold border-b border-hair">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="num">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-6 text-center text-slate-400 font-sans">
                    No ledger entries yet.
                  </td>
                </tr>
              )}
              {rows.map((e, i) => {
                const bad = e.timed_out && (e.net_saved_bps ?? 0) < 0;
                return (
                  <tr key={i} className={`border-t border-hair hover:bg-slate-50 ${bad ? "bg-rose-tint/60" : ""}`}>
                    <td className="py-2 px-2 text-slate-500">{e.receipt_id}</td>
                    <td className="px-2 font-sans text-slate-700">{e.kind === "EXECUTION" ? "Fill" : e.kind === "BLOCKED" ? "Blocked" : "Veto Audit"}</td>
                    <td className="px-2 text-slate-900">
                      {e.side?.toUpperCase()} {e.qty} {e.symbol}
                      {e.is_exit ? " (exit)" : ""}
                    </td>
                    <td className="px-2 font-sans text-slate-700">{e.action_label}</td>
                    <td className="px-2">{fmt(e.fee_bps)}</td>
                    <td className="px-2">{fmt(e.slippage_bps)}</td>
                    <td className="px-2">{fmt(e.baseline_cost_bps)}</td>
                    <td className="px-2">{fmt(e.actual_cost_bps)}</td>
                    <td
                      className={`px-2 font-semibold ${
                        (e.net_saved_bps ?? e.hypothetical_pnl_bps ?? 0) < 0 && e.kind === "EXECUTION" ? "text-rose" : "text-mint"
                      }`}
                    >
                      {e.kind === "VETO_AUDIT" ? fmt(-(e.hypothetical_pnl_bps ?? 0)) : fmt(e.net_saved_bps)}
                    </td>
                    <td className="px-2">
                      {e.kind === "EXECUTION"
                        ? usd(e.net_saved_usd, 3)
                        : e.kind === "VETO_AUDIT"
                          ? usd(-(e.hypothetical_pnl_usd ?? 0), 3)
                          : usd(e.notional_usd, 0)}
                    </td>
                    <td className="px-2 font-sans text-slate-500 text-[11px]">
                      {bad ? <span className="text-rose">Chase timeout → fallback</span> : e.timed_out ? "Timeout fallback" : ""}
                      {e.overridden ? <span className="text-amber font-medium">Overridden by trader</span> : ""}
                      {e.kind === "VETO_AUDIT" ? (
                        e.verdict === "AVOIDED_LOSS" ? (
                          <span className="text-mint font-medium">Avoided loss</span>
                        ) : (
                          <span className="text-rose">Missed winner</span>
                        )
                      ) : (
                        ""
                      )}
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

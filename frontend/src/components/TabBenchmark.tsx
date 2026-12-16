import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CheckCircle2, Play, XCircle } from "lucide-react";
import { api } from "../api";
import type { BenchmarkResult } from "../types";
import { ACTION_LABEL, fmt, usd } from "../types";

const COLORS: Record<string, string> = { B0: "#F43F5E", B1: "#A78BFA", B2: "#FBBF24", B3: "#64748B", TAPESIGHT: "#10B981" };
const SUITES = [
  { key: "MEAN_REVERSION", label: "15m Mean-Reversion Suite" },
  { key: "MOMENTUM_BREAKOUT", label: "5m Momentum Breakout Suite" },
];
const REGIME_LABEL: Record<string, string> = { CALM_LIQUID: "Calm", THIN_BOOK: "Thin Book", SUNDAY_FLASH_CRASH: "Flash Crash", MOMENTUM_BREAKOUT_SURGE: "Breakout" };

export default function TabBenchmark() {
  const [suite, setSuite] = useState("MEAN_REVERSION");
  const [res, setRes] = useState<Record<string, BenchmarkResult>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<BenchmarkResult>("/api/benchmark/run", "POST", { suite });
      setRes((p) => ({ ...p, [suite]: r }));
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };
  const r = res[suite];
  const systems = r ? Object.keys(r.systems) : [];
  const curve = r ? r.systems.B0.equity_curve.map((_, i) => Object.fromEntries([["n", i + 1], ...systems.map((s) => [s, r.systems[s].equity_curve[i]])])) : [];
  const fees = r ? systems.map((s) => ({ name: s === "TAPESIGHT" ? "TapeSight" : s, fee: r.systems[s].avg_fee_bps_round_trip, slip: r.systems[s].avg_slippage_bps })) : [];
  const ts = r?.systems.TAPESIGHT;
  return (
    <div className="p-4 space-y-4">
      <div className="card p-4 flex items-center gap-3">
        <div className="pill flex p-0.5">
          {SUITES.map((s) => (
            <button key={s.key} onClick={() => setSuite(s.key)} className={`px-3 py-1.5 rounded-full text-[12px] ${suite === s.key ? "bg-delta text-white" : "text-slate-400"}`}>{s.label}</button>
          ))}
        </div>
        <button onClick={run} disabled={busy} className="ml-2 flex items-center gap-1.5 px-4 py-2 rounded-md bg-delta text-white text-[13px] font-semibold disabled:opacity-60">
          <Play size={14} /> {busy ? "Running 120-trade walk-forward on L2 ticks…" : "Run 5-Way Walk-Forward Benchmark"}
        </button>
        {r && (
          <div className="ml-auto flex gap-2 text-[11px]">
            <span className="pill px-2.5 py-1 text-cyan num">ACI coverage {fmt(r.aci_empirical_coverage_pct, 1)}% (target {r.aci_target_pct}%)</span>
            <span className={`pill px-2.5 py-1 num ${ts?.exit_completion_pct === 100 ? "text-mint" : "text-rose"}`}>{fmt(ts?.exit_completion_pct, 1)}% Exit Completion</span>
            <span className="pill px-2.5 py-1 text-slate-300 num">p99 {fmt(r.decision_latency_p99_ms, 3)} ms</span>
          </div>
        )}
      </div>
      {err && <div className="text-rose text-[12px]">{err}</div>}
      {!r && !busy && <div className="card p-8 text-slate-400 text-[13px]">Same 120 signals, same L2 ticks, five execution systems. Each run regenerates the deterministic Calm / Thin-Book / Flash-Crash / Breakout tape and executes every system through the conservative queue-depletion paper simulator (~10 s).</div>}
      {r && (
        <>
          <div className={`rounded-lg border px-4 py-3 flex items-center gap-2 font-semibold tracking-wide ${r.profitability_first_verdict === "PASS" ? "bg-mint-tint border-mint/50 text-mint" : "bg-rose-tint border-rose/50 text-rose"}`}>
            {r.profitability_first_verdict === "PASS" ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
            PROFITABILITY-FIRST GATE: {r.profitability_first_verdict === "PASS" ? "PASSED" : "FAILED"}
            <span className="font-normal text-[12px] text-slate-300 ml-2">
              TapeSight {fmt(ts?.net_pnl_bps, 1)} bps / Sharpe {fmt(ts?.sharpe_ratio, 2)} vs Standard Bot {fmt(r.systems.B0.net_pnl_bps, 1)} bps / Sharpe {fmt(r.systems.B0.sharpe_ratio, 2)} · beats Binary Veto (B3): {r.beats_b3 ? "yes" : "no"}
            </span>
          </div>
          <div className="grid grid-cols-[2fr_1fr] gap-3">
            <div className="card p-4">
              <div className="label mb-2">Equity Curves · cumulative net PnL (bps, 40-lot trades)</div>
              <div className="h-[280px]">
                <ResponsiveContainer>
                  <LineChart data={curve} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="#1B2741" vertical={false} />
                    <XAxis dataKey="n" stroke="#273552" tick={{ fill: "#4B5B7A", fontSize: 10 }} />
                    <YAxis stroke="#273552" tick={{ fill: "#4B5B7A", fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: "#121A2D", border: "1px solid #273552", fontSize: 11 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    {systems.map((s) => (
                      <Line key={s} dataKey={s} name={r.systems[s].label} stroke={COLORS[s]} dot={false} strokeWidth={s === "TAPESIGHT" ? 2.4 : 1.3} isAnimationActive={false} />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="card p-4">
              <div className="label mb-2">Fee Drag vs {fmt(r.fees.taker_round_trip_bps, 2)} bps taker round-trip</div>
              <div className="h-[280px]">
                <ResponsiveContainer>
                  <BarChart data={fees} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                    <CartesianGrid stroke="#1B2741" vertical={false} />
                    <XAxis dataKey="name" stroke="#273552" tick={{ fill: "#94A3B8", fontSize: 10 }} />
                    <YAxis stroke="#273552" tick={{ fill: "#4B5B7A", fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: "#121A2D", border: "1px solid #273552", fontSize: 11 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="fee" name="avg fee bps (round trip)" fill="#F97316" />
                    <Bar dataKey="slip" name="avg slippage bps" fill="#38BDF8" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
          <div className="card p-4 overflow-auto">
            <div className="label mb-2">Metrics · {r.n_trades} chronological trades · {r.qty_lots} lots ≈ {usd(r.notional_usd_per_trade, 0)} notional</div>
            <table className="w-full text-[12px]">
              <thead className="text-slate-400 text-left">
                <tr>{["System", "Net PnL bps", "Net PnL USD", "Sharpe", "Max DD bps", "Fees bps", "Avg Slip bps", "Executed", "Paused", "Avoided Losers", "Missed Winners", "Exit Completion", "Actions"].map((h) => <th key={h} className="py-1.5 pr-3 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="num">
                {systems.map((s) => {
                  const m = r.systems[s];
                  return (
                    <tr key={s} className={`border-t border-hair ${s === "TAPESIGHT" ? "bg-mint-tint" : ""}`}>
                      <td className="py-1.5 pr-3 font-sans" style={{ color: COLORS[s] }}>{m.label}</td>
                      <td className={`pr-3 ${m.net_pnl_bps < 0 ? "text-rose" : "text-mint"}`}>{fmt(m.net_pnl_bps, 1)}</td>
                      <td className="pr-3">{usd(m.net_pnl_usd)}</td>
                      <td className="pr-3">{fmt(m.sharpe_ratio, 2)}</td>
                      <td className="pr-3">{fmt(m.max_drawdown_bps, 1)}</td>
                      <td className="pr-3">{fmt(m.total_fees_bps, 0)}</td>
                      <td className="pr-3">{fmt(m.avg_slippage_bps, 2)}</td>
                      <td className="pr-3">{m.trades_executed}</td>
                      <td className="pr-3">{m.entries_paused}</td>
                      <td className="pr-3">{m.avoided_losers}</td>
                      <td className="pr-3">{m.missed_winners}</td>
                      <td className="pr-3">{fmt(m.exit_completion_pct, 1)}%</td>
                      <td className="pr-3 font-sans text-slate-400 text-[11px]">{Object.entries(m.actions).map(([k, v]) => `${ACTION_LABEL[k] ?? k}: ${v}`).join(" · ")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="label mt-4 mb-2">Net PnL by Regime (bps)</div>
            <table className="w-full text-[12px]">
              <thead className="text-slate-400 text-left"><tr><th className="py-1 pr-3 font-medium">Regime</th>{systems.map((s) => <th key={s} className="pr-3 font-medium">{s === "TAPESIGHT" ? "TapeSight" : s}</th>)}</tr></thead>
              <tbody className="num">
                {Object.entries(r.by_regime).map(([reg, row]) => (
                  <tr key={reg} className="border-t border-hair"><td className="py-1 pr-3 font-sans">{REGIME_LABEL[reg] ?? reg}</td>
                    {systems.map((s) => <td key={s} className={`pr-3 ${row[s] < 0 ? "text-rose" : "text-slate-200"}`}>{fmt(row[s], 1)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

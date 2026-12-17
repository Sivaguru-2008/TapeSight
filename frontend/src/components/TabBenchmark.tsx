import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CheckCircle2, Play, XCircle } from "lucide-react";
import { api } from "../api";
import type { BenchmarkResult } from "../types";
import { ACTION_LABEL, fmt, usd } from "../types";

const COLORS: Record<string, string> = {
  B0: "#DC2626",
  B1: "#7C3AED",
  B2: "#D97706",
  B3: "#64748B",
  TAPESIGHT: "#059669",
};

const SUITES = [
  { key: "MEAN_REVERSION", label: "15m Mean-Reversion Suite" },
  { key: "MOMENTUM_BREAKOUT", label: "5m Momentum Breakout Suite" },
];

const REGIME_LABEL: Record<string, string> = {
  CALM_LIQUID: "Calm Liquid",
  THIN_BOOK: "Thin Book",
  SUNDAY_FLASH_CRASH: "Sunday Flash Crash",
  MOMENTUM_BREAKOUT_SURGE: "Breakout Surge",
};

export default function TabBenchmark() {
  const [suite, setSuite] = useState("MEAN_REVERSION");
  const [res, setRes] = useState<Record<string, BenchmarkResult>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    SUITES.forEach((s) => {
      api<BenchmarkResult & { cached?: boolean }>(`/api/benchmark/${s.key}?optional=1`)
        .then((d) => {
          if (d && d.cached !== false && d.systems) setRes((p) => ({ ...p, [s.key]: d }));
        })
        .catch(() => undefined);
    });
  }, []);

  const runSuite = async (s: string) => {
    setBusy(s);
    setErr(null);
    try {
      const r = await api<BenchmarkResult>("/api/benchmark/run", "POST", { suite: s });
      setRes((p) => ({ ...p, [s]: r }));
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  };

  const runBoth = async () => {
    setErr(null);
    for (const s of SUITES) {
      setBusy(s.key);
      try {
        const r = await api<BenchmarkResult>("/api/benchmark/run", "POST", { suite: s.key });
        setRes((p) => ({ ...p, [s.key]: r }));
      } catch (e) {
        setErr(String(e));
        break;
      }
    }
    setBusy(null);
  };

  const r = res[suite];
  const systems = r ? Object.keys(r.systems) : [];
  const curve = r
    ? r.systems.B0.equity_curve.map((_, i) =>
        Object.fromEntries([["n", i + 1], ...systems.map((s) => [s, r.systems[s].equity_curve[i]])])
      )
    : [];
  const fees = r
    ? systems.map((s) => ({
        name: s === "TAPESIGHT" ? "TapeSight" : s,
        fee: r.systems[s].avg_fee_bps_round_trip,
        slip: r.systems[s].avg_slippage_bps,
      }))
    : [];
  const ts = r?.systems.TAPESIGHT;
  const b0 = r?.systems.B0;

  return (
    <div className="p-4 space-y-4 max-w-[1680px] mx-auto">
      <div className="card p-4 flex flex-wrap items-center gap-3">
        <div className="flex bg-slate-100 p-0.5 rounded-lg border border-hair">
          {SUITES.map((s) => (
            <button
              key={s.key}
              onClick={() => setSuite(s.key)}
              className={`px-3 py-1.5 rounded-md text-[12px] font-medium transition ${
                suite === s.key ? "bg-white text-slate-900 shadow-sm font-semibold" : "text-slate-500 hover:text-slate-900"
              }`}
            >
              {s.label}
              {res[s.key] && <span className="ml-1.5 text-mint">●</span>}
            </button>
          ))}
        </div>

        <button
          onClick={() => runSuite(suite)}
          disabled={busy !== null}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold disabled:opacity-60"
        >
          <Play size={14} />
          {busy === suite ? "Running 120 trades…" : "Run Selected Suite"}
        </button>

        <button
          onClick={runBoth}
          disabled={busy !== null}
          className="px-3.5 py-2 rounded-lg border border-hair bg-white hover:bg-slate-50 text-slate-700 text-[12px] font-medium disabled:opacity-60"
        >
          {busy ? `Running ${busy}…` : "Run Both Suites"}
        </button>

        {r && (
          <div className="ml-auto flex flex-wrap gap-2 text-[11.5px]">
            <span className="px-2.5 py-1 rounded-lg bg-slate-50 border border-hair text-slate-700 num">
              ACI coverage {fmt(r.aci_empirical_coverage_pct, 1)}% (target {r.aci_target_pct}%)
            </span>
            <span className={`px-2.5 py-1 rounded-lg border num font-semibold ${ts?.exit_completion_pct === 100 ? "bg-mint-tint border-emerald-200 text-mint" : "bg-rose-tint border-red-200 text-rose"}`}>
              {fmt(ts?.exit_completion_pct, 1)}% Exits Completed
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-50 border border-hair text-slate-600 num">
              p99 {fmt(r.decision_latency_p99_ms, 3)} ms
            </span>
          </div>
        )}
      </div>

      {err && <div className="text-rose text-[12px]">{err}</div>}

      {!r && !busy && (
        <div className="card p-10 text-center space-y-2">
          <div className="text-slate-900 font-semibold text-[15px]">5-Way Walk-Forward Benchmark</div>
          <div className="text-slate-500 text-[13px] max-w-2xl mx-auto">
            Compares 5 execution engines on the exact same 120 signals across Calm, Thin Book, Flash Crash, and Breakout regimes (~10 seconds).
          </div>
        </div>
      )}

      {r && ts && b0 && (
        <>
          <div
            className={`rounded-lg border px-4 py-3 flex flex-wrap items-center gap-2 font-semibold ${
              r.profitability_first_verdict === "PASS"
                ? "bg-mint-tint border-emerald-200 text-mint"
                : "bg-rose-tint border-red-200 text-rose"
            }`}
          >
            {r.profitability_first_verdict === "PASS" ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
            <span>PROFITABILITY GATE: {r.profitability_first_verdict === "PASS" ? "PASSED" : "FAILED"}</span>
            <span className="font-normal text-[12.5px] text-slate-700 ml-2">
              TapeSight <strong className="num text-mint">{fmt(ts.net_pnl_bps, 1)} bps</strong> (Sharpe{" "}
              <span className="num">{fmt(ts.sharpe_ratio, 2)}</span>) vs Standard Bot{" "}
              <strong className="num text-rose">{fmt(b0.net_pnl_bps, 1)} bps</strong> (Sharpe{" "}
              <span className="num">{fmt(b0.sharpe_ratio, 2)}</span>) · Beats Binary Veto (B3):{" "}
              <strong>{r.beats_b3 ? "Yes" : "No"}</strong>
            </span>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="card p-3.5">
              <div className="label">Net Profit Uplift vs B0</div>
              <div className="num text-2xl font-bold text-mint mt-1">+{fmt(ts.net_pnl_bps - b0.net_pnl_bps, 0)} bps</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{usd(ts.net_pnl_usd - b0.net_pnl_usd)} per {r.qty_lots}-lot run</div>
            </div>
            <div className="card p-3.5">
              <div className="label">Sharpe Ratio</div>
              <div className="num text-2xl font-bold text-delta mt-1">
                {fmt(ts.sharpe_ratio, 2)} <span className="text-sm font-normal text-slate-400">vs {fmt(b0.sharpe_ratio, 2)}</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Risk-adjusted return</div>
            </div>
            <div className="card p-3.5">
              <div className="label">Max Drawdown Reduction</div>
              <div className="num text-2xl font-bold text-slate-900 mt-1">
                {fmt(ts.max_drawdown_bps, 0)} <span className="text-sm font-normal text-slate-400">vs {fmt(b0.max_drawdown_bps, 0)} bps</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                -{fmt(Math.max(0, (1 - ts.max_drawdown_bps / Math.max(b0.max_drawdown_bps, 1)) * 100), 1)}% lower drawdown
              </div>
            </div>
            <div className="card p-3.5">
              <div className="label">Round-Trip Fee Drag</div>
              <div className="num text-2xl font-bold text-slate-900 mt-1">
                {fmt(ts.avg_fee_bps_round_trip, 2)} <span className="text-sm font-normal text-slate-400">vs {fmt(b0.avg_fee_bps_round_trip, 2)} bps</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{ts.maker_entry_fills} maker fills · {ts.entries_paused} paused</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-4">
            <div className="card p-4">
              <h3 className="text-[13px] font-semibold text-slate-900 mb-2">Cumulative Net PnL (bps, {r.qty_lots}-lot trades)</h3>
              <div className="h-[290px]">
                <ResponsiveContainer>
                  <LineChart data={curve} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="n" stroke="#CBD5E1" tick={{ fill: "#64748B", fontSize: 10 }} />
                    <YAxis stroke="#CBD5E1" tick={{ fill: "#64748B", fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: "#FFFFFF", border: "1px solid #CBD5E1", fontSize: 11, borderRadius: 8 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    {systems.map((s) => (
                      <Line key={s} dataKey={s} name={r.systems[s].label} stroke={COLORS[s]} dot={false} strokeWidth={s === "TAPESIGHT" ? 2.6 : 1.4} isAnimationActive={false} />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="card p-4">
              <h3 className="text-[13px] font-semibold text-slate-900 mb-2">Fee & Slippage vs {fmt(r.fees.taker_round_trip_bps, 2)} bps Taker</h3>
              <div className="h-[290px]">
                <ResponsiveContainer>
                  <BarChart data={fees} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                    <CartesianGrid stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" stroke="#CBD5E1" tick={{ fill: "#475569", fontSize: 10 }} />
                    <YAxis stroke="#CBD5E1" tick={{ fill: "#64748B", fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: "#FFFFFF", border: "1px solid #CBD5E1", fontSize: 11, borderRadius: 8 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="fee" name="avg fee bps (RT)" fill="#EA580C" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="slip" name="avg slippage bps" fill="#0284C7" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="card p-4 overflow-auto space-y-5">
            <div>
              <h3 className="text-[13px] font-semibold text-slate-900 mb-2">
                Full System Comparison ({r.n_trades} trades · {usd(r.notional_usd_per_trade, 0)} notional)
              </h3>
              <table className="w-full text-[12px]">
                <thead className="text-slate-500 text-left bg-slate-50">
                  <tr>
                    {["System", "Net PnL bps", "Net PnL USD", "Sharpe", "Max DD bps", "Fees bps", "Avg Slip", "Executed", "Paused", "Avoided Losers", "Missed Winners", "Exit %", "Actions"].map((h) => (
                      <th key={h} className="py-2 px-2 font-semibold border-b border-hair">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="num">
                  {systems.map((s) => {
                    const m = r.systems[s];
                    return (
                      <tr key={s} className={`border-t border-hair ${s === "TAPESIGHT" ? "bg-mint-tint/70 font-medium" : ""}`}>
                        <td className="py-2 px-2 font-sans font-semibold" style={{ color: COLORS[s] }}>
                          {m.label}
                        </td>
                        <td className={`px-2 font-semibold ${m.net_pnl_bps < 0 ? "text-rose" : "text-mint"}`}>{fmt(m.net_pnl_bps, 1)}</td>
                        <td className="px-2">{usd(m.net_pnl_usd)}</td>
                        <td className="px-2">{fmt(m.sharpe_ratio, 2)}</td>
                        <td className="px-2">{fmt(m.max_drawdown_bps, 1)}</td>
                        <td className="px-2">{fmt(m.total_fees_bps, 0)}</td>
                        <td className="px-2">{fmt(m.avg_slippage_bps, 2)}</td>
                        <td className="px-2">{m.trades_executed}</td>
                        <td className="px-2">{m.entries_paused}</td>
                        <td className="px-2 text-mint">{m.avoided_losers}</td>
                        <td className="px-2 text-slate-600">{m.missed_winners}</td>
                        <td className="px-2">{fmt(m.exit_completion_pct, 1)}%</td>
                        <td className="px-2 font-sans text-slate-500 text-[11px]">
                          {Object.entries(m.actions)
                            .map(([k, v]) => `${ACTION_LABEL[k] ?? k}: ${v}`)
                            .join(" · ")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div>
              <h3 className="text-[13px] font-semibold text-slate-900 mb-2">Net PnL by Market Regime (bps)</h3>
              <table className="w-full text-[12px]">
                <thead className="text-slate-500 text-left bg-slate-50">
                  <tr>
                    <th className="py-2 px-2 font-semibold border-b border-hair">Regime</th>
                    {systems.map((s) => (
                      <th key={s} className="px-2 font-semibold border-b border-hair">
                        {s === "TAPESIGHT" ? "TapeSight" : s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="num">
                  {Object.entries(r.by_regime).map(([reg, row]) => (
                    <tr key={reg} className="border-t border-hair">
                      <td className="py-2 px-2 font-sans font-medium text-slate-800">{REGIME_LABEL[reg] ?? reg}</td>
                      {systems.map((s) => {
                        const v = row[s];
                        const cls = v > 150 ? "bg-emerald-50 text-mint font-semibold" : v < -250 ? "bg-red-50 text-rose font-semibold" : v < 0 ? "text-rose" : "text-slate-800";
                        return (
                          <td key={s} className={`py-2 px-2 ${cls}`}>
                            {v > 0 ? "+" : ""}
                            {fmt(v, 1)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

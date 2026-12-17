import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Layers, Play, ShieldCheck, TrendingUp, Users } from "lucide-react";
import { api } from "../api";
import type { BenchmarkResult, TickPayload } from "../types";
import { compactUsd, fmt, usd } from "../types";

export default function TabDeltaImpact({ tick }: { tick: TickPayload | null }) {
  const [mr, setMr] = useState<BenchmarkResult | null>(null);
  const [mo, setMo] = useState<BenchmarkResult | null>(null);
  const [busy, setBusy] = useState(false);

  const [activeBots, setActiveBots] = useState(500);
  const [tradesPerDay, setTradesPerDay] = useState(20);
  const [notionalPerTrade, setNotionalPerTrade] = useState(3500);
  const [churnReductionPct, setChurnReductionPct] = useState(40);

  useEffect(() => {
    api<BenchmarkResult & { cached?: boolean }>("/api/benchmark/MEAN_REVERSION?optional=1")
      .then((d) => { if (d && d.cached !== false && d.systems) setMr(d); })
      .catch(() => undefined);
    api<BenchmarkResult & { cached?: boolean }>("/api/benchmark/MOMENTUM_BREAKOUT?optional=1")
      .then((d) => { if (d && d.cached !== false && d.systems) setMo(d); })
      .catch(() => undefined);
  }, []);

  const runLiveProof = async () => {
    setBusy(true);
    try {
      const [r1, r2] = await Promise.all([
        api<BenchmarkResult>("/api/benchmark/run", "POST", { suite: "MEAN_REVERSION" }),
        api<BenchmarkResult>("/api/benchmark/run", "POST", { suite: "MOMENTUM_BREAKOUT" }),
      ]);
      setMr(r1);
      setMo(r2);
    } finally {
      setBusy(false);
    }
  };

  const mrTs = mr?.systems.TAPESIGHT;
  const mrB0 = mr?.systems.B0;
  const moTs = mo?.systems.TAPESIGHT;
  const moB3 = mo?.systems.B3;

  const makerSharePct = mrTs ? ((mrTs.actions.MAKER ?? 0) / Math.max(mrTs.trades_executed, 1)) * 100 : 58;
  const takerSharePct = 100 - makerSharePct;

  const takerBps = mr?.fees.taker_bps ?? 5.9;
  const makerBps = mr?.fees.maker_bps ?? 2.36;
  const blendedBps = (makerSharePct / 100) * makerBps + (takerSharePct / 100) * takerBps;

  const monthlyVolume = activeBots * tradesPerDay * notionalPerTrade * 30;
  const retainedMonthlyVolume = monthlyVolume * (churnReductionPct / 100);
  const retainedAnnualFeeRevenue = retainedMonthlyVolume * 12 * (blendedBps * 2 * 1e-4);
  const passiveMakerVolumeMonthly = monthlyVolume * (makerSharePct / 100);

  const comparisonData = [
    { suite: "Mean-Reversion (120t)", B0: mrB0?.net_pnl_bps ?? null, B3: mr?.systems.B3.net_pnl_bps ?? null, TapeSight: mrTs?.net_pnl_bps ?? null },
    { suite: "Breakout (120t)", B0: mo?.systems.B0.net_pnl_bps ?? null, B3: moB3?.net_pnl_bps ?? null, TapeSight: moTs?.net_pnl_bps ?? null },
  ];

  return (
    <div className="p-4 space-y-4 max-w-[1680px] mx-auto">
      <div className="card p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="label text-delta">Business Case · Value for Delta Exchange</div>
          <h2 className="text-lg font-bold text-slate-900 mt-1">
            More Surviving Algo Traders, Deeper Maker Books & Retained Fee Volume
          </h2>
          <p className="text-[12.5px] text-slate-600 mt-1 max-w-3xl">
            Automated TradingView and Python bots often lose money to taker slippage and flash-crash sweeps, causing traders to stop running bots. TapeSight keeps bots solvent using Delta’s existing APIs with zero matching-engine changes.
          </p>
        </div>
        <button
          onClick={runLiveProof}
          disabled={busy}
          className="px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[12.5px] flex items-center gap-2 disabled:opacity-50"
        >
          <Play size={14} />
          {busy ? "Running Both 120-Trade Suites…" : mr && mo ? "Re-run Live Benchmark" : "Run Both Benchmarks"}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="card p-4">
          <div className="flex items-center gap-2 text-mint text-[12px] font-semibold">
            <Users size={15} /> 1. Higher Trader Retention
          </div>
          <div className="num text-xl font-bold text-slate-900 mt-2">
            {mrTs && mrB0 ? `${fmt(mrTs.net_pnl_bps, 0)} vs ${fmt(mrB0.net_pnl_bps, 0)} bps` : "Run Benchmark"}
          </div>
          <p className="text-[11.5px] text-slate-600 mt-1.5">
            Blind taker bots bleed in crashes and quit. TapeSight turns Mean-Reversion positive with {mrTs ? `${fmt(mrTs.exit_completion_pct, 0)}%` : "100%"} exit completion.
          </p>
        </div>

        <div className="card p-4">
          <div className="flex items-center gap-2 text-cyan text-[12px] font-semibold">
            <Layers size={15} /> 2. Passive Maker Liquidity
          </div>
          <div className="num text-xl font-bold text-slate-900 mt-2">
            {mrTs ? `${fmt(makerSharePct, 1)}% Maker Routed` : "Post-Only Touch"}
          </div>
          <p className="text-[11.5px] text-slate-600 mt-1.5">
            Routine entries post passive <span className="num">post_only</span> orders at Delta’s touch instead of sweeping the book, tightening spreads.
          </p>
        </div>

        <div className="card p-4">
          <div className="flex items-center gap-2 text-amber text-[12px] font-semibold">
            <TrendingUp size={15} /> 3. Preserved Breakout Volume
          </div>
          <div className="num text-xl font-bold text-slate-900 mt-2">
            {moTs && moB3 ? `${fmt(moTs.net_pnl_bps, 0)} vs ${fmt(moB3.net_pnl_bps, 0)} bps` : "Run Benchmark"}
          </div>
          <p className="text-[11.5px] text-slate-600 mt-1.5">
            Unlike Binary Veto bots (B3) that freeze during volatile rallies, TapeSight takes breakouts cleanly—keeping volume flowing.
          </p>
        </div>

        <div className="card p-4">
          <div className="flex items-center gap-2 text-slate-800 text-[12px] font-semibold">
            <ShieldCheck size={15} className="text-mint" /> 4. Zero Exchange Infra
          </div>
          <div className="num text-xl font-bold text-mint mt-2">
            {tick ? `${fmt(tick.p99_latency_ms, 2)} ms p99` : "< 1 ms p99"}
          </div>
          <p className="text-[11.5px] text-slate-600 mt-1.5">
            Uses Delta’s public WebSocket + signed <span className="num">POST /v2/orders</span> + <span className="num">/v2/heartbeat</span> Deadman’s Switch.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_1fr] gap-4">
        <div className="card p-4 space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h3 className="text-[13px] font-semibold text-slate-900">Delta Exchange Scale Simulator</h3>
              <p className="text-[11px] text-slate-500">
                Using {fmt(makerSharePct, 0)}% maker / {fmt(takerSharePct, 0)}% taker mix at {makerBps} / {takerBps} bps fees
              </p>
            </div>
            <span className="pill px-2.5 py-1 text-[11px] num text-slate-700">Session Saved: {usd(tick?.ledger.total_saved_usd ?? 0)}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11.5px]">
            <label className="block bg-slate-50 border border-hair rounded-lg p-3">
              <div className="flex justify-between text-slate-600 mb-1">
                <span>Active AlgoHub Bots</span>
                <span className="num font-semibold text-slate-900">{activeBots.toLocaleString()}</span>
              </div>
              <input type="range" min={50} max={5000} step={50} value={activeBots} onChange={(e) => setActiveBots(Number(e.target.value))} className="w-full" />
            </label>
            <label className="block bg-slate-50 border border-hair rounded-lg p-3">
              <div className="flex justify-between text-slate-600 mb-1">
                <span>Trades / Bot / Day</span>
                <span className="num font-semibold text-slate-900">{tradesPerDay}</span>
              </div>
              <input type="range" min={2} max={100} step={2} value={tradesPerDay} onChange={(e) => setTradesPerDay(Number(e.target.value))} className="w-full" />
            </label>
            <label className="block bg-slate-50 border border-hair rounded-lg p-3">
              <div className="flex justify-between text-slate-600 mb-1">
                <span>Avg Notional / Trade</span>
                <span className="num font-semibold text-slate-900">{usd(notionalPerTrade, 0)}</span>
              </div>
              <input type="range" min={500} max={25000} step={500} value={notionalPerTrade} onChange={(e) => setNotionalPerTrade(Number(e.target.value))} className="w-full" />
            </label>
            <label className="block bg-slate-50 border border-hair rounded-lg p-3">
              <div className="flex justify-between text-slate-600 mb-1">
                <span>Bot Churn Prevented</span>
                <span className="num font-semibold text-mint">{churnReductionPct}%</span>
              </div>
              <input type="range" min={10} max={80} step={5} value={churnReductionPct} onChange={(e) => setChurnReductionPct(Number(e.target.value))} className="w-full" />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-lg bg-mint-tint border border-emerald-200 p-3">
              <div className="label text-mint">Retained Monthly Vol</div>
              <div className="num text-xl font-bold text-slate-900 mt-1">{compactUsd(retainedMonthlyVolume)}</div>
            </div>
            <div className="rounded-lg bg-cyan-tint border border-sky-200 p-3">
              <div className="label text-cyan">Passive Maker / Mo</div>
              <div className="num text-xl font-bold text-slate-900 mt-1">{compactUsd(passiveMakerVolumeMonthly)}</div>
            </div>
            <div className="rounded-lg bg-amber-tint border border-amber-200 p-3">
              <div className="label text-amber">Annual Fee Retained</div>
              <div className="num text-xl font-bold text-slate-900 mt-1">{compactUsd(retainedAnnualFeeRevenue)}</div>
            </div>
          </div>
        </div>

        <div className="card p-4 flex flex-col">
          <h3 className="text-[13px] font-semibold text-slate-900 mb-1">Walk-Forward Net PnL Proof (bps)</h3>
          <p className="text-[11px] text-slate-500 mb-2">
            {mr && mo ? "Live benchmark results from both 120-trade suites" : "Click Run Both Benchmarks to populate"}
          </p>
          <div className="flex-1 min-h-[240px]">
            {mr || mo ? (
              <ResponsiveContainer>
                <BarChart data={comparisonData} margin={{ top: 10, right: 10, left: -5, bottom: 0 }}>
                  <CartesianGrid stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="suite" stroke="#CBD5E1" tick={{ fill: "#334155", fontSize: 11 }} />
                  <YAxis stroke="#CBD5E1" tick={{ fill: "#64748B", fontSize: 10 }} />
                  <Tooltip contentStyle={{ background: "#FFFFFF", border: "1px solid #CBD5E1", fontSize: 11, borderRadius: 8 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="B0" name="B0 · Blind Market Bot" fill="#DC2626" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="B3" name="B3 · Binary Veto" fill="#64748B" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="TapeSight" name="TapeSight" fill="#059669" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full rounded-lg border border-dashed border-slate-300 grid place-items-center text-[12px] text-slate-400 p-6 text-center">
                Click "Run Both Benchmarks" above to generate live results.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

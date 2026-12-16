import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { LiveStream } from "../hooks/useLiveStream";
import type { TickPayload } from "../types";
import { fmt } from "../types";
import DecisionReceiptCard from "./DecisionReceiptCard";
import JudgeDemoControls from "./JudgeDemoControls";

function OrderBook({ tick }: { tick: TickPayload }) {
  const m = tick.market;
  const asks = m.book.asks.slice(0, 10).reverse();
  const bids = m.book.bids.slice(0, 10);
  const maxQ = Math.max(1, ...asks.map((a) => a[1]), ...bids.map((b) => b[1]));
  const isOpt = m.contract_type !== "perpetual_futures";
  const pd = isOpt ? 1 : 1;
  const row = (p: number, q: number, side: "a" | "b") => (
    <div key={`${side}${p}`} className="relative grid grid-cols-2 text-[11px] num px-2 py-[1px]">
      <div className="absolute inset-y-0 right-0" style={{ width: `${(q / maxQ) * 100}%`, background: side === "a" ? "#33131F" : "#0D2C2A" }} />
      <span className={`relative ${side === "a" ? "text-rose" : "text-mint"}`}>{p.toFixed(pd)}</span>
      <span className="relative text-right text-slate-300">{q.toLocaleString()}</span>
    </div>
  );
  return (
    <div className="card p-3">
      <div className="flex justify-between items-center">
        <span className="label">Level-2 Order Book · {m.symbol}</span>
        <span className="text-[10px] text-slate-400 num">tick {m.tick}</span>
      </div>
      <div className="mt-2 grid grid-cols-2 text-[10px] text-slate-500 px-2"><span>Price</span><span className="text-right">Size (lots)</span></div>
      <div>{asks.map((a) => row(a[0], a[1], "a"))}</div>
      <div className="my-1 rounded-md border border-delta/40 bg-delta/10 px-2 py-1 text-[11px] flex justify-between num">
        <span className="text-delta font-semibold">Maker Zone · Spread {fmt(m.spread_bps, 2)} bps</span>
        <span className="text-slate-200">mid {fmt(m.mid, 2)}</span>
      </div>
      <div>{bids.map((b) => row(b[0], b[1], "b"))}</div>
    </div>
  );
}

function Gauge({ k, v, unit, warn, hint }: { k: string; v: string; unit?: string; warn?: boolean; hint?: string }) {
  return (
    <div className="rounded-md bg-pill border border-hair px-2.5 py-2" title={hint}>
      <div className="label">{k}</div>
      <div className={`num text-[15px] mt-0.5 ${warn ? "text-rose" : "text-slate-100"}`}>{v}<span className="text-[10px] text-slate-400 ml-1">{unit}</span></div>
    </div>
  );
}

function Gauges({ tick }: { tick: TickPayload }) {
  const m = tick.market;
  const isOpt = m.contract_type !== "perpetual_futures";
  return (
    <div className="card p-3">
      <span className="label">Microstructure {isOpt ? "· Options Pipeline (no VPIN)" : "· Perpetual"}</span>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <Gauge k="Spread" v={fmt(m.spread_bps, 2)} unit="bps" warn={m.spread_bps > 15} />
        <Gauge k={isOpt ? "Underlying OFI" : "OFI"} v={fmt(m.ofi, 2)} warn={Math.abs(m.ofi) > 0.6} hint="Order-flow imbalance, -1..+1" />
        {isOpt ? <Gauge k="IV Jump" v={fmt(m.iv_jump, 1)} unit="vol pts" warn={m.iv_jump > 5} /> : <Gauge k="VPIN" v={fmt(m.vpin ?? 0, 2)} warn={(m.vpin ?? 0) > 0.6} />}
        <Gauge k="Depth Ratio" v={fmt(m.depth_ratio, 2)} unit="× avg" warn={m.depth_ratio < 0.4} />
        {isOpt ? <Gauge k="IV" v={fmt(m.iv, 1)} unit="%" /> : <Gauge k="Mark–Last Basis" v={fmt(m.basis_bps, 1)} unit="bps" warn={m.basis_bps > 10} />}
        <Gauge k="Micro-Vol" v={fmt(m.vol_bps_per_sec, 2)} unit="bps/s" />
      </div>
      {isOpt && m.greeks && (
        <div className="mt-2 text-[11px] num text-slate-300 flex gap-3">
          <span>Δ {fmt(m.greeks.delta, 3)}</span><span>Γ {fmt((m.greeks.gamma ?? 0) * 1e4, 3)}e-4</span><span>Vega {fmt(m.greeks.vega, 2)}</span><span>Θ {fmt(m.greeks.theta, 1)}</span>
        </div>
      )}
      <div className="mt-2 text-[11px] text-slate-400 num">
        ACI α<sub>t</sub> {fmt(tick.aci.alpha_t, 3)} · coverage {tick.aci.coverage === null ? "—" : fmt(tick.aci.coverage * 100, 1) + "%"} · warm-up {fmt(tick.aci.warmup_progress * 100, 0)}%
      </div>
    </div>
  );
}

const axis = { stroke: "#4B5B7A", fontSize: 10 };

export default function TabLiveTerminal({ stream }: { stream: LiveStream }) {
  const { tick, history, receipts, upsertReceipt } = stream;
  if (!tick) return <div className="p-10 text-slate-400">Connecting to TapeSight backend on :8000 …</div>;
  const edge = tick.edge_bps;
  return (
    <div className="grid grid-cols-[35fr_35fr_30fr] gap-3 p-3 h-[calc(100vh-58px)]">
      <div className="space-y-3 overflow-y-auto pr-1">
        <OrderBook tick={tick} />
        <Gauges tick={tick} />
      </div>
      <div className="space-y-3 overflow-y-auto pr-1">
        <div className="card p-3">
          <div className="flex justify-between"><span className="label">β-BOCPD Regime-Break Probability</span>
            <span className={`num text-[13px] ${tick.regime.p_shift > 0.75 ? "text-rose" : "text-cyan"}`}>{fmt(tick.regime.p_shift * 100, 1)}%</span></div>
          <div className="h-[150px] mt-1">
            <ResponsiveContainer>
              <LineChart data={history} margin={{ top: 5, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="#1B2741" vertical={false} />
                <XAxis dataKey="tick" tick={axis} stroke="#273552" />
                <YAxis domain={[0, 100]} tick={axis} stroke="#273552" />
                <Tooltip contentStyle={{ background: "#121A2D", border: "1px solid #273552", fontSize: 11 }} />
                <ReferenceLine y={72} stroke="#F43F5E" strokeDasharray="4 4" />
                <Line type="monotone" dataKey="p_shift" name="p_shift %" stroke="#38BDF8" dot={false} strokeWidth={1.6} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card p-3">
          <div className="flex justify-between"><span className="label">ACI Conformal Slippage Bound (q₀ = 25 lots) vs Strategy Edge</span>
            <span className="num text-[13px] text-delta">Buy 40 now: {fmt(tick.aci.bound_buy_40, 1)} / edge {fmt(edge, 1)} bps</span></div>
          <div className="h-[150px] mt-1">
            <ResponsiveContainer>
              <LineChart data={history} margin={{ top: 5, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="#1B2741" vertical={false} />
                <XAxis dataKey="tick" tick={axis} stroke="#273552" />
                <YAxis tick={axis} stroke="#273552" />
                <Tooltip contentStyle={{ background: "#121A2D", border: "1px solid #273552", fontSize: 11 }} />
                <ReferenceLine y={edge} stroke="#10B981" strokeDasharray="4 4" label={{ value: "edge", fill: "#10B981", fontSize: 10, position: "insideTopRight" }} />
                <Line type="monotone" dataKey="aci_bound" name="bound bps" stroke="#F97316" dot={false} strokeWidth={1.6} isAnimationActive={false} />
                <Line type="monotone" dataKey="spread_bps" name="spread bps" stroke="#64748B" dot={false} strokeWidth={1} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <JudgeDemoControls tick={tick} onReceipt={upsertReceipt} />
      </div>
      <div className="flex flex-col min-h-0">
        <div className="flex justify-between items-center mb-2">
          <span className="label">Pre-Trade Decision Receipt Feed</span>
          <span className="text-[11px] text-slate-400 num">{receipts.length} receipts</span>
        </div>
        <div className="space-y-2 overflow-y-auto pr-1 flex-1">
          {receipts.length === 0 && <div className="card p-4 text-[12px] text-slate-400">No orders yet. Fire a trigger from the Judge Demo Panel or POST a TradingView alert to <span className="num">/api/webhook</span>.</div>}
          {receipts.map((r) => <DecisionReceiptCard key={r.id} r={r} onUpdate={upsertReceipt} />)}
        </div>
      </div>
    </div>
  );
}

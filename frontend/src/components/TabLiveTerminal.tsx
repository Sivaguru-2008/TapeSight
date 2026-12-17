import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { LiveStream } from "../hooks/useLiveStream";
import type { PreviewReceipt, TickPayload } from "../types";
import { fmt } from "../types";
import DecisionReceiptCard from "./DecisionReceiptCard";
import JudgeDemoControls from "./JudgeDemoControls";
import OrderTicketCard from "./OrderTicketCard";
import TraderJourneyBanner from "./TraderJourneyBanner";

function OrderBook({ tick }: { tick: TickPayload }) {
  const m = tick.market;
  const asks = m.book.asks.slice(0, 7).reverse();
  const bids = m.book.bids.slice(0, 7);
  const maxQ = Math.max(1, ...asks.map((a) => a[1]), ...bids.map((b) => b[1]));
  const bidSum = bids.reduce((acc, b) => acc + b[1], 0);
  const askSum = asks.reduce((acc, a) => acc + a[1], 0);
  const bidShare = bidSum + askSum > 0 ? (bidSum / (bidSum + askSum)) * 100 : 50;
  const pd = m.mid < 100 ? 2 : 1;

  const row = (p: number, q: number, side: "a" | "b") => (
    <div key={`${side}${p}`} className="relative grid grid-cols-2 text-[11.5px] num px-2 py-[2px] rounded-sm">
      <div
        className="absolute inset-y-0 right-0 rounded-sm"
        style={{
          width: `${(q / maxQ) * 100}%`,
          background: side === "a" ? "#FEE2E2" : "#D1FAE5",
          opacity: 0.65,
        }}
      />
      <span className={`relative font-medium ${side === "a" ? "text-rose" : "text-mint"}`}>{p.toFixed(pd)}</span>
      <span className="relative text-right text-slate-700">{q.toLocaleString()}</span>
    </div>
  );

  return (
    <div className="card p-4">
      <div className="flex justify-between items-center">
        <h3 className="text-[13px] font-semibold text-slate-900">Delta Order Book · {m.symbol}</h3>
        <span className="text-[11px] text-slate-400 num">tick {m.tick}</span>
      </div>

      {/* Depth Imbalance Bar */}
      <div className="mt-2.5 mb-2">
        <div className="flex justify-between text-[10.5px] num text-slate-500 mb-1">
          <span className="text-mint font-medium">Bids {fmt(bidShare, 0)}%</span>
          <span className="text-rose font-medium">Asks {fmt(100 - bidShare, 0)}%</span>
        </div>
        <div className="h-1.5 rounded-full bg-red-100 overflow-hidden flex">
          <div className="h-full bg-mint transition-all duration-200" style={{ width: `${bidShare}%` }} />
        </div>
      </div>

      <div className="grid grid-cols-2 text-[10.5px] text-slate-400 px-2 pb-1">
        <span>Price</span>
        <span className="text-right">Size (lots)</span>
      </div>
      <div>{asks.map((a) => row(a[0], a[1], "a"))}</div>
      <div className="my-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11.5px] flex justify-between items-center num">
        <span className="text-delta font-semibold">Spread {fmt(m.spread_bps, 2)} bps</span>
        <span className="text-slate-900 font-semibold">Mid ${fmt(m.mid, 2)}</span>
      </div>
      <div>{bids.map((b) => row(b[0], b[1], "b"))}</div>
    </div>
  );
}

function MetricTile({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className="rounded-lg bg-slate-50 border border-hair px-3 py-2">
      <div className="text-[10.5px] font-medium text-slate-500">{label}</div>
      <div className={`num text-[15px] font-bold mt-0.5 ${warn ? "text-rose" : "text-slate-900"}`}>{value}</div>
      {sub && <div className="text-[10px] text-slate-400">{sub}</div>}
    </div>
  );
}

const axis = { stroke: "#64748B", fontSize: 10 };

export default function TabLiveTerminal({ stream }: { stream: LiveStream }) {
  const { tick, history, receipts, upsertReceipt } = stream;
  const [preview, setPreview] = useState<PreviewReceipt | null>(null);
  const [filter, setFilter] = useState<"ALL" | "HELD" | "EXEC">("ALL");

  if (!tick) {
    return (
      <div className="p-16 text-center text-slate-500 space-y-2">
        <div className="text-base font-semibold text-slate-900">Connecting to TapeSight…</div>
        <div className="text-xs">Loading live Delta Exchange order book and AI execution controller</div>
      </div>
    );
  }

  const m = tick.market;
  const isOpt = m.contract_type !== "perpetual_futures";
  const edge = tick.edge_bps;
  const filteredReceipts = receipts.filter((r) => {
    if (filter === "HELD") return r.status === "HELD" || r.status === "KEPT_PAUSED";
    if (filter === "EXEC") return r.action !== "PROTECTIVE_PAUSE";
    return true;
  });

  return (
    <div className="p-4 space-y-4 max-w-[1680px] mx-auto">
      <TraderJourneyBanner tick={tick} latestReceipt={receipts[0]} preview={preview} />

      <div className="grid grid-cols-1 lg:grid-cols-[31fr_39fr_30fr] gap-4 items-start">
        {/* Left: Order Ticket + Order Book */}
        <div className="space-y-4">
          <OrderTicketCard tick={tick} onReceipt={upsertReceipt} onPreviewChange={setPreview} />
          <OrderBook tick={tick} />
        </div>

        {/* Center: Clean Market Health Charts + Demo Scenarios */}
        <div className="space-y-4">
          {/* 4 Plain-English Market Health Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <MetricTile label="Mid Price" value={`$${fmt(m.mid, 2)}`} sub={m.symbol} />
            <MetricTile label="Bid–Ask Spread" value={`${fmt(m.spread_bps, 2)} bps`} warn={m.spread_bps > 15} sub="Maker zone" />
            <MetricTile
              label={isOpt ? "Implied Vol" : "Order Flow (OFI)"}
              value={isOpt ? `${fmt(m.iv, 1)}%` : fmt(m.ofi, 2)}
              warn={isOpt ? m.iv_jump > 5 : Math.abs(m.ofi) > 0.6}
              sub={isOpt ? `IV jump ${fmt(m.iv_jump, 1)}` : "-1 sell to +1 buy"}
            />
            <MetricTile label="Book Depth" value={`${fmt(m.depth_ratio, 2)}×`} warn={m.depth_ratio < 0.4} sub="vs normal depth" />
          </div>

          {/* Chart 1: Crash / Regime Risk */}
          <div className="card p-4">
            <div className="flex justify-between items-center gap-2 mb-2">
              <div>
                <h3 className="text-[13px] font-semibold text-slate-900">Crash & Regime-Break Probability</h3>
                <p className="text-[11px] text-slate-500">Detects abnormal spread widening, depth collapse, or one-sided order flow</p>
              </div>
              <span className={`num text-[14px] font-bold whitespace-nowrap shrink-0 ${tick.regime.p_shift > 0.72 ? "text-rose" : "text-delta"}`}>
                {fmt(tick.regime.p_shift * 100, 1)}%
              </span>
            </div>
            <div className="h-[155px]">
              {history.length < 2 ? (
                <div className="h-full grid place-items-center text-[12px] text-slate-400">Collecting live ticks…</div>
              ) : (
                <ResponsiveContainer>
                  <LineChart data={history} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="tick" tick={axis} stroke="#CBD5E1" />
                    <YAxis domain={[0, 100]} tick={axis} stroke="#CBD5E1" />
                    <Tooltip contentStyle={{ background: "#FFFFFF", border: "1px solid #CBD5E1", fontSize: 11, borderRadius: 8, color: "#0F172A" }} />
                    <ReferenceLine y={72} stroke="#DC2626" strokeDasharray="4 4" label={{ value: "72% Veto", fill: "#DC2626", fontSize: 10, position: "insideTopRight" }} />
                    <Line type="monotone" dataKey="p_shift" name="Regime Risk %" stroke="#1D4ED8" dot={false} strokeWidth={2} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Chart 2: Expected Slippage Bound vs Strategy Edge */}
          <div className="card p-4">
            <div className="flex justify-between items-center gap-2 mb-2">
              <div>
                <h3 className="text-[13px] font-semibold text-slate-900">Expected Slippage vs Strategy Profit</h3>
                <p className="text-[11px] text-slate-500">When slippage exceeds your strategy edge (green line), TapeSight pauses new entries</p>
              </div>
              <span className="num text-[12px] font-semibold text-slate-800 whitespace-nowrap shrink-0">
                {fmt(tick.aci.bound_buy_40, 1)} / {fmt(edge, 1)} bps
              </span>
            </div>
            <div className="h-[155px]">
              {history.length < 2 ? (
                <div className="h-full grid place-items-center text-[12px] text-slate-400">Collecting live ticks…</div>
              ) : (
                <ResponsiveContainer>
                  <LineChart data={history} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="tick" tick={axis} stroke="#CBD5E1" />
                    <YAxis domain={[0, (dataMax: number) => Math.max(Math.ceil(edge * 1.15), Math.ceil(dataMax * 1.15))]} tick={axis} stroke="#CBD5E1" />
                    <Tooltip contentStyle={{ background: "#FFFFFF", border: "1px solid #CBD5E1", fontSize: 11, borderRadius: 8, color: "#0F172A" }} />
                    <ReferenceLine
                      y={edge}
                      stroke="#059669"
                      strokeDasharray="4 4"
                      label={{ value: "Strategy Edge", fill: "#059669", fontSize: 10, position: "insideTopRight" }}
                    />
                    <Line type="monotone" dataKey="aci_bound" name="Slippage Bound (bps)" stroke="#EA580C" dot={false} strokeWidth={2} isAnimationActive={false} />
                    <Line type="monotone" dataKey="spread_bps" name="Spread (bps)" stroke="#94A3B8" dot={false} strokeWidth={1.3} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <JudgeDemoControls tick={tick} onReceipt={upsertReceipt} />
        </div>

        {/* Right: Decision Receipts */}
        <div className="card p-4 flex flex-col lg:max-h-[calc(100vh-145px)] lg:sticky lg:top-[72px]">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-hair">
            <div>
              <h3 className="text-[13px] font-semibold text-slate-900">Decision Receipts</h3>
              <div className="text-[11px] text-slate-500 num">{receipts.length} orders evaluated</div>
            </div>
            <div className="flex bg-slate-100 p-0.5 rounded-lg border border-hair text-[11px]">
              {(["ALL", "HELD", "EXEC"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`px-2.5 py-1 rounded-md font-medium transition ${
                    filter === f ? "bg-white text-slate-900 shadow-sm font-semibold" : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {f === "ALL" ? "All" : f === "HELD" ? "Paused" : "Executed"}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 overflow-y-auto pr-1 pt-3 flex-1">
            {filteredReceipts.length === 0 && (
              <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-[12px] text-slate-500 space-y-1">
                <div className="font-semibold text-slate-700">No orders yet</div>
                <div>Use the Order Ticket on the left or click a Judge Trigger below the charts.</div>
              </div>
            )}
            {filteredReceipts.map((r) => (
              <DecisionReceiptCard key={r.id} r={r} onUpdate={upsertReceipt} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

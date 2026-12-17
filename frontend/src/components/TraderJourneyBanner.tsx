import { ArrowRight } from "lucide-react";
import type { PreviewReceipt, Receipt, TickPayload } from "../types";
import { ACTION_COLOR, ACTION_LABEL, ACTION_TINT, ARCHETYPE_LABEL, fmt } from "../types";

export default function TraderJourneyBanner({
  tick,
  latestReceipt,
  preview,
}: {
  tick: TickPayload;
  latestReceipt?: Receipt;
  preview?: PreviewReceipt | null;
}) {
  const active = latestReceipt ?? preview;
  const color = active ? ACTION_COLOR[active.action] ?? "#1D4ED8" : "#1D4ED8";
  const tint = active ? ACTION_TINT[active.action] ?? "#EFF6FF" : "#EFF6FF";
  const pShift = tick.regime.p_shift * 100;
  const marketLabel = pShift >= 72 ? "High Crash Risk" : pShift >= 40 ? "Elevated Stress" : "Calm Market";

  return (
    <div className="card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
        <div className="flex items-center gap-2">
          <span className="h-5 w-5 rounded-full bg-slate-100 border border-hair text-[11px] font-bold text-slate-700 grid place-items-center">
            1
          </span>
          <div>
            <span className="text-slate-500 mr-1.5">Bot Signal:</span>
            {active ? (
              <span className="font-semibold text-slate-900 num">
                {active.side.toUpperCase()} {active.qty} {active.symbol}{" "}
                <span className="font-sans font-normal text-slate-600">
                  ({active.is_exit ? "Exit" : "Entry"} · {ARCHETYPE_LABEL[active.archetype] ?? active.archetype})
                </span>
              </span>
            ) : (
              <span className="text-slate-600">Waiting for signal</span>
            )}
          </div>
        </div>

        <ArrowRight size={14} className="text-slate-300 hidden sm:block" />

        <div className="flex items-center gap-2">
          <span className="h-5 w-5 rounded-full bg-slate-100 border border-hair text-[11px] font-bold text-slate-700 grid place-items-center">
            2
          </span>
          <div>
            <span className="text-slate-500 mr-1.5">TapeSight Detects:</span>
            <span className={`font-semibold ${pShift >= 72 ? "text-rose" : "text-slate-900"}`}>
              {marketLabel}
            </span>
            <span className="num text-slate-600 ml-1.5">
              ({fmt(pShift, 0)}% shift · {fmt(tick.market.spread_bps, 1)} bps spread)
            </span>
          </div>
        </div>

        <ArrowRight size={14} className="text-slate-300 hidden sm:block" />

        <div className="flex items-center gap-2">
          <span className="h-5 w-5 rounded-full bg-slate-100 border border-hair text-[11px] font-bold text-slate-700 grid place-items-center">
            3
          </span>
          <span className="text-slate-500">Decision:</span>
          <span
            className="px-2.5 py-0.5 rounded-full text-[12px] font-semibold border"
            style={{ background: tint, color, borderColor: color + "40" }}
          >
            {active ? ACTION_LABEL[active.action] ?? active.action_label : "Ready"}
          </span>
          {latestReceipt && (
            <span className="text-[11px] text-slate-400 num">#{String(latestReceipt.id).padStart(3, "0")}</span>
          )}
        </div>
      </div>

      {active && (
        <div className="text-[11.5px] text-slate-600 max-w-md truncate" title={active.reason}>
          {active.reason}
        </div>
      )}
    </div>
  );
}

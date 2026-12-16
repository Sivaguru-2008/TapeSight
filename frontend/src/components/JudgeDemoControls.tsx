import { useState } from "react";
import { Copy, Flame, Rocket, ShieldAlert, TimerOff, Waves, Zap } from "lucide-react";
import { api } from "../api";
import type { Receipt, TickPayload } from "../types";
import { usd } from "../types";

const SCENARIOS = [
  { key: "CALM_LIQUID", label: "Calm Liquid" },
  { key: "SUNDAY_FLASH_CRASH", label: "Sunday Flash Crash" },
  { key: "MOMENTUM_BREAKOUT_SURGE", label: "Breakout Surge" },
  { key: "OPTIONS_SPREAD_BLOWOUT", label: "Options Blowout" },
];

const TRIGGERS = [
  { key: "routine_entry", label: "Routine Entry (Buy 40)", icon: Waves, color: "#10B981" },
  { key: "crash_toxic_entry", label: "Crash + Toxic Entry", icon: Flame, color: "#F43F5E" },
  { key: "breakout_urgent_entry", label: "Breakout Urgent Entry", icon: Rocket, color: "#F97316" },
  { key: "crash_stoploss_exit", label: "Crash Stop-Loss Exit", icon: ShieldAlert, color: "#38BDF8" },
  { key: "duplicate_webhook_glitch", label: "Duplicate Webhook", icon: Copy, color: "#A78BFA" },
  { key: "stale_feed_spike", label: "Stale Feed 2.5s", icon: TimerOff, color: "#FBBF24" },
];

export default function JudgeDemoControls({ tick, onReceipt }: { tick: TickPayload | null; onReceipt: (r: Receipt) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const scenario = async (s: string) => {
    setErr(null);
    await api("/api/demo/scenario", "POST", { scenario: s }).catch((e) => setErr(String(e)));
  };
  const fire = async (t: string) => {
    setBusy(t);
    setErr(null);
    try {
      const res = await api<{ receipts: Receipt[] }>("/api/demo/trigger", "POST", { trigger: t });
      res.receipts.forEach(onReceipt);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  };
  const std = tick?.ledger.standard_bot_cost_usd ?? 0;
  const ts = tick?.ledger.tapesight_cost_usd ?? 0;
  const max = Math.max(std, ts, 1e-9);
  return (
    <div className="card p-3">
      <div className="flex items-center justify-between">
        <span className="label flex items-center gap-1.5"><Zap size={12} className="text-delta" /> Judge Demo Panel</span>
        <span className="text-[11px] text-slate-400">Scenario: <span className="text-delta">{tick?.scenario_label}</span></span>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1.5">
        {SCENARIOS.map((s) => (
          <button key={s.key} onClick={() => scenario(s.key)}
            className={`text-[11px] px-2 py-1.5 rounded-md border ${tick?.scenario === s.key ? "border-delta bg-delta/15 text-white" : "border-hair bg-pill text-slate-300 hover:text-white"}`}>
            {s.label}
          </button>
        ))}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {TRIGGERS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.key} disabled={busy !== null} onClick={() => fire(t.key)}
              className="text-[11px] px-2 py-2 rounded-md border border-hair bg-[#0F1627] hover:bg-pill text-left flex items-center gap-1.5 disabled:opacity-50">
              <Icon size={13} style={{ color: t.color }} />
              <span>{busy === t.key ? "Running…" : t.label}</span>
            </button>
          );
        })}
      </div>
      {err && <div className="mt-2 text-[11px] text-rose break-all">{err}</div>}
      <div className="mt-3">
        <div className="label mb-1.5">Split View · Cumulative Execution Cost (same orders)</div>
        <div className="space-y-1.5 text-[11px]">
          <div>
            <div className="flex justify-between"><span className="text-slate-300">Standard Delta Bot (100% taker)</span><span className="num text-rose">{usd(std)}</span></div>
            <div className="h-2 rounded bg-[#0F1627]"><div className="h-2 rounded bg-rose" style={{ width: `${(std / max) * 100}%` }} /></div>
          </div>
          <div>
            <div className="flex justify-between"><span className="text-slate-300">TapeSight</span><span className="num text-mint">{usd(ts)}</span></div>
            <div className="h-2 rounded bg-[#0F1627]"><div className="h-2 rounded bg-mint" style={{ width: `${(Math.max(ts, 0) / max) * 100}%` }} /></div>
          </div>
          <div className="text-slate-400">Saved on executed orders: <span className="num text-mint">{usd(std - ts)}</span> across {tick?.ledger.executed ?? 0} fills</div>
        </div>
      </div>
    </div>
  );
}

import { useState } from "react";
import { Check, Copy, Flame, Radio, Rocket, ShieldAlert, TimerOff, Waves } from "lucide-react";
import { api } from "../api";
import type { Receipt, TickPayload } from "../types";
import { fmt, usd } from "../types";

const SCENARIOS = [
  { key: "CALM_LIQUID", label: "Calm" },
  { key: "THIN_BOOK", label: "Thin Book" },
  { key: "SUNDAY_FLASH_CRASH", label: "Flash Crash" },
  { key: "MOMENTUM_BREAKOUT_SURGE", label: "Breakout" },
  { key: "OPTIONS_SPREAD_BLOWOUT", label: "Options Spike" },
];

const TRIGGERS = [
  { key: "routine_entry", label: "Routine Entry (Buy 40)", icon: Waves, color: "#059669" },
  { key: "crash_toxic_entry", label: "Crash + Toxic Entry", icon: Flame, color: "#DC2626" },
  { key: "breakout_urgent_entry", label: "Breakout Urgent Entry", icon: Rocket, color: "#D97706" },
  { key: "crash_stoploss_exit", label: "Crash Stop-Loss Exit", icon: ShieldAlert, color: "#0284C7" },
  { key: "duplicate_webhook_glitch", label: "Duplicate Webhook", icon: Copy, color: "#6366F1" },
  { key: "stale_feed_spike", label: "Stale Feed (2.5s)", icon: TimerOff, color: "#B45309" },
];

export default function JudgeDemoControls({ tick, onReceipt }: { tick: TickPayload | null; onReceipt: (r: Receipt) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const live = tick?.source?.startsWith("LIVE");

  const scenario = async (s: string) => {
    setErr(null);
    await api("/api/demo/scenario", "POST", { scenario: s }).catch((e) => setErr(String(e)));
  };

  const reconnectLive = async () => {
    setErr(null);
    await api("/api/config", "PUT", { source: "live" }).catch((e) => setErr(String(e)));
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
  const max = Math.max(std, Math.abs(ts), 1e-9);
  const savedUsd = std - ts;
  const cutPct = std > 1e-9 ? (savedUsd / std) * 100 : 0;

  return (
    <div className="card p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-slate-900">Test Market Scenarios & Judge Triggers</h3>
        <div className="flex items-center gap-2 text-[11px]">
          {!live && (
            <button
              onClick={reconnectLive}
              className="px-2.5 py-1 rounded-full bg-mint-tint text-mint border border-emerald-200 font-semibold flex items-center gap-1 hover:bg-emerald-100"
            >
              <Radio size={11} /> Return to Live Delta
            </button>
          )}
          <span className="text-slate-500">
            Market: <span className="font-semibold text-slate-900">{live ? "Live Delta Feed" : tick?.scenario_label}</span>
          </span>
        </div>
      </div>

      {/* Scenarios */}
      <div className="grid grid-cols-5 gap-1.5">
        {SCENARIOS.map((s) => {
          const active = !live && tick?.scenario === s.key;
          return (
            <button
              key={s.key}
              onClick={() => scenario(s.key)}
              className={`text-[11.5px] px-2 py-1.5 rounded-lg border font-medium transition truncate flex items-center justify-center gap-1 ${
                active
                  ? "border-delta bg-blue-50 text-delta font-semibold"
                  : "border-hair bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {active && <Check size={11} />}
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>

      {/* 6 Triggers */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {TRIGGERS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              disabled={busy !== null}
              onClick={() => fire(t.key)}
              className="text-[12px] px-3 py-2 rounded-lg border border-hair bg-white hover:bg-slate-50 hover:border-slate-300 text-left flex items-center gap-2 transition disabled:opacity-50"
            >
              <Icon size={14} style={{ color: t.color }} className="shrink-0" />
              <span className="font-medium text-slate-800 whitespace-nowrap">{busy === t.key ? "Running…" : t.label}</span>
            </button>
          );
        })}
      </div>

      {err && <div className="text-[11px] text-rose break-all">{err}</div>}

      {/* Cost Comparison */}
      <div className="pt-3 border-t border-hair space-y-2">
        <div className="flex justify-between items-center text-[11.5px]">
          <span className="font-semibold text-slate-700">Execution Cost Comparison (Same Orders)</span>
          {std > 0 && (
            <span className={`num font-semibold ${savedUsd >= 0 ? "text-mint" : "text-rose"}`}>
              {cutPct >= 0 ? `Saved ${fmt(cutPct, 1)}% (${usd(savedUsd)})` : `Extra ${fmt(Math.abs(cutPct), 1)}% (${usd(savedUsd)})`}
            </span>
          )}
        </div>

        <div className="space-y-1.5 text-[11.5px]">
          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-600">Standard Blind Bot (Always Taker)</span>
              <span className="num font-semibold text-rose">{usd(std)}</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div className="h-2 rounded-full bg-rose/80 transition-all duration-300" style={{ width: `${(std / max) * 100}%` }} />
            </div>
          </div>
          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-600">TapeSight Smart Routing</span>
              <span className="num font-semibold text-mint">{usd(ts)}</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div className="h-2 rounded-full bg-mint transition-all duration-300" style={{ width: `${(Math.max(ts, 0) / max) * 100}%` }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

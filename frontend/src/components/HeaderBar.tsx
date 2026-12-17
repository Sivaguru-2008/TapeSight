import { Activity, HelpCircle, Radio, WifiOff } from "lucide-react";
import { api } from "../api";
import type { TickPayload } from "../types";
import { fmt, usd } from "../types";

export type TabKey = "live" | "ledger" | "bench" | "impact" | "setup";

const MODES = [
  { key: "shadow", label: "Shadow" },
  { key: "paper", label: "Paper" },
  { key: "live", label: "Live API" },
];

export default function HeaderBar({
  tick,
  connected,
  tab,
  setTab,
  onOpenGuide,
}: {
  tick: TickPayload | null;
  connected: boolean;
  tab: TabKey;
  setTab: (t: TabKey) => void;
  onOpenGuide: () => void;
}) {
  const live = tick?.source?.startsWith("LIVE");
  const age = tick?.market.age_ms ?? 0;
  const stale = age > 2000;
  const held = tick?.held_count ?? 0;
  const saved = tick?.ledger.total_saved_usd ?? 0;
  const symbols = tick?.available_symbols ?? ["BTCUSD", "ETHUSD", "SOLUSD"];

  const setMode = (m: string) => api("/api/config", "PUT", { mode: m }).catch(() => undefined);
  const setSymbol = (s: string) => api("/api/config", "PUT", { active_symbol: s }).catch(() => undefined);
  const toggleSource = () => api("/api/config", "PUT", { source: live ? "replay" : "live" }).catch(() => undefined);

  const tabs: { key: TabKey; label: string; badge?: string; warn?: boolean }[] = [
    { key: "live", label: "Live Execution", badge: held > 0 ? String(held) : undefined, warn: held > 0 },
    { key: "ledger", label: "Savings Ledger", badge: saved !== 0 ? usd(saved, 2) : undefined, warn: saved < 0 },
    { key: "bench", label: "Benchmark" },
    { key: "impact", label: "Delta Impact" },
    { key: "setup", label: "Setup & API" },
  ];

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-hair">
      {/* Top Row: Brand + Live Controls */}
      <div className="max-w-[1680px] mx-auto px-5 py-2 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-lg bg-slate-900 text-white grid place-items-center">
            <Activity size={15} />
          </div>
          <span className="text-[15px] font-bold tracking-tight text-slate-900">TapeSight</span>
          <span className="text-[11px] text-slate-400 font-medium">for Delta Exchange</span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
          <select
            value={tick?.active_symbol ?? "BTCUSD"}
            onChange={(e) => setSymbol(e.target.value)}
            aria-label="Active contract"
            className="bg-slate-50 border border-hair rounded-lg px-2.5 py-1 text-[12px] font-semibold num text-slate-900 focus:outline-none focus:border-delta"
          >
            {symbols.map((sym) => {
              const isOpt = sym.includes("-C") || sym.includes("-P") || sym.startsWith("C-") || sym.startsWith("P-");
              return (
                <option key={sym} value={sym}>
                  {isOpt ? `${sym} (Option)` : sym}
                </option>
              );
            })}
          </select>

          {tick && (
            <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-50 border border-hair num">
              <span className="font-semibold text-slate-900">${fmt(tick.market.mid, tick.market.mid < 50 ? 2 : 1)}</span>
              <span className="text-slate-300">|</span>
              <span className={tick.market.spread_bps > 15 ? "text-rose font-medium" : "text-mint font-medium"}>
                {fmt(tick.market.spread_bps, 2)} bps
              </span>
            </div>
          )}

          <div className="flex bg-slate-100 p-0.5 rounded-lg border border-hair">
            {MODES.map((m) => (
              <button
                key={m.key}
                onClick={() => setMode(m.key)}
                className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition ${
                  tick?.mode === m.key ? "bg-white text-slate-900 shadow-sm font-semibold" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            onClick={toggleSource}
            title={live ? "Connected to live Delta Exchange WebSocket (click to switch to Replay)" : "Replay simulation active (click to reconnect Live Delta WS)"}
            className={`px-2.5 py-1 rounded-lg border text-[11.5px] font-semibold flex items-center gap-1.5 transition ${
              live
                ? "bg-mint-tint border-emerald-200 text-mint hover:bg-emerald-100"
                : "bg-amber-tint border-amber-200 text-amber hover:bg-amber-100"
            }`}
          >
            {live ? <Radio size={12} /> : <WifiOff size={12} />}
            <span>{live ? "Live Delta WS" : "Replay Tape"}</span>
          </button>

          <span
            className={`hidden md:inline-flex items-center px-2 py-1 rounded-lg bg-slate-50 border border-hair num text-[11px] ${
              stale ? "text-rose border-rose/40 font-semibold" : "text-slate-600"
            }`}
            title="Feed age and p99 CPU decision latency"
          >
            {fmt(age, 0)} ms · p99 {fmt(tick?.p99_latency_ms ?? 0, 2)} ms
          </span>

          <button
            onClick={onOpenGuide}
            title="Open plain-English guide to every TapeSight feature"
            className="px-2.5 py-1 rounded-lg border border-hair bg-white hover:bg-slate-50 text-[11.5px] font-medium text-slate-700 flex items-center gap-1"
          >
            <HelpCircle size={13} className="text-delta" />
            <span>Guide</span>
          </button>

          <span
            className={`h-2 w-2 rounded-full ${connected ? "bg-mint" : "bg-rose"}`}
            title={connected ? "Backend connected" : "Backend disconnected"}
          />
        </div>
      </div>

      {/* Bottom Row: Full Unclipped Navigation Tabs */}
      <nav className="max-w-[1680px] mx-auto px-5 flex items-center gap-2 overflow-x-auto">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`py-2.5 px-3 text-[13px] font-medium border-b-2 transition whitespace-nowrap flex items-center gap-1.5 ${
                active ? "border-delta text-delta font-semibold" : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <span>{t.label}</span>
              {t.badge && (
                <span
                  className={`num text-[10.5px] px-1.5 py-0.5 rounded-full font-semibold ${
                    t.warn ? "bg-rose-tint text-rose" : "bg-mint-tint text-mint"
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

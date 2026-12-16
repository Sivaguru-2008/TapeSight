import { Activity, Gauge, Radio, Timer, WifiOff } from "lucide-react";
import { api } from "../api";
import type { TickPayload } from "../types";
import { fmt } from "../types";

export type TabKey = "live" | "ledger" | "bench" | "setup";

const TABS: { key: TabKey; label: string }[] = [
  { key: "live", label: "Live Terminal" },
  { key: "ledger", label: "Savings Ledger" },
  { key: "bench", label: "5-Way Benchmark" },
  { key: "setup", label: "Strategy Setup" },
];

const MODES = [
  { key: "shadow", label: "Shadow" },
  { key: "paper", label: "Paper Sim" },
  { key: "live", label: "Live Delta API" },
];

export default function HeaderBar({ tick, connected, tab, setTab }: { tick: TickPayload | null; connected: boolean; tab: TabKey; setTab: (t: TabKey) => void }) {
  const live = tick?.source?.startsWith("LIVE");
  const age = tick?.market.age_ms ?? 0;
  const stale = age > 2000;
  const setMode = (m: string) => api("/api/config", "PUT", { mode: m }).catch(() => undefined);
  return (
    <header className="border-b border-hair bg-[#0D1424]">
      <div className="flex items-center gap-4 px-5 py-3">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-md bg-delta/15 border border-delta/40 grid place-items-center">
            <Activity size={16} className="text-delta" />
          </div>
          <div>
            <div className="text-[15px] font-semibold tracking-tight">TapeSight</div>
            <div className="text-[10px] text-slate-400 -mt-0.5">Giving blind bots real-time order-book sight</div>
          </div>
        </div>
        <nav className="ml-6 flex gap-1">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`px-3 py-1.5 text-[13px] rounded-md transition ${tab === t.key ? "bg-pill text-white border border-hair" : "text-slate-400 hover:text-white"}`}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 text-[12px]">
          <div className="pill flex p-0.5">
            {MODES.map((m) => (
              <button key={m.key} onClick={() => setMode(m.key)}
                className={`px-2.5 py-1 rounded-full ${tick?.mode === m.key ? "bg-delta text-white" : "text-slate-400 hover:text-white"}`}>
                {m.label}
              </button>
            ))}
          </div>
          <span className={`pill px-2.5 py-1 flex items-center gap-1.5 font-semibold ${live ? "text-mint" : "text-delta"}`}>
            {live ? <Radio size={12} /> : <WifiOff size={12} />} {tick?.source ?? "CONNECTING"}
          </span>
          <span className={`pill px-2.5 py-1 flex items-center gap-1.5 num ${stale ? "text-rose" : "text-slate-300"}`} title="Milliseconds since last market message">
            <Timer size={12} /> age {fmt(age, 0)} ms
          </span>
          <span className="pill px-2.5 py-1 flex items-center gap-1.5 num text-cyan" title="p99 decision latency">
            <Gauge size={12} /> p99 {fmt(tick?.p99_latency_ms ?? 0, 2)} ms
          </span>
          <span className={`h-2 w-2 rounded-full ${connected ? "bg-mint" : "bg-rose"}`} title={connected ? "Backend connected" : "Backend disconnected"} />
        </div>
      </div>
    </header>
  );
}

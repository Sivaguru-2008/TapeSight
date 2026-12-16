import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Link2, SlidersHorizontal, ToggleRight } from "lucide-react";
import { api } from "../api";
import type { Profile, TickPayload } from "../types";
import { ARCHETYPE_LABEL, fmt } from "../types";

interface Cfg { profiles: Record<string, Profile>; active_archetype: string; settings: { fee_schedule: string; mode: string; source: string } }

function CopyBox({ text, mono = true }: { text: string; mono?: boolean }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="relative">
      <pre className={`bg-[#0B1222] border border-hair rounded-md p-3 text-[12px] whitespace-pre-wrap break-all ${mono ? "num" : ""}`}>{text}</pre>
      <button onClick={() => { navigator.clipboard?.writeText(text); setOk(true); window.setTimeout(() => setOk(false), 1200); }}
        className="absolute top-2 right-2 pill px-2 py-0.5 text-[11px] flex items-center gap-1 text-slate-300">
        {ok ? <Check size={11} /> : <Copy size={11} />} {ok ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Slider({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="block text-[11px] mt-2">
      <div className="flex justify-between text-slate-400"><span>{label}</span><span className="num text-slate-100">{fmt(value, step < 0.01 ? 3 : step < 1 ? 2 : 0)} {unit}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} className="w-full" />
    </label>
  );
}

export default function TabSetupWizard({ tick }: { tick: TickPayload | null }) {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [keys, setKeys] = useState({ api_key: "", api_secret: "", env: "testnet" });
  const [keyRes, setKeyRes] = useState<string | null>(null);
  useEffect(() => { api<Cfg>("/api/config").then(setCfg).catch(() => undefined); }, []);
  const host = `${window.location.protocol}//${window.location.hostname}:8000`;
  const url = `${host}/api/webhook`;
  const pine = JSON.stringify({
    webhook_id: "{{strategy.order.id}}-{{timenow}}",
    symbol: "BTCUSD",
    side: "{{strategy.order.action}}",
    qty: "{{strategy.order.contracts}}",
    intent: "ENTRY",
    archetype: cfg?.active_archetype ?? "MEAN_REVERSION",
    bot_position: "{{strategy.prev_market_position_size}}",
  }, null, 2).replace('"{{strategy.order.contracts}}"', "{{strategy.order.contracts}}").replace('"{{strategy.prev_market_position_size}}"', "{{strategy.prev_market_position_size}}");

  const patchProfile = async (name: string, patch: Partial<Profile>) => {
    setCfg((c) => (c ? { ...c, profiles: { ...c.profiles, [name]: { ...c.profiles[name], ...patch } } } : c));
    await api("/api/config", "PUT", { profiles: { [name]: patch } }).catch(() => undefined);
  };
  const choose = async (name: string) => setCfg(await api<Cfg>("/api/config", "PUT", { active_archetype: name }));
  const setMode = async (mode: string) => setCfg(await api<Cfg>("/api/config", "PUT", { mode }));
  const setFees = async (fee_schedule: string) => setCfg(await api<Cfg>("/api/config", "PUT", { fee_schedule }));
  const setSource = async (source: string) => setCfg(await api<Cfg>("/api/config", "PUT", { source }));
  const testKeys = async () => {
    setKeyRes("Testing…");
    try {
      const r = await api<{ ok: boolean; error?: string; deadman_switch?: string; wallet_status?: number }>("/api/delta/test", "POST", keys);
      setKeyRes(r.ok ? `Connected (HTTP ${r.wallet_status}) · Deadman's Switch: ${r.deadman_switch}` : `Failed: ${r.error ?? "HTTP " + r.wallet_status}`);
    } catch (e) {
      setKeyRes(String(e));
    }
  };
  if (!cfg) return <div className="p-10 text-slate-400">Loading configuration…</div>;
  return (
    <div className="p-4 grid grid-cols-3 gap-3">
      <div className="card p-4">
        <div className="flex items-center gap-2"><span className="num text-delta text-lg">01</span><Link2 size={15} className="text-delta" /><span className="font-semibold">Connect Webhook</span></div>
        <p className="text-[12px] text-slate-400 mt-2">Point your TradingView alert (or Python bot) at TapeSight instead of Delta. TapeSight decides <i>how</i> to execute; it never generates signals.</p>
        <div className="label mt-3 mb-1">Webhook URL</div>
        <CopyBox text={url} />
        <div className="label mt-3 mb-1">TradingView Alert Message (JSON)</div>
        <CopyBox text={pine} />
        <p className="text-[11px] text-slate-500 mt-2">For stop-loss / take-profit alerts send <span className="num">"intent": "EXIT"</span> — exits are never paused (Exit-Safety Rule).</p>
      </div>
      <div className="card p-4">
        <div className="flex items-center gap-2"><span className="num text-delta text-lg">02</span><SlidersHorizontal size={15} className="text-delta" /><span className="font-semibold">Pick Strategy Archetype</span></div>
        <div className="mt-3 space-y-2 max-h-[620px] overflow-y-auto pr-1">
          {Object.values(cfg.profiles).map((p) => (
            <div key={p.name} className={`rounded-md border p-3 ${cfg.active_archetype === p.name ? "border-delta bg-delta/10" : "border-hair bg-pill"}`}>
              <div className="flex justify-between items-center">
                <span className="font-semibold text-[13px]">{ARCHETYPE_LABEL[p.name]}</span>
                <button onClick={() => choose(p.name)} className={`text-[11px] px-2 py-0.5 rounded ${cfg.active_archetype === p.name ? "bg-delta text-white" : "border border-hair text-slate-300"}`}>
                  {cfg.active_archetype === p.name ? "Active" : "Use"}
                </button>
              </div>
              <Slider label="Strategy Edge" value={p.mu_edge_bps} min={2} max={120} step={0.5} unit="bps" onChange={(v) => patchProfile(p.name, { mu_edge_bps: v })} />
              <Slider label="Max Maker Chase Timeout" value={p.tau_chase_sec} min={1} max={60} step={0.5} unit="s" onChange={(v) => patchProfile(p.name, { tau_chase_sec: v })} />
              <Slider label="Alpha Decay λ" value={p.lambda_decay} min={0.001} max={0.2} step={0.001} unit="/s" onChange={(v) => patchProfile(p.name, { lambda_decay: v })} />
              <Slider label="Regime-Shift Threshold" value={p.shift_thresh} min={0.3} max={1} step={0.01} unit="" onChange={(v) => patchProfile(p.name, { shift_thresh: v })} />
              <div className="flex gap-3 mt-2 text-[11px]">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={p.cascade_sensitive} onChange={(e) => patchProfile(p.name, { cascade_sensitive: e.target.checked })} /> Cascade-sensitive veto</label>
                <div className="pill flex p-0.5 ml-auto">
                  {[false, true].map((fo) => (
                    <button key={String(fo)} onClick={() => patchProfile(p.name, { fail_open: fo })} className={`px-2 py-0.5 rounded-full ${p.fail_open === fo ? "bg-delta text-white" : "text-slate-400"}`}>{fo ? "Fail-Open" : "Fail-Closed"}</button>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="card p-4">
        <div className="flex items-center gap-2"><span className="num text-delta text-lg">03</span><ToggleRight size={15} className="text-delta" /><span className="font-semibold">Operating Mode</span></div>
        <div className="mt-3 grid grid-cols-3 gap-1.5">
          {[["shadow", "Shadow Mode", "Decide + simulate, never trade"], ["paper", "Paper Sim", "Queue-depletion fills"], ["live", "Live Delta API", "Signed REST orders"]].map(([k, l, d]) => (
            <button key={k} onClick={() => setMode(k)} className={`rounded-md border p-2 text-left ${tick?.mode === k ? "border-delta bg-delta/10" : "border-hair bg-pill"}`}>
              <div className="text-[12px] font-semibold">{l}</div><div className="text-[10px] text-slate-400">{d}</div>
            </button>
          ))}
        </div>
        <div className="label mt-4 mb-1">Market Data Source</div>
        <div className="pill inline-flex p-0.5 text-[12px]">
          {[["live", "Live Delta WS"], ["replay", "Offline Replay"]].map(([k, l]) => (
            <button key={k} onClick={() => setSource(k)} className={`px-3 py-1 rounded-full ${(tick?.source ?? "").startsWith(k === "live" ? "LIVE" : "OFFLINE") ? "bg-delta text-white" : "text-slate-400"}`}>{l}</button>
          ))}
        </div>
        <div className="label mt-4 mb-1">Fee Schedule</div>
        <div className="pill inline-flex p-0.5 text-[12px]">
          {[["india_gst", "Delta India (incl. 18% GST) 2.36 / 5.90"], ["global", "Global 2.00 / 5.00"]].map(([k, l]) => (
            <button key={k} onClick={() => setFees(k)} className={`px-3 py-1 rounded-full ${cfg.settings.fee_schedule === k ? "bg-delta text-white" : "text-slate-400"}`}>{l}</button>
          ))}
        </div>
        <div className="label mt-5 mb-1 flex items-center gap-1.5"><KeyRound size={12} /> Delta API Keys (optional, kept in memory only)</div>
        <div className="space-y-1.5">
          <select value={keys.env} onChange={(e) => setKeys({ ...keys, env: e.target.value })} className="w-full bg-[#0B1222] border border-hair rounded-md px-2 py-1.5 text-[12px]">
            <option value="testnet">Delta Testnet</option><option value="india">Delta India Mainnet</option><option value="global">Delta Global Mainnet</option>
          </select>
          <input placeholder="API key" value={keys.api_key} onChange={(e) => setKeys({ ...keys, api_key: e.target.value })} className="w-full bg-[#0B1222] border border-hair rounded-md px-2 py-1.5 text-[12px] num" />
          <input placeholder="API secret" type="password" value={keys.api_secret} onChange={(e) => setKeys({ ...keys, api_secret: e.target.value })} className="w-full bg-[#0B1222] border border-hair rounded-md px-2 py-1.5 text-[12px] num" />
          <button onClick={testKeys} disabled={!keys.api_key || !keys.api_secret} className="w-full px-3 py-1.5 rounded-md bg-delta text-white text-[12px] font-semibold disabled:opacity-50">Test Connection & Arm Deadman's Switch</button>
          {keyRes && <div className="text-[11px] text-slate-300">{keyRes}</div>}
        </div>
        <p className="text-[11px] text-slate-500 mt-3">Public L2 streams, Shadow and Paper modes need no API key.</p>
      </div>
    </div>
  );
}

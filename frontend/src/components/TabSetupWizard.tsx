import { useEffect, useState } from "react";
import { Check, Copy, RefreshCw, Send } from "lucide-react";
import { api } from "../api";
import type { DeltaStatusResponse, Profile, Receipt, TickPayload } from "../types";
import { ACTION_LABEL, ARCHETYPE_LABEL, fmt } from "../types";

interface Cfg {
  profiles: Record<string, Profile>;
  active_archetype: string;
  settings: { fee_schedule: string; mode: string; source: string };
}

function CopyBox({ text, mono = true }: { text: string; mono?: boolean }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="relative">
      <pre className={`bg-slate-50 border border-hair rounded-lg p-3 text-[11.5px] text-slate-800 whitespace-pre-wrap break-all ${mono ? "num" : ""}`}>
        {text}
      </pre>
      <button
        onClick={() => {
          navigator.clipboard?.writeText(text);
          setOk(true);
          window.setTimeout(() => setOk(false), 1200);
        }}
        className="absolute top-2 right-2 bg-white border border-hair rounded-md px-2 py-0.5 text-[10.5px] flex items-center gap-1 text-slate-600 hover:text-slate-900"
      >
        {ok ? <Check size={11} /> : <Copy size={11} />} {ok ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block text-[11px] mt-2">
      <div className="flex justify-between text-slate-600">
        <span>{label}</span>
        <span className="num font-semibold text-slate-900">
          {fmt(value, step < 0.01 ? 3 : step < 1 ? 2 : 0)} {unit}
        </span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} className="w-full" />
    </label>
  );
}

export default function TabSetupWizard({ tick, onReceipt }: { tick: TickPayload | null; onReceipt?: (r: Receipt) => void }) {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [keys, setKeys] = useState({ api_key: "", api_secret: "", env: "testnet" });
  const [keyRes, setKeyRes] = useState<string | null>(null);
  const [deltaStatus, setDeltaStatus] = useState<DeltaStatusResponse | null>(null);
  const [testWebhookRes, setTestWebhookRes] = useState<Receipt | null>(null);
  const [testingWh, setTestingWh] = useState(false);

  const loadDeltaStatus = (refresh = false) =>
    api<DeltaStatusResponse>(`/api/delta/status${refresh ? "?refresh=1" : ""}`)
      .then(setDeltaStatus)
      .catch(() => undefined);

  useEffect(() => {
    api<Cfg>("/api/config").then(setCfg).catch(() => undefined);
    loadDeltaStatus(false);
  }, []);

  const origin = window.location.port === "5173"
    ? `${window.location.protocol}//${window.location.hostname}:8000`
    : window.location.origin;
  const url = `${origin}/api/webhook`;
  const activeSym = tick?.active_symbol ?? "BTCUSD";
  const pine = JSON.stringify(
    {
      webhook_id: "{{strategy.order.id}}-{{timenow}}",
      symbol: activeSym,
      side: "{{strategy.order.action}}",
      qty: "{{strategy.order.contracts}}",
      intent: "ENTRY",
      archetype: cfg?.active_archetype ?? "MEAN_REVERSION",
      bot_position: "{{strategy.prev_market_position_size}}",
    },
    null,
    2
  )
    .replace('"{{strategy.order.contracts}}"', "{{strategy.order.contracts}}")
    .replace('"{{strategy.prev_market_position_size}}"', "{{strategy.prev_market_position_size}}");

  const patchProfile = async (name: string, patch: Partial<Profile>) => {
    setCfg((c) => (c ? { ...c, profiles: { ...c.profiles, [name]: { ...c.profiles[name], ...patch } } } : c));
    await api("/api/config", "PUT", { profiles: { [name]: patch } }).catch(() => undefined);
  };
  const choose = async (name: string) => setCfg(await api<Cfg>("/api/config", "PUT", { active_archetype: name }));
  const setMode = async (mode: string) => setCfg(await api<Cfg>("/api/config", "PUT", { mode }));
  const setFees = async (fee_schedule: string) => setCfg(await api<Cfg>("/api/config", "PUT", { fee_schedule }));
  const setSource = async (source: string) => setCfg(await api<Cfg>("/api/config", "PUT", { source }));

  const testKeys = async () => {
    setKeyRes("Verifying signature & arming Deadman's Switch…");
    try {
      const r = await api<{ ok: boolean; error?: string; deadman_switch?: string; wallet_status?: number }>("/api/delta/test", "POST", keys);
      setKeyRes(r.ok ? `Connected (HTTP ${r.wallet_status}) · Deadman's Switch: ${r.deadman_switch}` : `Failed: ${r.error ?? "HTTP " + r.wallet_status}`);
      loadDeltaStatus(true);
    } catch (e) {
      setKeyRes(String(e));
    }
  };

  const fireTestWebhook = async () => {
    setTestingWh(true);
    try {
      const r = await api<Receipt>("/api/webhook", "POST", {
        webhook_id: `tv-test-${Date.now().toString(36)}`,
        symbol: activeSym,
        side: "buy",
        qty: 25,
        intent: "ENTRY",
        archetype: cfg?.active_archetype ?? "MEAN_REVERSION",
      });
      setTestWebhookRes(r);
      onReceipt?.(r);
      loadDeltaStatus(false);
    } finally {
      setTestingWh(false);
    }
  };

  if (!cfg) return <div className="p-10 text-slate-500">Loading configuration…</div>;

  return (
    <div className="p-4 space-y-4 max-w-[1680px] mx-auto">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 01 Webhook */}
        <div className="card p-4 flex flex-col">
          <h3 className="text-[14px] font-semibold text-slate-900">1. Connect TradingView or Bot Webhook</h3>
          <p className="text-[12px] text-slate-600 mt-1.5">
            Point your TradingView alert or Python bot to TapeSight instead of Delta.
          </p>
          <div className="label mt-3 mb-1">Webhook URL</div>
          <CopyBox text={url} />
          <div className="label mt-3 mb-1">TradingView Alert JSON</div>
          <CopyBox text={pine} />
          <p className="text-[11px] text-slate-500 mt-2">
            Use <span className="num text-slate-800">"intent": "EXIT"</span> for stop-loss/take-profit alerts—exits are never paused.
          </p>

          <div className="mt-3 pt-3 border-t border-hair space-y-2">
            <button
              onClick={fireTestWebhook}
              disabled={testingWh}
              className="w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12px] font-semibold flex items-center justify-center gap-1.5"
            >
              <Send size={13} />
              {testingWh ? "Sending…" : `Send Test Webhook (BUY 25 ${activeSym})`}
            </button>
            {testWebhookRes && (
              <div className="rounded-lg bg-mint-tint border border-emerald-200 p-2.5 text-[11.5px] text-slate-800">
                <div className="text-mint font-semibold num">
                  #{testWebhookRes.id} · {ACTION_LABEL[testWebhookRes.action]} ({fmt(testWebhookRes.latency_ms, 2)} ms)
                </div>
                <div className="text-slate-600 mt-0.5">{testWebhookRes.reason}</div>
              </div>
            )}
          </div>
        </div>

        {/* 02 Strategy Archetypes */}
        <div className="card p-4">
          <h3 className="text-[14px] font-semibold text-slate-900">2. Strategy Risk Profiles</h3>
          <div className="mt-3 space-y-2.5 max-h-[580px] overflow-y-auto pr-1">
            {Object.values(cfg.profiles).map((p) => (
              <div
                key={p.name}
                className={`rounded-lg border p-3 ${cfg.active_archetype === p.name ? "border-delta bg-blue-50/40" : "border-hair bg-slate-50"}`}
              >
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-[13px] text-slate-900">{ARCHETYPE_LABEL[p.name]}</span>
                  <button
                    onClick={() => choose(p.name)}
                    className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold ${
                      cfg.active_archetype === p.name ? "bg-delta text-white" : "bg-white border border-hair text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {cfg.active_archetype === p.name ? "Active" : "Select"}
                  </button>
                </div>
                <Slider label="Expected Strategy Edge" value={p.mu_edge_bps} min={2} max={120} step={0.5} unit="bps" onChange={(v) => patchProfile(p.name, { mu_edge_bps: v })} />
                <Slider label="Max Maker Chase Timeout" value={p.tau_chase_sec} min={1} max={60} step={0.5} unit="s" onChange={(v) => patchProfile(p.name, { tau_chase_sec: v })} />
                <Slider label="Alpha Decay λ" value={p.lambda_decay} min={0.001} max={0.2} step={0.001} unit="/s" onChange={(v) => patchProfile(p.name, { lambda_decay: v })} />
                <Slider label="Crash Veto Threshold" value={p.shift_thresh} min={0.3} max={1} step={0.01} unit="" onChange={(v) => patchProfile(p.name, { shift_thresh: v })} />
                <div className="flex gap-3 mt-2 text-[11px] items-center">
                  <label className="flex items-center gap-1.5 text-slate-700">
                    <input type="checkbox" checked={p.cascade_sensitive} onChange={(e) => patchProfile(p.name, { cascade_sensitive: e.target.checked })} /> Cascade veto
                  </label>
                  <div className="flex bg-white border border-hair rounded-md p-0.5 ml-auto">
                    {[false, true].map((fo) => (
                      <button
                        key={String(fo)}
                        onClick={() => patchProfile(p.name, { fail_open: fo })}
                        className={`px-2 py-0.5 rounded ${p.fail_open === fo ? "bg-slate-900 text-white font-medium" : "text-slate-500"}`}
                      >
                        {fo ? "Fail-Open" : "Fail-Closed"}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 03 Delta API Credentials */}
        <div className="card p-4">
          <h3 className="text-[14px] font-semibold text-slate-900">3. Execution Mode & Delta API Keys</h3>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {[
              ["shadow", "Shadow", "Decide only"],
              ["paper", "Paper Sim", "L2 simulator"],
              ["live", "Live API", "Signed REST"],
            ].map(([k, l, d]) => (
              <button
                key={k}
                onClick={() => setMode(k)}
                className={`rounded-lg border p-2 text-left transition ${
                  tick?.mode === k ? "border-delta bg-blue-50" : "border-hair bg-slate-50"
                }`}
              >
                <div className="text-[12px] font-semibold text-slate-900">{l}</div>
                <div className="text-[10.5px] text-slate-500">{d}</div>
              </button>
            ))}
          </div>

          <div className="label mt-4 mb-1">Market Data Source</div>
          <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-hair text-[11.5px]">
            {[
              ["live", "Live Delta WS"],
              ["replay", "Offline Replay"],
            ].map(([k, l]) => (
              <button
                key={k}
                onClick={() => setSource(k)}
                className={`px-3 py-1 rounded-md font-medium ${
                  (tick?.source ?? "").startsWith(k === "live" ? "LIVE" : "OFFLINE") ? "bg-white text-slate-900 shadow-sm font-semibold" : "text-slate-500"
                }`}
              >
                {l}
              </button>
            ))}
          </div>

          <div className="label mt-4 mb-1">Fee Schedule</div>
          <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-hair text-[11px]">
            {[
              ["india_gst", "Delta India (2.36 / 5.90 bps)"],
              ["global", "Global (2.00 / 5.00 bps)"],
            ].map(([k, l]) => (
              <button
                key={k}
                onClick={() => setFees(k)}
                className={`px-3 py-1 rounded-md font-medium ${
                  cfg.settings.fee_schedule === k ? "bg-white text-slate-900 shadow-sm font-semibold" : "text-slate-500"
                }`}
              >
                {l}
              </button>
            ))}
          </div>

          <div className="label mt-5 mb-1.5">Delta API Credentials (In-Memory Only)</div>
          <div className="space-y-2">
            <select
              value={keys.env}
              onChange={(e) => setKeys({ ...keys, env: e.target.value })}
              className="w-full bg-slate-50 border border-hair rounded-lg px-2.5 py-1.5 text-[12px] text-slate-900"
            >
              <option value="testnet">Delta Testnet (cdn-ind.testnet.deltaex.org)</option>
              <option value="india">Delta India Mainnet (api.india.delta.exchange)</option>
              <option value="global">Delta Global Mainnet (api.delta.exchange)</option>
            </select>
            <input
              placeholder="API Key"
              value={keys.api_key}
              onChange={(e) => setKeys({ ...keys, api_key: e.target.value })}
              className="w-full bg-white border border-hair rounded-lg px-2.5 py-1.5 text-[12px] num text-slate-900"
            />
            <input
              placeholder="API Secret"
              type="password"
              value={keys.api_secret}
              onChange={(e) => setKeys({ ...keys, api_secret: e.target.value })}
              className="w-full bg-white border border-hair rounded-lg px-2.5 py-1.5 text-[12px] num text-slate-900"
            />
            <button
              onClick={testKeys}
              disabled={!keys.api_key || !keys.api_secret}
              className="w-full px-3 py-2 rounded-lg bg-delta text-white text-[12px] font-semibold disabled:opacity-50 hover:bg-blue-700"
            >
              Verify Keys & Arm Deadman's Switch
            </button>
            {keyRes && <div className="text-[11.5px] text-slate-700 bg-slate-50 border border-hair rounded-lg p-2">{keyRes}</div>}
            <p className="text-[11px] text-slate-500 leading-snug pt-1">
              <strong>Deployment Note:</strong> Live market prices, L2 books &amp; options streams use Delta’s public keyless endpoints from any region. Private authenticated orders on Delta India require whitelisting an Indian static IP on your API key.
            </p>
          </div>
        </div>
      </div>

      {/* Live Delta API Order Audit */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-slate-900">Delta Exchange Live REST Order Bridge</h3>
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${deltaStatus?.authenticated ? "bg-mint-tint text-mint" : "bg-slate-100 text-slate-600"}`}>
              {deltaStatus?.authenticated ? `Connected (${deltaStatus.env})` : "Not Authenticated (Paper/Shadow active)"}
            </span>
          </div>
          <button
            onClick={() => loadDeltaStatus(true)}
            className="px-3 py-1.5 rounded-lg border border-hair bg-white hover:bg-slate-50 text-[11.5px] text-slate-700 flex items-center gap-1.5"
          >
            <RefreshCw size={11} /> Refresh Wallet & Orders
          </button>
        </div>

        <div className="overflow-auto max-h-[240px]">
          <table className="w-full text-[11.5px] num">
            <thead className="text-slate-500 text-left bg-slate-50">
              <tr>
                {["Receipt", "Symbol", "Side", "Qty", "Order Type", "Limit", "Flags", "Delta Order ID", "HTTP", "Result"].map((h) => (
                  <th key={h} className="py-2 px-2 font-semibold border-b border-hair font-sans">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(!deltaStatus || deltaStatus.live_log.length === 0) && (
                <tr>
                  <td colSpan={10} className="py-5 text-center text-slate-400 font-sans">
                    No live REST orders sent yet. Connect Delta API keys and set Mode to "Live API" to transmit signed orders.
                  </td>
                </tr>
              )}
              {deltaStatus?.live_log.map((entry, idx) => (
                <tr key={idx} className="border-t border-hair">
                  <td className="py-1.5 px-2 text-slate-500">#{entry.receipt_id ?? "—"}</td>
                  <td className="px-2 text-slate-900">{entry.symbol ?? "—"}</td>
                  <td className={`px-2 ${entry.side === "buy" ? "text-mint" : "text-rose"}`}>{entry.side?.toUpperCase() ?? "—"}</td>
                  <td className="px-2">{entry.qty ?? "—"}</td>
                  <td className="px-2">{entry.order_type}</td>
                  <td className="px-2">{entry.limit_price ?? "MKT"}</td>
                  <td className="px-2 text-slate-500">
                    {entry.post_only ? "post_only " : ""}
                    {entry.reduce_only ? "reduce_only" : ""}
                  </td>
                  <td className="px-2 text-delta">{entry.delta_order_id ?? "—"}</td>
                  <td className="px-2">{entry.status_code ?? "—"}</td>
                  <td className={`px-2 font-sans ${entry.ok ? "text-mint font-medium" : "text-rose"}`}>
                    {entry.ok ? "Accepted" : String(entry.error ?? "Rejected")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

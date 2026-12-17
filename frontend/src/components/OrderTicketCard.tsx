import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Send } from "lucide-react";
import { api } from "../api";
import type { PreviewReceipt, Receipt, TickPayload } from "../types";
import { ACTION_COLOR, ACTION_LABEL, ACTION_TINT, ARCHETYPE_LABEL, fmt, usd } from "../types";

const SIZE_PRESETS = [5, 25, 40, 120, 300];
const ARCHETYPES = ["MEAN_REVERSION", "SWING_TREND", "BREAKOUT_MOMENTUM", "OPTIONS_INCOME"];

export default function OrderTicketCard({
  tick,
  onReceipt,
  onPreviewChange,
}: {
  tick: TickPayload;
  onReceipt: (r: Receipt) => void;
  onPreviewChange?: (p: PreviewReceipt | null) => void;
}) {
  const [symbol, setSymbol] = useState(tick.active_symbol || "BTCUSD");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [intent, setIntent] = useState<"ENTRY" | "EXIT">("ENTRY");
  const [archetype, setArchetype] = useState(tick.active_archetype || "MEAN_REVERSION");
  const [qty, setQty] = useState(40);
  const [edgeBps, setEdgeBps] = useState(tick.edge_bps || 18);
  const [showGuards, setShowGuards] = useState(false);
  const [webhookId, setWebhookId] = useState("");
  const [lastWebhookId, setLastWebhookId] = useState<string | null>(null);
  const [botPos, setBotPos] = useState("");
  const [preview, setPreview] = useState<PreviewReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setSymbol(tick.active_symbol);
  }, [tick.active_symbol]);

  useEffect(() => {
    setArchetype(tick.active_archetype);
    setEdgeBps(tick.edge_bps);
  }, [tick.active_archetype, tick.edge_bps]);

  const tickBucket = Math.floor(tick.market.tick / 10);

  useEffect(() => {
    let alive = true;
    const body = {
      symbol,
      side,
      qty: Math.max(1, qty),
      intent,
      reduce_only: intent === "EXIT",
      archetype,
      edge_bps: edgeBps,
      webhook_id: webhookId.trim() || undefined,
      bot_position: botPos.trim() !== "" && !Number.isNaN(Number(botPos)) ? Number(botPos) : undefined,
    };
    const timer = window.setTimeout(() => {
      api<PreviewReceipt>("/api/evaluate_preview", "POST", body)
        .then((p) => {
          if (!alive) return;
          setPreview(p);
          onPreviewChange?.(p);
        })
        .catch(() => undefined);
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [symbol, side, qty, intent, archetype, edgeBps, webhookId, botPos, tickBucket]);

  const submitOrder = async () => {
    setBusy(true);
    setErr(null);
    const wid = webhookId.trim() || `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const r = await api<Receipt>("/api/webhook", "POST", {
        webhook_id: wid,
        symbol,
        side,
        qty: Math.max(1, qty),
        intent,
        reduce_only: intent === "EXIT",
        archetype,
        edge_bps: edgeBps,
        bot_position: botPos.trim() !== "" && !Number.isNaN(Number(botPos)) ? Number(botPos) : undefined,
      });
      setLastWebhookId(wid);
      onReceipt(r);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const symbols = tick.available_symbols ?? ["BTCUSD", "ETHUSD", "SOLUSD"];
  const exchPos = tick.exchange_positions?.[symbol] ?? 0;
  const pColor = preview ? ACTION_COLOR[preview.action] ?? "#1D4ED8" : "#1D4ED8";
  const pTint = preview ? ACTION_TINT[preview.action] ?? "#EFF6FF" : "#EFF6FF";

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[13px] font-semibold text-slate-900">Simulate Bot Order</h2>
        <span className="text-[11px] num text-slate-500">Tracked Pos: {exchPos} lots</span>
      </div>

      {/* Contract + Buy/Sell + Entry/Exit */}
      <div className="grid grid-cols-3 gap-2">
        <select
          value={symbol}
          onChange={(e) => {
            setSymbol(e.target.value);
            api("/api/config", "PUT", { active_symbol: e.target.value }).catch(() => undefined);
          }}
          className="bg-slate-50 border border-hair rounded-lg px-2 py-1.5 text-[12px] font-medium num text-slate-900 focus:outline-none focus:border-delta"
        >
          {symbols.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <div className="grid grid-cols-2 rounded-lg bg-slate-100 border border-hair p-0.5 text-[11.5px] font-semibold">
          <button
            onClick={() => setSide("buy")}
            className={`rounded-md py-1 transition ${side === "buy" ? "bg-mint text-white shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
          >
            Buy
          </button>
          <button
            onClick={() => setSide("sell")}
            className={`rounded-md py-1 transition ${side === "sell" ? "bg-rose text-white shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
          >
            Sell
          </button>
        </div>

        <div className="grid grid-cols-2 rounded-lg bg-slate-100 border border-hair p-0.5 text-[11.5px] font-semibold">
          <button
            onClick={() => setIntent("ENTRY")}
            className={`rounded-md py-1 transition ${intent === "ENTRY" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
          >
            Entry
          </button>
          <button
            onClick={() => setIntent("EXIT")}
            className={`rounded-md py-1 transition ${intent === "EXIT" ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
          >
            Exit
          </button>
        </div>
      </div>

      {/* Strategy & Expected Edge */}
      <div className="grid grid-cols-2 gap-2.5 items-end">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Strategy Profile</label>
          <select
            value={archetype}
            onChange={(e) => {
              setArchetype(e.target.value);
              api("/api/config", "PUT", { active_archetype: e.target.value }).catch(() => undefined);
            }}
            className="w-full bg-slate-50 border border-hair rounded-lg px-2 py-1.5 text-[12px] text-slate-900 focus:outline-none focus:border-delta"
          >
            {ARCHETYPES.map((a) => (
              <option key={a} value={a}>
                {ARCHETYPE_LABEL[a] ?? a}
              </option>
            ))}
          </select>
        </div>
        <div>
          <div className="flex justify-between text-[11px] text-slate-500 mb-1">
            <span>Expected Profit</span>
            <span className="num text-slate-900 font-semibold">{fmt(edgeBps, 1)} bps</span>
          </div>
          <input type="range" min={2} max={65} step={0.5} value={edgeBps} onChange={(e) => setEdgeBps(parseFloat(e.target.value))} className="w-full" />
        </div>
      </div>

      {/* Size Slider */}
      <div>
        <div className="flex flex-wrap justify-between items-center gap-1 text-[11.5px] mb-1.5">
          <span className="text-slate-600 whitespace-nowrap">
            Size: <span className="num font-semibold text-slate-900">{qty} lots</span>
            {preview && <span className="text-slate-400 num ml-1">({usd(preview.notional_usd, 0)})</span>}
          </span>
          <div className="flex gap-1">
            {SIZE_PRESETS.map((q) => (
              <button
                key={q}
                onClick={() => setQty(q)}
                className={`px-2 py-0.5 rounded text-[11px] num border transition ${
                  qty === q ? "border-delta bg-blue-50 text-delta font-semibold" : "border-hair bg-slate-50 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {q}
              </button>
            ))}
          </div>
        </div>
        <input type="range" min={1} max={400} step={1} value={qty} onChange={(e) => setQty(parseInt(e.target.value, 10))} className="w-full" />
      </div>

      {/* Optional Guard Tests */}
      <div>
        <button onClick={() => setShowGuards((s) => !s)} className="text-[11px] text-slate-500 hover:text-slate-800 flex items-center gap-1">
          {showGuards ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          <span>Advanced guard tests (duplicate webhook / position sync)</span>
        </button>
        {showGuards && (
          <div className="mt-2 grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-slate-50 border border-hair text-[11px]">
            <div>
              <div className="flex justify-between text-slate-500 mb-0.5">
                <span>Webhook ID</span>
                {lastWebhookId && (
                  <button onClick={() => setWebhookId(lastWebhookId)} className="text-delta font-medium hover:underline">
                    Reuse last
                  </button>
                )}
              </div>
              <input
                value={webhookId}
                onChange={(e) => setWebhookId(e.target.value)}
                placeholder="auto"
                className="w-full bg-white border border-hair rounded px-2 py-1 num text-slate-900"
              />
            </div>
            <div>
              <div className="flex justify-between text-slate-500 mb-0.5">
                <span>Bot Position</span>
                <button onClick={() => setBotPos(String(exchPos + 40))} className="text-rose font-medium hover:underline">
                  Desync +40
                </button>
              </div>
              <input
                value={botPos}
                onChange={(e) => setBotPos(e.target.value)}
                placeholder={`synced (${exchPos})`}
                className="w-full bg-white border border-hair rounded px-2 py-1 num text-slate-900"
              />
            </div>
          </div>
        )}
      </div>

      {/* Pre-Trade Recommendation Preview */}
      {preview && (
        <div className="rounded-lg border px-3 py-2 text-[11.5px]" style={{ background: pTint, borderColor: pColor + "40" }}>
          <div className="flex items-center justify-between gap-2 font-semibold" style={{ color: pColor }}>
            <span>Preview: {ACTION_LABEL[preview.action]}</span>
            <span className="num text-[10.5px] font-medium text-slate-600 whitespace-nowrap">
              Slippage {fmt(preview.c_conf_bps, 1)} bps
            </span>
          </div>
          <div className="text-slate-700 mt-0.5 leading-snug">{preview.reason}</div>
        </div>
      )}

      {err && <div className="text-[11px] text-rose break-all">{err}</div>}

      <button
        onClick={submitOrder}
        disabled={busy}
        className="w-full py-2.5 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[12.5px] flex items-center justify-center gap-2 transition disabled:opacity-50"
      >
        <Send size={13} />
        <span>{busy ? "Routing Order…" : `Send ${side.toUpperCase()} ${qty} ${symbol} via TapeSight`}</span>
      </button>
    </div>
  );
}

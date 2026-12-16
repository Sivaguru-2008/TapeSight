import { useEffect, useRef, useState } from "react";
import type { HistPoint, LedgerEntry, LedgerSummary, Receipt, TickPayload } from "../types";

export interface LiveStream {
  connected: boolean;
  tick: TickPayload | null;
  history: HistPoint[];
  receipts: Receipt[];
  ledgerEvents: LedgerEntry[];
  ledger: LedgerSummary | null;
  upsertReceipt: (r: Receipt) => void;
}

const MAX_HIST = 240;

export function useLiveStream(): LiveStream {
  const [connected, setConnected] = useState(false);
  const [tick, setTick] = useState<TickPayload | null>(null);
  const [history, setHistory] = useState<HistPoint[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [ledgerEvents, setLedgerEvents] = useState<LedgerEntry[]>([]);
  const [ledger, setLedger] = useState<LedgerSummary | null>(null);
  const symRef = useRef<string>("");

  const upsertReceipt = (r: Receipt) =>
    setReceipts((prev) => {
      const i = prev.findIndex((x) => x.id === r.id);
      if (i >= 0) {
        const next = prev.slice();
        next[i] = { ...prev[i], ...r };
        return next;
      }
      return [r, ...prev].slice(0, 80);
    });

  useEffect(() => {
    let ws: WebSocket | null = null;
    let stop = false;
    let retry: number | undefined;
    const connect = () => {
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${window.location.host}/ws/live`);
      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!stop) retry = window.setTimeout(connect, 1500);
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === "tick") {
          const d = msg.data as TickPayload;
          setTick(d);
          if (d.active_symbol !== symRef.current) {
            symRef.current = d.active_symbol;
            setHistory([]);
          }
          if (d.history?.length) {
            setHistory((h) => {
              const p = d.history[d.history.length - 1];
              if (h.length && h[h.length - 1].tick === p.tick) return h;
              return [...h, p].slice(-MAX_HIST);
            });
          }
        } else if (msg.type === "status") {
          setHistory((msg.data.history || []).slice(-MAX_HIST));
          setReceipts(msg.data.receipts || []);
          setLedger(msg.data.ledger || null);
        } else if (msg.type === "receipt") {
          upsertReceipt(msg.data as Receipt);
        } else if (msg.type === "ledger") {
          setLedgerEvents((e) => [msg.data as LedgerEntry, ...e].slice(0, 300));
        }
      };
    };
    connect();
    return () => {
      stop = true;
      if (retry) window.clearTimeout(retry);
      ws?.close();
    };
  }, []);

  return { connected, tick, history, receipts, ledgerEvents, ledger: tick?.ledger ?? ledger, upsertReceipt };
}

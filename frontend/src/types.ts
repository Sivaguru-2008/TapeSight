export type ActionKey = "SMART_MAKER_LIMIT" | "AUTO_SLICED_EXECUTION" | "INSTANT_MARKET_FILL" | "PROTECTIVE_PAUSE";

export const ACTION_LABEL: Record<string, string> = {
  SMART_MAKER_LIMIT: "Smart Maker Limit",
  AUTO_SLICED_EXECUTION: "Auto-Sliced Orders",
  INSTANT_MARKET_FILL: "Instant Market Fill",
  PROTECTIVE_PAUSE: "Protective Pause (Veto)",
  MAKER: "Smart Maker Limit",
  SLICE: "Auto-Sliced Orders",
  MARKET: "Instant Market Fill",
  PAUSE: "Protective Pause (Veto)",
};

export const ACTION_COLOR: Record<string, string> = {
  SMART_MAKER_LIMIT: "#059669",
  AUTO_SLICED_EXECUTION: "#0284C7",
  INSTANT_MARKET_FILL: "#D97706",
  PROTECTIVE_PAUSE: "#DC2626",
};

export const ACTION_TINT: Record<string, string> = {
  SMART_MAKER_LIMIT: "#ECFDF5",
  AUTO_SLICED_EXECUTION: "#F0F9FF",
  INSTANT_MARKET_FILL: "#FFFBEB",
  PROTECTIVE_PAUSE: "#FEF2F2",
};

export const ARCHETYPE_LABEL: Record<string, string> = {
  MEAN_REVERSION: "Mean-Reversion",
  SWING_TREND: "Swing Trend",
  BREAKOUT_MOMENTUM: "Breakout Momentum",
  OPTIONS_INCOME: "Options Income",
};

export const GUARD_LABEL: Record<string, string> = {
  IDEMPOTENCY: "Idempotency Guard",
  IDEMPOTENCY_EXIT_SUPPRESS: "Duplicate Exit Suppressed",
  POSITION_SYNC: "Position-Sync Guard",
  FEED_LAG: "Feed-Lag Guard",
};

export const STATUS_LABEL: Record<string, string> = {
  DECIDED: "Decided",
  EXECUTING: "Executing",
  FILLED: "Filled",
  HELD: "Held · Awaiting Trader",
  KEPT_PAUSED: "Kept Paused",
  OVERRIDDEN: "Overridden by Trader",
  BLOCKED: "Blocked",
};

export interface MarketSnap {
  symbol: string;
  contract_type: string;
  mid: number;
  best_bid: number | null;
  best_ask: number | null;
  spread_bps: number;
  depth_ratio: number;
  depth5: number;
  ofi: number;
  vpin: number | null;
  basis_bps: number;
  iv: number;
  iv_jump: number;
  greeks: Record<string, number>;
  mark_price: number;
  last_price: number;
  spot_price?: number;
  funding_rate?: number;
  turnover_usd?: number;
  mark_change_24h?: number;
  oi_value_usd?: number;
  vol_bps_per_sec: number;
  age_ms: number;
  book: { bids: [number, number][]; asks: [number, number][] };
  tick: number;
  source: string;
}

export interface RegimeSnap {
  p_shift: number;
  p_shift_instant: number;
  p_raw: number;
  s_stress: number;
  map_run_length: number;
  x: number[];
}

export interface ACISnap {
  alpha_t: number;
  q_conf: number;
  warmup_progress: number;
  coverage: number | null;
  n_probes: number;
  bound_buy_40: number;
  bound_sell_40: number;
}

export interface HistPoint {
  tick: number;
  t: number;
  mid: number;
  p_shift: number;
  aci_bound: number;
  spread_bps: number;
  depth_ratio: number;
  ofi: number;
}

export interface LedgerSummary {
  maker_fees_saved_usd: number;
  maker_fees_saved_bps_avg: number;
  spread_impact_saved_usd: number;
  spread_impact_saved_bps_avg: number;
  net_veto_impact_usd: number;
  avoided_losses_usd: number;
  missed_winners_usd: number;
  blocked_notional_usd: number;
  blocked_count: number;
  executed: number;
  timeouts: number;
  vetoes_audited: number;
  pending_vetoes: number;
  total_saved_usd: number;
  standard_bot_cost_usd: number;
  tapesight_cost_usd: number;
  cum_alpha?: { n: number; usd: number; bps: number; standard_bot_cost_usd: number; tapesight_cost_usd: number }[];
}

export interface DeltaBridgeSnap {
  authenticated: boolean;
  env: string;
  heartbeat_ok: boolean | null;
  live_orders: number;
}

export interface TickPayload {
  market: MarketSnap;
  regime: RegimeSnap;
  aci: ACISnap;
  history: HistPoint[];
  scenario: string;
  scenario_label: string;
  source: string;
  mode: string;
  active_symbol: string;
  available_symbols?: string[];
  live_option_symbol?: string | null;
  active_archetype: string;
  edge_bps: number;
  p99_latency_ms: number;
  decisions: number;
  fill_model_brier: number | null;
  held_count?: number;
  exchange_positions?: Record<string, number>;
  delta_bridge?: DeltaBridgeSnap;
  ledger: LedgerSummary;
  server_time: number;
}

export interface Receipt {
  id: number;
  action: ActionKey;
  action_label: string;
  reason: string;
  latency_ms: number;
  symbol: string;
  side: "buy" | "sell";
  qty: number;
  is_exit: boolean;
  archetype: string;
  archetype_label: string;
  webhook_id: string | null;
  p_shift: number;
  c_conf_bps: number;
  c_book_bps: number;
  edge_bps: number;
  depth_change_pct: number;
  ofi: number;
  ofi_against: number;
  spread_bps: number;
  p_fill: number | null;
  slice_saving_bps: number | null;
  utilities: Record<string, number>;
  mid: number;
  guard: string | null;
  status: string;
  created_ms: number;
  mode?: string;
  source?: string;
  limit_price?: number;
  slices?: number[];
  fill?: { avg_price: number; maker_qty: number; taker_qty: number; fee_bps: number; timed_out: boolean };
}

export interface PreviewReceipt extends Receipt {
  notional_usd: number;
  maker_fee_bps: number;
  taker_fee_bps: number;
  exchange_position: number;
}

export interface LedgerEntry {
  kind: "EXECUTION" | "BLOCKED" | "VETO_AUDIT";
  receipt_id: number;
  symbol: string;
  side: string;
  qty: number;
  action?: string;
  action_label?: string;
  is_exit?: boolean;
  avg_price?: number;
  arrival_mid?: number;
  fee_bps?: number;
  slippage_bps?: number;
  baseline_cost_bps?: number;
  actual_cost_bps?: number;
  fee_saved_bps?: number;
  impact_saved_bps?: number;
  net_saved_bps?: number;
  net_saved_usd?: number;
  notional_usd: number;
  timed_out?: boolean;
  overridden?: boolean;
  guard?: string;
  hypothetical_pnl_bps?: number;
  hypothetical_pnl_usd?: number;
  verdict?: string;
  created_ms: number;
}

export interface Profile {
  name: string;
  label: string;
  mu_edge_bps: number;
  lambda_decay: number;
  tau_chase_sec: number;
  cascade_sensitive: boolean;
  shift_thresh: number;
  fail_open: boolean;
}

export interface SystemResult {
  label: string;
  net_pnl_bps: number;
  net_pnl_usd: number;
  sharpe_ratio: number;
  max_drawdown_bps: number;
  total_fees_bps: number;
  avg_fee_bps_round_trip: number;
  avg_slippage_bps: number;
  trades_executed: number;
  entries_paused: number;
  avoided_losers: number;
  missed_winners: number;
  exit_completion_pct: number;
  maker_entry_fills: number;
  maker_timeouts: number;
  equity_curve: number[];
  actions: Record<string, number>;
}

export interface BenchmarkResult {
  suite: string;
  n_trades: number;
  qty_lots: number;
  notional_usd_per_trade: number;
  fees: { maker_bps: number; taker_bps: number; taker_round_trip_bps: number };
  systems: Record<string, SystemResult>;
  by_regime: Record<string, Record<string, number>>;
  aci_empirical_coverage_pct: number | null;
  aci_target_pct: number;
  decision_latency_p99_ms: number;
  profitability_first_verdict: "PASS" | "FAIL";
  beats_b3: boolean;
}

export interface LiveOrderLogEntry {
  ts_ms: number;
  receipt_id?: number | null;
  symbol?: string;
  side?: string;
  qty?: number;
  order_type: string;
  limit_price?: number | null;
  post_only?: boolean;
  reduce_only?: boolean;
  delta_order_id?: number | null;
  status_code?: number;
  ok?: boolean;
  error?: unknown;
  response?: Record<string, unknown>;
}

export interface DeltaStatusResponse {
  authenticated: boolean;
  env: string;
  heartbeat_ok: boolean | null;
  live_log: LiveOrderLogEntry[];
  exchange_positions: Record<string, number>;
  wallet?: Array<Record<string, unknown>>;
  positions?: Array<Record<string, unknown>>;
  refresh_error?: string;
}

export const fmt = (v: number | null | undefined, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? "—" : v.toFixed(d));
export const usd = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "—" : `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}`);
export const compactUsd = (v: number | null | undefined) => {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  return `${sign}$${a.toFixed(0)}`;
};

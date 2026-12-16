# TapeSight — Giving Blind Automated Bots Real-Time Order-Book Sight

**Strategy-Aware Smart Execution & Market-Regime Controller** for Delta Exchange AlgoHub
(Trading Bot / TradingView webhooks + APIs). Delta Exchange × Techfest IIT Bombay Algo Trading Innovation Challenge, Round 2.

TapeSight sits between a trader's bot and Delta Exchange. It never generates signals. It decides **how** each incoming
order is executed. Each decision takes well under 1 ms on CPU (p99 ≈ 0.3 ms measured, against a 15 ms budget) and has
four possible outcomes:

| Action | When |
|---|---|
| **Smart Maker Limit** | Routine trades: `post_only` at touch, chase timeout → market fallback (saves 3.54 bps fee + half-spread) |
| **Auto-Sliced Orders** | Large orders in thin books (avoid walking L2 levels) |
| **Instant Market Fill** | Fast-decaying breakouts and **all exits** |
| **Protective Pause (Veto)** | Blocks **new entries only** during toxic cascades, duplicate webhooks or position desync. Each pause produces a Pre-Trade Receipt with a 1-click **Human Override** |

Under the hood:
- **β-BOCPD**: Knoblauch–Jewson–Damoulas β-divergence robust changepoint detection over [spread, |OFI|, depth].
- **Shadow-Probe ACI**: Gibbs–Candès adaptive conformal slippage bound, using virtual 25-lot buy/sell probes.
- **Online fill-probability model**, then an **expected-net-utility controller** with a hard **Exit-Safety Rule**.

## Quick start (2 terminals)

```powershell
# Terminal 1 — backend (Python 3.11+)
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

```powershell
# Terminal 2 — frontend (Node 18+)
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**.

- By default (`TAPESIGHT_SOURCE=auto`) the backend streams the **live Delta India public WebSocket** (`l2_orderbook`, `v2/ticker`, `all_trades`). No API key is needed.
- If the network is down, it falls back automatically to the built-in deterministic **OFFLINE REPLAY** engine, and the header badge shows which source is active.
- Clicking any Judge scenario or trigger switches to the replay tape.

Copy `.env.example` to `.env` to change region, fees, mode or to add Delta Testnet keys.

## Verification

```powershell
cd backend; python -m pytest tests -q        # 11 tests incl. all 6 backend gates
```

```powershell
cd frontend; npm run build                   # tsc + vite, zero TypeScript errors
```

| Gate | Test |
|---|---|
| 1. 0 exit vetoes in 200 random extreme states | `test_safety_invariants.py::test_zero_exit_vetoes` |
| 2. Idempotency + 2.5 s stale-feed fail-open/closed | `test_safety_invariants.py::test_idempotency_and_stale_failsafe` |
| 3. 12σ spike → p_shift < 0.55; 6-tick crash → > 0.75 | `test_quant_math.py::test_beta_bocpd_outlier_robustness` |
| 4. ACI coverage in [83 %, 97 %] over 300 non-stationary probes | `test_quant_math.py::test_shadow_aci_coverage` |
| 5. p99 `evaluate_order` < 15 ms over 500 calls | `test_benchmark_and_latency.py::test_decision_latency_under_15ms` |
| 6. Beats B0 (PnL & Sharpe) on Mean-Rev, beats B3 on Breakout | `test_benchmark_and_latency.py::test_5way_benchmark_profitability_gate` |
| 7. Clean frontend build | `npm run build` |
| + Full API flow (triggers, override, ledger, WS) | `test_api_integration.py` |

Current benchmark output (deterministic seed, 120 trades × 40 lots, India fees). Every value is computed from the L2 replay; none are hard-coded:

| Suite | B0 Standard | B1 Spread Cap | B2 Always-Limit | B3 Binary Veto | **TapeSight** |
|---|---:|---:|---:|---:|---:|
| Mean-Reversion net bps / Sharpe | −2592 / −5.42 | −1359 / −3.86 | −205 / −0.47 | 271 / 2.32 | **417 / 2.38** |
| Momentum Breakout net bps / Sharpe | 1833 / 4.56 | 885 / 2.81 | 141 / 1.18 | 558 / 3.87 | **2198 / 6.38** |

In both suites TapeSight completes 100 % of exits, and empirical ACI coverage is ≈ 89.8 % against a 90 % target.

There is one honest weak spot: in *calm* Mean-Reversion segments, the naive always-limit bot (B2) earns more than TapeSight. B2 posts passively in every regime and so wins in calm markets, but it loses heavily in crashes and breakouts.

## 90-second judge demo script

1. **(0–10 s) Live sight.** Show the header badge `LIVE DELTA WS`: the real Delta L2 book, `age_ms`, and p99 latency of about 0.3 ms. *"Every number here is computed from the tape: no LLM, no GPU."*
2. **(10–25 s) Routine Entry.** Click **Routine Entry (Buy 40)**. TapeSight switches to the replay tape in Calm. The receipt shows **Smart Maker Limit** with about 95 % fill odds. The split view starts accumulating *Standard Bot vs TapeSight* cost.
3. **(25–45 s) Crash + Toxic Entry.** A 20 s Sunday flash crash is injected. The β-BOCPD chart spikes above 90 % and depth drops about 65 %. A Mean-Rev **Buy 40** gets **PROTECTIVE PAUSE (ENTRY)** with **Keep Paused ✓ / Human Override**. Click **Human Override**: it executes and the badge flips to `OVERRIDDEN BY TRADER`.
4. **(45–55 s) Crash Stop-Loss Exit.** The **Sell 40 reduce-only** goes out immediately. The receipt reads "EXIT-SAFETY RULE: never paused".
5. **(55–65 s) Breakout Urgent Entry.** Under the Breakout profile, **Instant Market Fill** is chosen. *"We don't block winning breakouts: no abstention paradox."*
6. **(65–75 s) Duplicate Webhook + Stale Feed.** The second identical `webhook_id` is blocked by the Idempotency Guard. Freezing the feed for 2.5 s produces the Fail-Closed pause (`age_ms > 2000`).
7. **(75–90 s) Proof.** On the **5-Way Benchmark** tab, click Run. Show the equity curves, the fee-drag bars, ACI coverage, 100 % exit completion, and the green **PROFITABILITY-FIRST GATE: PASSED**. Then open the **Savings Ledger** tab for the 4 pillars and the trade-by-trade audit (chase timeouts are highlighted in rose).

## Architecture

```
TradingView / Python bot ──POST /api/webhook──► SafetyGuards (idempotency · position sync · 2 s feed lag)
Delta public WS (live) ─┐                                  │
ReplayEngine (offline) ─┴► MarketHub ─► L2Book · OFI · VPIN · basis · options(IV, Greeks, underlying OFI)
                                         │
                          β-BOCPD p_shift ┤ Shadow-Probe ACI bound ┤ fill-prob model
                                         ▼
                         ExecutionController (4-action net utility + Exit-Safety Rule)  → Receipt (SQLite)
                                         ▼
          Router: Maker chaser / Slicer / Market / Hold queue + Human Override  → paper sim | signed Delta REST
                                         ▼
                         4-Pillar Savings Ledger + Horizon Veto Auditor  → /ws/live → React terminal
```

## Modelling notes (assumptions to know)

- **Fees.** Delta India perps incl. 18 % GST: 2.36 / 5.90 bps. Options: `min(notional × 0.02 % × 1.18, 3.5 % × premium)`. Option costs are converted from premium-bps into bps of underlying notional, the unit Delta charges option fees in.
- **Paper fills.** The paper fill simulator joins the back of the visible queue. A resting order fills only after opposing prints exhaust the queue ahead of it, or the market trades through or crosses its price.
- **Regime-break latch.** The β-BOCPD regime-break score has a stress latch. A detected break is held while the stress vector stays elevated, so a crash is not "forgotten" once the new run length grows past 6 ticks. The latch releases quickly when stress normalises.
- **Option probes.** Option shadow probes measure *delta-hedged* adverse drift.
- **Benchmark alpha path.** In the benchmark, signal alpha follows each archetype's exp(−λt) decay, and the holding period is time-compressed to 20 s.
- **Live API mode.** Signed `POST /v2/orders` (plus Deadman's Switch heartbeat) are sent only when mode is `live` and keys were verified via the Setup tab. Keys are held in memory only.

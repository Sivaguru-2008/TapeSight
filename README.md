# TapeSight — Smart Execution & Market-Regime Controller for Delta Exchange

**Live Web App:** **https://tapesight-delta-production.up.railway.app**  
**Code Repository:** **https://github.com/Sivaguru-2008/TapeSight**

**TapeSight** sits between your automated trading bot (TradingView webhooks or Python scripts) and **Delta Exchange**.  
It never generates trade signals—instead, it reads the live Level-2 order book in real time and decides **how** each order should execute (or when a risky entry should be paused) in **under 1 ms on CPU** (`p99 ≈ 0.3 ms`).

---

## Quick Start (After Downloading / Cloning)

**Prerequisites:** Python 3.11+ and Node.js 18+.  
**No Delta API key is required** to run live order-book sight, simulations, benchmarks, or Paper trading (`TAPESIGHT_SOURCE=auto` connects automatically to Delta Exchange's public WebSocket and falls back to the built-in Replay Engine if offline).

### Option A — Single-Server Run (Recommended)
`frontend/dist/` is included pre-built in this repository, so you can start the backend directly (or rebuild the frontend first with `npm install && npm run build`):
```bash
# Optional: rebuild frontend bundle
cd frontend
npm install
npm run build

# Install backend dependencies and start the app
cd ../backend
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```
Open **http://localhost:8000** in your browser.

### Option B — Development Mode (2 Terminals, Hot Reload)
```bash
# Terminal 1 — Backend API & WebSocket (:8000)
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# Terminal 2 — Vite React UI (:5173)
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173**.

*(Optional)* Copy `.env.example` to `.env` to change Delta region (`india` / `global`), fee schedule (`india_gst` / `global`), default execution mode (`shadow` / `paper` / `live`), or Delta API keys.

---

## Complete Feature Walkthrough (Tab by Tab)

Click **`Guide`** in the top-right corner of the app at any time for an interactive in-app cheat sheet.

### Top Bar Controls (Always Available)
- **Contract Selector (`BTCUSD`, `ETHUSD`, `SOLUSD`, Live BTC Option `C-BTC-...`):** Switches the live Delta WebSocket view between perpetual futures and an auto-discovered live ATM BTC call option (or `BTC-95000-C` in Replay mode).
- **Execution Mode (`Shadow` | `Paper` | `Live API`):**
  - **Shadow:** Computes AI decisions and Pre-Trade Receipts without simulating or sending orders.
  - **Paper:** Runs fills through a conservative L2 queue-depletion simulator (joins back of visible queue; fills only when opposing trades consume the queue or cross the limit price).
  - **Live API:** Transmits HMAC-SHA256 signed orders via Delta REST (`POST /v2/orders`) once API keys are verified in **Setup & API**.
- **Feed Toggle (`Live Delta WS` / `Replay Tape`):** Click to switch between real-time Delta Exchange market data and the deterministic multi-regime Replay Engine.

---

### Tab 1 · Live Execution (Main Cockpit)

1. **Top 3-Step Journey Bar:** Shows at a glance: `(1) Bot Signal` → `(2) What TapeSight Detects` → `(3) Decision Taken` with plain-English reasoning.
2. **Simulate Bot Order Ticket (Left):**
   - Change **Contract**, **Buy / Sell**, **Entry / Exit**, **Strategy Profile** (`Mean-Reversion`, `Swing Trend`, `Breakout Momentum`, `Options Income`), **Order Size** (`1–400` lots), and **Expected Profit** (`2–65 bps`).
   - **Live Pre-Flight Preview:** As you move any slider, TapeSight calls `POST /api/evaluate_preview` and shows what it *would* decide (`Smart Maker Limit`, `Auto-Sliced Orders`, `Instant Market Fill`, or `Protective Pause`) before you click **Send**.
   - **Advanced Guard Tests:** Expand to inject a reused `webhook_id` (tests Idempotency Guard) or mismatched `bot_position` (tests Position-Sync Guard).
3. **Delta Order Book (Bottom-Left):** Live top-7 bids and asks with depth bars, bid/ask balance bar, and live spread in bps.
4. **Market Health & AI Charts (Center):**
   - **4 Market Tiles:** `Mid Price`, `Bid–Ask Spread`, `Order Flow (OFI)` (or `Implied Vol` for options), and `Book Depth` vs baseline.
   - **Crash & Regime-Break Probability (`β-BOCPD`):** Plots changepoint probability (`0–100%`) against the `72%` veto threshold.
   - **Expected Slippage vs Strategy Profit (`Shadow-Probe ACI`):** Plots the 90% conformal slippage upper bound against your strategy's green **Strategy Edge** line. When slippage exceeds edge, new entries are paused.
5. **Test Market Scenarios & Judge Triggers (Bottom-Center):**
   - **5 Replay Scenarios:** `Calm`, `Thin Book`, `Flash Crash`, `Breakout`, `Options Spike`.
   - **6 One-Click Triggers:**
     - `Routine Entry (Buy 40)` → routes passively via **Smart Maker Limit**.
     - `Crash + Toxic Entry` → injects a 20 s flash crash and holds the risky entry with **Protective Pause (Veto)**.
     - `Breakout Urgent Entry` → routes immediately via **Instant Market Fill** (fast-decaying alpha).
     - `Crash Stop-Loss Exit` → proves the **Exit-Safety Rule** (exits are never paused).
     - `Duplicate Webhook` → second copy of the same `webhook_id` is blocked by the **Idempotency Guard**.
     - `Stale Feed (2.5s)` → pauses entries when feed age exceeds `2000 ms` (**Feed-Lag Guard**).
   - **Execution Cost Comparison:** Live split bar comparing `Standard Blind Bot (Always Taker)` vs `TapeSight Smart Routing`.
6. **Decision Receipts (Right):**
   - Every evaluated order produces a receipt showing the decision, plain-English explanation, crash risk, slippage vs edge, net-utility score bars for each action, and fill price/fee.
   - Held vetoes show **Keep Paused** and **Human Override** buttons (1-click immediate override).

---

### Tab 2 · Savings Ledger
Tracks TapeSight's realized execution savings across **4 Pillars**:
1. **Maker Fees Saved:** Difference between taker fee baseline (`5.90 bps` India / `5.00 bps` Global) and realized blended fee (`2.36 bps` maker).
2. **Spread & Impact Saved:** Arrival L2 book-walk cost minus realized fill slippage.
3. **Net Veto Impact:** Horizon audit (+120 ticks after each pause) tracking `avoided losses − missed winners`.
4. **Glitches Blocked:** Notional volume prevented by Duplicate Webhook and Position-Sync guards.

Includes a cumulative USD alpha chart, routing distribution breakdown, filterable audit table, **Export CSV**, and **Reset Session**.

---

### Tab 3 · Benchmark (5-Way Walk-Forward Proof)
Runs 120 chronological trades across `Calm`, `Thin Book`, `Flash Crash`, and `Breakout` segments comparing 5 systems on identical signals and L2 ticks:
- **B0:** Standard Blind Market Bot (`100%` taker)
- **B1:** Static Spread Cap (veto if spread > `15 bps`)
- **B2:** Naive Always-Limit (`15 s` post-only with market fallback)
- **B3:** Binary Veto-Only (veto if `p_shift > 0.70`)
- **TapeSight:** 4-action strategy-aware utility controller + Exit-Safety Rule

Click **Run Selected Suite** (`15m Mean-Reversion` or `5m Momentum Breakout`) or **Run Both Suites** to see equity curves, fee/slippage drag, ACI empirical coverage (~90% target), 100% exit completion, regime heatmap, and the **Profitability Gate** verdict.

---

### Tab 4 · Delta Impact
Shows why TapeSight benefits **Delta Exchange**:
- Higher algo-trader retention (surviving crashes instead of blowing up)
- Deeper passive maker liquidity (`post_only` quotes at the touch)
- Preserved breakout volume (avoids Binary Veto's abstention paradox)
- Zero exchange infrastructure required

Includes an interactive **Delta Exchange Scale Simulator** calibrated to the live benchmark results.

---

### Tab 5 · Setup & API
1. **Connect TradingView or Bot Webhook:** Copy the `POST /api/webhook` URL and TradingView Pine/JSON alert template, or click **Send Test Webhook** directly.
2. **Strategy Risk Profiles:** Tune `Expected Strategy Edge`, `Max Maker Chase Timeout`, `Alpha Decay λ`, `Crash Veto Threshold`, `Cascade Veto`, and `Fail-Open / Fail-Closed` per strategy.
3. **Execution Mode & Delta API Keys:** Switch fee schedules (`India 2.36/5.90 bps` vs `Global 2.00/5.00 bps`), enter Delta Testnet or Mainnet keys (`kept in memory only`), click **Verify Keys & Arm Deadman's Switch**, and inspect live REST order responses (`POST /v2/orders`, `DELETE /v2/orders`) in the **Delta Exchange Live REST Order Bridge** table.

---

## Key API Endpoints

| Method & Path | Purpose |
|---|---|
| `GET /api/state` | Full current snapshot, history buffer, and recent receipts |
| `GET /api/config` · `PUT /api/config` | Read/update mode, fee schedule, active symbol, archetype, data source, and profile sliders |
| `POST /api/evaluate_preview` | Non-mutating AI pre-flight preview for interactive UIs or dry runs |
| `POST /api/webhook` | Submit a bot / TradingView order through safety guards + AI router |
| `POST /api/receipts/{id}/override` · `/keep` | Human-in-the-loop override or confirm pause on held vetoes |
| `GET /api/ledger` · `POST /api/ledger/reset` | 4-pillar savings ledger summary, entries, and reset |
| `POST /api/benchmark/run` · `GET /api/benchmark/{suite}` | Run or retrieve 5-way walk-forward benchmark |
| `POST /api/delta/test` · `GET /api/delta/status` | Verify Delta API keys, arm Deadman's Switch, inspect wallet/positions & REST order log |
| `WS /ws/live` | Real-time 8 Hz market, regime, ACI, receipt, and ledger stream |

---

## Project Structure & Verification Tests

```
backend/
  app/
    main.py              # FastAPI app, REST endpoints, /ws/live hub, static UI serving
    engine.py            # Wires live WS / ReplayEngine, MarketHub, and Router
    market_hub.py        # Unified Delta schema parser (l2_orderbook, v2/ticker, all_trades)
    delta/               # DeltaRESTClient, DeltaWSClient, multi-regime ReplayEngine
    microstructure/      # L2Book, OFI, VPIN, Mark-Last basis, Options Greeks & IV features
    quant/               # BetaBOCPD, ShadowACI, FillProbModel, ExecutionController
    execution/           # SafetyGuards, paper queue simulator, Router, 4-pillar ExecutionLedger
    benchmark/runner.py  # Deterministic 5-way walk-forward benchmark
  tests/                 # 11 pytest verification gates
frontend/
  src/
    components/          # Clean React + Tailwind + Recharts UI across 5 tabs + Feature Guide
```

Run the full verification suite:
```bash
cd backend && python -m pytest tests -v    # 11 tests covering safety invariants, math, latency & benchmarks
cd frontend && npm run build              # TypeScript check + Vite production bundle
```

---

## Public Cloud Deployment (24/7 URL)

The live instance runs on Railway at **https://tapesight-delta-production.up.railway.app** and auto-deploys from `main`.  
The repository also includes [Dockerfile](Dockerfile) and [render.yaml](render.yaml) configured to serve both the UI and API/WebSocket on a single port (`$PORT`, default `8000`):

- **Railway:** Connect `https://github.com/Sivaguru-2008/TapeSight` (`main` branch); health check `/api/health`.
- **Render (Free Web Service):** Connect `https://github.com/Sivaguru-2008/TapeSight` in Render → *New Blueprint* (uses `render.yaml`) or *New Web Service (Docker)*. Health check: `/api/health`.
- **Docker:** `docker build -t tapesight . && docker run -p 8000:8000 tapesight`

### Delta Exchange Deployment Fixes Applied
- **Keyless Public Data (Works on Any Cloud Region):** All market-data streams and lookups (`wss://socket.india.delta.exchange`, `GET /v2/tickers`, `GET /v2/products`) explicitly omit API keys and signatures (`auth=False`), avoiding Delta IP-whitelist blocks on Railway/cloud hosts.
- **Static Indian IP for Private Mainnet Keys:** Authenticated orders/balances (`POST /v2/orders`, `GET /v2/wallet/balances`) send HMAC-SHA256 headers and require an Indian static IP whitelist on Delta Mainnet (or Delta Testnet / local Paper Sim without keys).


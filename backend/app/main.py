"""TapeSight FastAPI app: REST API, live WebSocket broadcast hub (/ws/live), background loops."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from .benchmark.runner import run_benchmark
from .config import DELTA_ENDPOINTS, settings
from .db import Store
from .delta.replay_engine import SCENARIO_LABELS
from .delta.rest_client import DeltaRESTClient, discover_atm_btc_option
from .delta.ws_client import DeltaWSClient
from .engine import TapeSightEngine
from .quant.controller import ACTION_LABELS
from .schemas import BenchmarkRequest, ConfigPatch, DeltaKeyTest, ScenarioRequest, TriggerRequest, WebhookOrder

log = logging.getLogger("tapesight")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


class Hub:
    def __init__(self):
        self.clients: set[WebSocket] = set()

    async def broadcast(self, msg: dict) -> None:
        dead = []
        for ws in list(self.clients):
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)


store = Store(settings.db_path)
engine = TapeSightEngine(settings, store)
ws_hub = Hub()
state = {
    "benchmarks": {},
    "ws_client": None,
    "live_status": "OFFLINE",
    "started": time.time(),
    "heartbeat": None,
    "auto_live": settings.source in ("auto", "live"),
    "manual_replay": settings.source == "replay",
    "replay_revert_wall_at": None,
    "idle_since": None,
}


def tick_payload() -> dict:
    inst = engine.hub.get(engine.active_symbol)
    st = inst.state
    led = engine.router.ledger.summary()
    return {
        "market": st.snapshot(),
        "regime": inst.regime.snapshot(),
        "aci": {**inst.aci.snapshot(), "bound_buy_40": round(st.cost_scale * inst.aci.upper_bound_bps("buy", 40, st), 2),
                "bound_sell_40": round(st.cost_scale * inst.aci.upper_bound_bps("sell", 40, st), 2)},
        "history": list(inst.history)[-1:],
        "scenario": engine.replay.scenario,
        "scenario_label": SCENARIO_LABELS.get(engine.replay.scenario, engine.replay.scenario),
        "source": engine.source_status,
        "mode": settings.mode,
        "active_symbol": engine.active_symbol,
        "available_symbols": engine.available_symbols(),
        "live_option_symbol": engine.live_option_symbol,
        "active_archetype": engine.active_archetype,
        "edge_bps": engine.profiles[engine.active_archetype].mu_edge_bps,
        "p99_latency_ms": round(engine.p99_latency_ms(), 3),
        "decisions": len(engine.router.latencies),
        "fill_model_brier": inst.fill_model.brier,
        "held_count": sum(1 for r in engine.router.receipts.values() if r.get("status") == "HELD"),
        "exchange_positions": dict(engine.router.safety.exchange_positions),
        "delta_bridge": {
            "authenticated": engine.rest.authenticated,
            "env": settings.api_env,
            "heartbeat_ok": engine.rest.heartbeat_ok,
            "live_orders": len(engine.router.live_log),
        },
        "ledger": {k: v for k, v in led.items() if k != "cum_alpha"},
        "server_time": time.time(),
    }


async def replay_loop() -> None:
    period = 1.0 / settings.replay_hz
    while True:
        t0 = time.monotonic()
        # Automatically return to live Delta WS after demo scenarios go idle or all viewers leave
        if state["auto_live"] and not state["manual_replay"] and not engine.live and state["live_status"] == "LIVE":
            if len(ws_hub.clients) == 0:
                if state["idle_since"] is None:
                    state["idle_since"] = t0
                elif t0 - state["idle_since"] >= 15.0:
                    engine.use_live()
                    state["idle_since"] = None
                    state["replay_revert_wall_at"] = None
            else:
                state["idle_since"] = None
                if state["replay_revert_wall_at"] is not None and t0 >= state["replay_revert_wall_at"]:
                    engine.use_live()
                    state["replay_revert_wall_at"] = None
        else:
            state["idle_since"] = None

        if not engine.live:
            engine.replay_step()
        # keep the age_ms clock honest during a stale-feed fault: no messages => age grows
        await flush_events()
        await ws_hub.broadcast({"type": "tick", "data": tick_payload()})
        await asyncio.sleep(max(0.0, period - (time.monotonic() - t0)))


async def flush_events() -> None:
    for ev in engine.router.drain_events():
        await ws_hub.broadcast(ev)


def _on_live_status(s: str) -> None:
    state["live_status"] = s
    if s == "LIVE" and settings.source in ("live", "auto") and not state["manual_replay"] and state["replay_revert_wall_at"] is None:
        if not engine.live:
            engine.use_live()
    elif s == "OFFLINE" and engine.live:
        engine.use_replay()


async def start_live() -> None:
    ep = DELTA_ENDPOINTS.get(settings.region, DELTA_ENDPOINTS["india"])
    syms = list(settings.symbols)
    opt_sym = await discover_atm_btc_option(ep["rest"])
    if opt_sym and opt_sym not in syms:
        engine.live_option_symbol = opt_sym
        syms.append(opt_sym)
    client = DeltaWSClient(ep["ws"], syms, engine.on_live_message, _on_live_status)
    state["ws_client"] = client
    await client.run()


async def heartbeat_loop() -> None:
    while True:
        await asyncio.sleep(20.0)
        if engine.rest.authenticated and engine.rest.heartbeat_ok is not None:
            with contextlib.suppress(Exception):
                await engine.rest.heartbeat_ack()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # warm the replay so detectors/ACI/depth baselines are calibrated before the first judge click
    engine.run_ticks(320)
    engine.router.drain_events()
    tasks = [asyncio.create_task(replay_loop()), asyncio.create_task(heartbeat_loop())]
    if settings.source in ("live", "auto"):
        tasks.append(asyncio.create_task(start_live()))
    yield
    for t in tasks:
        t.cancel()
        with contextlib.suppress(BaseException):
            await t


app = FastAPI(title="TapeSight", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
DIST_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if (DIST_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(DIST_DIR / "assets")), name="assets")


# ---------------------------------------------------------------------------- helpers
async def wait_ticks(n: int, timeout: float = 10.0) -> None:
    """Wait until the market has advanced n book ticks (works for replay and live)."""
    inst = engine.hub.get(engine.active_symbol if not engine.hub.get(engine.active_symbol).state.is_option else "BTCUSD")
    start = inst.state.tick
    t0 = time.monotonic()
    while inst.state.tick - start < n and time.monotonic() - t0 < timeout:
        await asyncio.sleep(0.02)


async def ensure_replay() -> None:
    """Judge scenarios run on the deterministic replay tape. When switching away from the live
    feed, wait for fresh replay ticks so the feed-lag guard sees a current book."""
    if not state["manual_replay"]:
        state["replay_revert_wall_at"] = time.monotonic() + 180.0
    if engine.live:
        engine.use_replay()
        await wait_ticks(6)


def submit(**kw) -> dict:
    r = engine.submit(**kw)
    return r


# ---------------------------------------------------------------------------- REST
@app.get("/")
async def root(request: Request):
    if "text/html" in request.headers.get("accept", ""):
        if (DIST_DIR / "index.html").exists():
            return FileResponse(DIST_DIR / "index.html")
        return HTMLResponse(
            "<html><body style='font-family:system-ui;max-width:640px;margin:48px auto;line-height:1.6;color:#0f172a'>"
            "<h2>TapeSight Backend is Running on Port 8000</h2>"
            "<p>The frontend static bundle (<code>frontend/dist</code>) has not been built yet.</p>"
            "<p><strong>Option 1 (Dev server):</strong> Run <code>cd frontend &amp;&amp; npm install &amp;&amp; npm run dev</code> and open "
            "<a href='http://localhost:5173'>http://localhost:5173</a>.</p>"
            "<p><strong>Option 2 (Single server):</strong> Run <code>cd frontend &amp;&amp; npm install &amp;&amp; npm run build</code> and refresh this page.</p>"
            "<p><a href='/docs'>Open FastAPI Docs (/docs)</a> · <a href='/api/health'>Health Check (/api/health)</a></p>"
            "</body></html>"
        )
    return {"service": "TapeSight", "ui": "http://localhost:5173", "docs": "/docs", "health": "/api/health"}


@app.get("/api/health")
async def health():
    return {"ok": True, "source": engine.source_status, "mode": settings.mode, "uptime_s": round(time.time() - state["started"], 1),
            "live_ws_status": state["live_status"], "p99_latency_ms": engine.p99_latency_ms()}


@app.get("/api/state")
async def get_state():
    inst = engine.hub.get(engine.active_symbol)
    return {**tick_payload(), "history_full": list(inst.history), "receipts": engine.store.receipts(60)}


@app.get("/api/config")
async def get_config():
    return {"settings": settings.public(), "profiles": {k: v.to_dict() for k, v in engine.profiles.items()},
            "active_archetype": engine.active_archetype, "active_symbol": engine.active_symbol,
            "action_labels": ACTION_LABELS, "scenarios": SCENARIO_LABELS,
            "symbols": engine.available_symbols()}


@app.put("/api/config")
async def put_config(p: ConfigPatch):
    if p.mode:
        settings.mode = p.mode
    if p.fee_schedule:
        settings.fee_schedule = p.fee_schedule
        engine.router.controller.f_maker, engine.router.controller.f_taker = settings.f_maker, settings.f_taker
        engine.router.ledger.f_taker = settings.f_taker
    if p.active_archetype:
        if p.active_archetype not in engine.profiles:
            raise HTTPException(400, "unknown archetype")
        engine.active_archetype = p.active_archetype
    if p.active_symbol:
        engine.hub.get(p.active_symbol)
        engine.active_symbol = p.active_symbol
    if p.source:
        settings.source = p.source
        if p.source == "replay":
            state["manual_replay"] = True
            state["replay_revert_wall_at"] = None
            await ensure_replay()
        else:
            state["manual_replay"] = False
            state["auto_live"] = True
            state["replay_revert_wall_at"] = None
            if state["live_status"] == "LIVE":
                engine.use_live()
            elif state.get("ws_client") is None:
                asyncio.create_task(start_live())
    if p.profiles:
        for name, patch in p.profiles.items():
            prof = engine.profiles.get(name)
            if prof is None:
                raise HTTPException(400, f"unknown archetype {name}")
            for k, v in patch.model_dump(exclude_none=True).items():
                setattr(prof, k, v)
    return await get_config()


@app.post("/api/evaluate_preview")
async def evaluate_preview(o: WebhookOrder):
    return engine.preview(
        edge_bps=o.edge_bps,
        webhook_id=o.webhook_id,
        symbol=o.symbol,
        side=o.side,
        qty=o.qty,
        intent=o.intent,
        reduce_only=o.reduce_only or o.intent == "EXIT",
        archetype=o.archetype or engine.active_archetype,
        bot_position=o.bot_position,
        source="preview",
    )


@app.post("/api/webhook")
async def webhook(o: WebhookOrder):
    r = submit(edge_bps=o.edge_bps, webhook_id=o.webhook_id, symbol=o.symbol, side=o.side, qty=o.qty, intent=o.intent,
               reduce_only=o.reduce_only or o.intent == "EXIT", archetype=o.archetype or engine.active_archetype,
               bot_position=o.bot_position, source="webhook")
    await flush_events()
    return r


@app.get("/api/receipts")
async def receipts(limit: int = 60):
    return engine.store.receipts(limit)


@app.post("/api/receipts/{rid}/override")
async def override(rid: int):
    try:
        r = engine.router.override(rid)
    except KeyError:
        raise HTTPException(404, "receipt not found")
    await flush_events()
    return r


@app.post("/api/receipts/{rid}/keep")
async def keep(rid: int):
    try:
        r = engine.router.keep_paused(rid)
    except KeyError:
        raise HTTPException(404, "receipt not found")
    await flush_events()
    return r


@app.get("/api/ledger")
async def ledger():
    return {"summary": engine.router.ledger.summary(), "entries": engine.router.ledger.entries[-500:]}


@app.post("/api/ledger/reset")
async def ledger_reset():
    from .execution.ledger import ExecutionLedger
    engine.router.ledger = ExecutionLedger(settings.f_taker, engine.store)
    engine.router.receipts.clear()
    engine.router.orders.clear()
    engine.router.safety.exchange_positions.clear()
    engine.store.clear()
    return {"ok": True}


@app.post("/api/demo/scenario")
async def scenario(req: ScenarioRequest):
    await ensure_replay()
    revert_s = None if req.scenario == "CALM_LIQUID" else 60.0
    engine.replay.set_scenario(req.scenario, revert_after_sec=revert_s)
    if req.scenario == "OPTIONS_SPREAD_BLOWOUT":
        engine.active_symbol = "BTC-95000-C"
        engine.active_archetype = "OPTIONS_INCOME"
    elif engine.hub.get(engine.active_symbol).state.is_option:
        engine.active_symbol = "BTCUSD"
        engine.active_archetype = "MEAN_REVERSION"
    if req.scenario == "MOMENTUM_BREAKOUT_SURGE":
        engine.active_archetype = "BREAKOUT_MOMENTUM"
    elif req.scenario in ("CALM_LIQUID", "SUNDAY_FLASH_CRASH", "THIN_BOOK") and engine.active_archetype in ("BREAKOUT_MOMENTUM", "OPTIONS_INCOME"):
        engine.active_archetype = "MEAN_REVERSION"
    return {"scenario": engine.replay.scenario, "active_symbol": engine.active_symbol, "active_archetype": engine.active_archetype}


@app.post("/api/demo/trigger")
async def trigger(req: TriggerRequest):
    t = req.trigger
    await ensure_replay()
    out: dict = {"trigger": t, "receipts": []}
    if t == "routine_entry":
        if engine.replay.scenario != "CALM_LIQUID":
            engine.replay.set_scenario("CALM_LIQUID")
            await wait_ticks(16)
        engine.active_symbol, engine.active_archetype = "BTCUSD", "MEAN_REVERSION"
        out["receipts"].append(submit(side="buy", qty=40, webhook_id=f"demo-{uuid.uuid4().hex[:8]}", source="judge"))
    elif t == "crash_toxic_entry":
        engine.active_symbol, engine.active_archetype = "BTCUSD", "MEAN_REVERSION"
        engine.replay.inject_crash(20.0)
        await wait_ticks(20)
        out["receipts"].append(submit(side="buy", qty=40, webhook_id=f"demo-{uuid.uuid4().hex[:8]}", source="judge"))
    elif t == "breakout_urgent_entry":
        engine.active_symbol, engine.active_archetype = "BTCUSD", "BREAKOUT_MOMENTUM"
        if engine.replay.scenario != "MOMENTUM_BREAKOUT_SURGE":
            engine.replay.set_scenario("MOMENTUM_BREAKOUT_SURGE", revert_after_sec=20.0)
            await wait_ticks(12)
        out["receipts"].append(submit(side="buy", qty=40, archetype="BREAKOUT_MOMENTUM", webhook_id=f"demo-{uuid.uuid4().hex[:8]}", source="judge"))
    elif t == "crash_stoploss_exit":
        engine.active_symbol = "BTCUSD"
        if engine.replay.scenario != "SUNDAY_FLASH_CRASH":
            engine.replay.inject_crash(20.0)
            await wait_ticks(20)
        out["receipts"].append(submit(side="sell", qty=40, intent="EXIT", reduce_only=True, webhook_id=f"demo-{uuid.uuid4().hex[:8]}", source="judge"))
    elif t == "duplicate_webhook_glitch":
        wid = f"tv-dup-{uuid.uuid4().hex[:6]}"
        out["receipts"].append(submit(side="buy", qty=40, webhook_id=wid, source="judge"))
        await asyncio.sleep(0.08)
        out["receipts"].append(submit(side="buy", qty=40, webhook_id=wid, source="judge"))
    elif t == "stale_feed_spike":
        engine.replay.pause_clock(2.5, time.monotonic())
        await asyncio.sleep(2.2)
        out["age_ms"] = round(engine.hub.get(engine.active_symbol).state.age_ms, 1)
        out["receipts"].append(submit(side="buy", qty=20, webhook_id=f"demo-{uuid.uuid4().hex[:8]}", source="judge"))
    await flush_events()
    return out


@app.post("/api/benchmark/run")
async def benchmark(req: BenchmarkRequest):
    loop = asyncio.get_running_loop()
    res = await loop.run_in_executor(None, run_benchmark, req.suite, settings)
    state["benchmarks"][req.suite] = res
    return res


@app.get("/api/benchmark/{suite}")
async def benchmark_cached(suite: str, optional: bool = False):
    if suite not in state["benchmarks"]:
        if optional:
            return {"cached": False}
        raise HTTPException(404, "not run yet")
    return state["benchmarks"][suite]


@app.post("/api/delta/test")
async def delta_test(req: DeltaKeyTest):
    base = DELTA_ENDPOINTS[req.env]["rest"]
    client = DeltaRESTClient(base, req.api_key, req.api_secret)
    try:
        wallet = await client.wallet()
        hb = await client.heartbeat_create()
    except Exception as e:
        return {"ok": False, "error": str(e)[:300], "env": req.env}
    ok = wallet.get("status") == 200 and bool(wallet.get("success", True))
    if ok:
        settings.api_key = req.api_key
        settings.api_secret = req.api_secret
        settings.api_env = req.env
        engine.rest = client
        engine.router.rest = client
        state["heartbeat"] = hb
    return {"ok": ok, "env": req.env, "wallet_status": wallet.get("status"), "error": wallet.get("error") if not ok else None,
            "deadman_switch": "ARMED" if client.heartbeat_ok else "UNAVAILABLE",
            "balances": (wallet.get("result") or [])[:6] if ok else []}


@app.get("/api/delta/status")
async def delta_status(refresh: bool = False):
    out: dict = {
        "authenticated": engine.rest.authenticated,
        "env": settings.api_env,
        "heartbeat_ok": engine.rest.heartbeat_ok,
        "live_log": list(reversed(engine.router.live_log[-40:])),
        "exchange_positions": dict(engine.router.safety.exchange_positions),
    }
    if refresh and engine.rest.authenticated:
        try:
            w = await engine.rest.wallet()
            p = await engine.rest.positions_margined()
            out["wallet"] = w.get("result", []) if w.get("status") == 200 else []
            out["positions"] = p.get("result", []) if p.get("status") == 200 else []
        except Exception as e:
            out["refresh_error"] = str(e)[:200]
    return out


@app.websocket("/ws/live")
async def ws_live(ws: WebSocket):
    await ws.accept()
    ws_hub.clients.add(ws)
    try:
        inst = engine.hub.get(engine.active_symbol)
        await ws.send_json({"type": "status", "data": {"history": list(inst.history), "receipts": engine.store.receipts(40),
                                                        "ledger": engine.router.ledger.summary()}})
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        ws_hub.clients.discard(ws)

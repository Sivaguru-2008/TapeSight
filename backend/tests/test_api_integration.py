"""Backend integration tests over the real FastAPI app (replay source, in-memory DB)."""
import os

os.environ["TAPESIGHT_SOURCE"] = "replay"
os.environ["TAPESIGHT_DB"] = ":memory:"
os.environ["TAPESIGHT_REPLAY_HZ"] = "40"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


def test_end_to_end_api_flow():
    with TestClient(app) as c:
        assert c.get("/api/health").json()["ok"]
        cfg = c.get("/api/config").json()
        assert cfg["settings"]["fees"]["taker_bps"] == 5.9 and cfg["settings"]["fees"]["maker_bps"] == 2.36

        with c.websocket_connect("/ws/live") as ws:
            first = ws.receive_json()
            assert first["type"] == "status"
            tick = ws.receive_json()
            while tick["type"] != "tick":
                tick = ws.receive_json()
            assert tick["data"]["market"]["book"]["bids"]

        r = c.post("/api/demo/trigger", json={"trigger": "routine_entry"}).json()["receipts"][0]
        assert r["action"] in ("SMART_MAKER_LIMIT", "AUTO_SLICED_EXECUTION", "INSTANT_MARKET_FILL")

        dup = c.post("/api/demo/trigger", json={"trigger": "duplicate_webhook_glitch"}).json()["receipts"]
        assert dup[0]["action"] != "PROTECTIVE_PAUSE" and dup[1]["action"] == "PROTECTIVE_PAUSE" and dup[1]["guard"] == "IDEMPOTENCY"

        crash = c.post("/api/demo/trigger", json={"trigger": "crash_toxic_entry"}).json()["receipts"][0]
        assert crash["action"] == "PROTECTIVE_PAUSE" and crash["status"] == "HELD"

        ex = c.post("/api/demo/trigger", json={"trigger": "crash_stoploss_exit"}).json()["receipts"][0]
        assert ex["action"] != "PROTECTIVE_PAUSE" and ex["is_exit"]

        before = c.get("/api/ledger").json()["summary"]["executed"]
        ov = c.post(f"/api/receipts/{crash['id']}/override").json()
        assert ov["status"] == "OVERRIDDEN" and ov["fill"]["taker_qty"] == 40
        assert c.get("/api/ledger").json()["summary"]["executed"] == before + 1

        brk = c.post("/api/demo/trigger", json={"trigger": "breakout_urgent_entry"}).json()["receipts"][0]
        assert brk["archetype"] == "BREAKOUT_MOMENTUM"

        stale = c.post("/api/demo/trigger", json={"trigger": "stale_feed_spike"}).json()
        assert stale["age_ms"] > 2000 and stale["receipts"][0]["guard"] == "FEED_LAG"

        wh = c.post("/api/webhook", json={"webhook_id": "tv-1", "symbol": "BTCUSD", "side": "SELL", "qty": 5, "intent": "exit"}).json()
        assert wh["is_exit"] and wh["action"] != "PROTECTIVE_PAUSE"
        assert len(c.get("/api/receipts").json()) >= 8

        prev = c.post("/api/evaluate_preview", json={"symbol": "BTCUSD", "side": "buy", "qty": 40, "intent": "ENTRY", "edge_bps": 2.0}).json()
        assert prev["id"] == 0 and prev["action"] == "PROTECTIVE_PAUSE"
        ds = c.get("/api/delta/status").json()
        assert "authenticated" in ds and "live_log" in ds

        from app.delta.rest_client import DeltaRESTClient
        rc = DeltaRESTClient("https://api.india.delta.exchange", "key123", "sec123")
        assert "api-key" not in rc._headers("GET", "/v2/products", "", "", auth=False)
        assert "api-key" in rc._headers("GET", "/v2/wallet/balances", "", "", auth=True)

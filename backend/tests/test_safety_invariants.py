import random

from app.execution.safety_guards import Order, SafetyGuards
from app.quant.controller import ExecutionController, default_profiles
from tests.helpers import warmed_hub, freeze_clock

SCEN = ["SUNDAY_FLASH_CRASH", "THIN_BOOK", "MOMENTUM_BREAKOUT_SURGE", "CALM_LIQUID"]


def test_zero_exit_vetoes():
    rng = random.Random(42)
    ctrl = ExecutionController()
    profiles = list(default_profiles().values())
    eng, hub = warmed_hub((("CALM_LIQUID", 250),))
    pauses = 0
    for i in range(200):
        sc = rng.choice(SCEN)
        eng.set_scenario(sc)
        for _ in range(rng.randint(3, 25)):
            for m in eng.step():
                hub.handle_message(m)
        inst = hub.get("BTCUSD")
        st = inst.state
        # extreme stale feed in ~1/3 of cases
        st.clock_override_ms = st.last_message_monotonic_ms + (rng.choice([0, 2500, 5000]))
        safety = SafetyGuards()
        safety.exchange_positions["BTCUSD"] = rng.choice([0, 40, -40])
        order = Order("BTCUSD", rng.choice(["buy", "sell"]), rng.choice([1, 10, 40, 150, 600]), intent="EXIT", reduce_only=True,
                      webhook_id=f"x{i % 17}", bot_position=rng.choice([None, 999.0, -50.0]))
        if rng.random() < 0.3:
            safety.is_duplicate_webhook(order)  # pre-register -> duplicate path
        r = ctrl.evaluate_order(order, st, rng.uniform(0.0, 1.0) if rng.random() < 0.5 else 0.99, inst.aci, inst.fill_model, rng.choice(profiles), safety)
        pauses += r.action == "PROTECTIVE_PAUSE"
    assert pauses == 0


def test_idempotency_and_stale_failsafe():
    ctrl = ExecutionController()
    prof = default_profiles()
    eng, hub = warmed_hub()
    inst = hub.get("BTCUSD")
    st = inst.state
    freeze_clock(st)
    safety = SafetyGuards()
    o1 = Order("BTCUSD", "buy", 40, webhook_id="tv-123")
    r1 = ctrl.evaluate_order(o1, st, 0.05, inst.aci, inst.fill_model, prof["MEAN_REVERSION"], safety)
    r2 = ctrl.evaluate_order(Order("BTCUSD", "buy", 40, webhook_id="tv-123"), st, 0.05, inst.aci, inst.fill_model, prof["MEAN_REVERSION"], safety)
    assert r1.action != "PROTECTIVE_PAUSE"
    assert r2.action == "PROTECTIVE_PAUSE" and r2.guard == "IDEMPOTENCY"

    # stale feed: age_ms = 2500
    st.clock_override_ms = st.last_message_monotonic_ms + 2500
    assert abs(st.age_ms - 2500) < 1e-6
    closed = prof["MEAN_REVERSION"]
    opened = default_profiles()["MEAN_REVERSION"]
    opened.fail_open = True
    rc = ctrl.evaluate_order(Order("BTCUSD", "buy", 10), st, 0.05, inst.aci, inst.fill_model, closed, safety)
    ro = ctrl.evaluate_order(Order("BTCUSD", "buy", 10), st, 0.05, inst.aci, inst.fill_model, opened, safety)
    re = ctrl.evaluate_order(Order("BTCUSD", "sell", 10, intent="EXIT", reduce_only=True), st, 0.05, inst.aci, inst.fill_model, closed, safety)
    assert rc.action == "PROTECTIVE_PAUSE" and rc.guard == "FEED_LAG"
    assert ro.action == "INSTANT_MARKET_FILL" and ro.guard == "FEED_LAG"
    assert re.action == "INSTANT_MARKET_FILL"


def test_position_desync_blocks_entries_only():
    ctrl = ExecutionController()
    prof = default_profiles()["MEAN_REVERSION"]
    eng, hub = warmed_hub()
    inst = hub.get("BTCUSD")
    freeze_clock(inst.state)
    safety = SafetyGuards()
    safety.exchange_positions["BTCUSD"] = 0.0
    r = ctrl.evaluate_order(Order("BTCUSD", "buy", 40, bot_position=40.0), inst.state, 0.1, inst.aci, inst.fill_model, prof, safety)
    assert r.action == "PROTECTIVE_PAUSE" and r.guard == "POSITION_SYNC"
    r = ctrl.evaluate_order(Order("BTCUSD", "sell", 40, intent="EXIT", reduce_only=True, bot_position=40.0), inst.state, 0.1, inst.aci, inst.fill_model, prof, safety)
    assert r.action != "PROTECTIVE_PAUSE"

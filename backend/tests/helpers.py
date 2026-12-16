"""Shared fixtures: build realistic MarketStates by streaming the replay engine through the MarketHub."""
from app.delta.replay_engine import ReplayEngine
from app.market_hub import MarketHub


def warmed_hub(scenario_plan=(("CALM_LIQUID", 300),), seed=7):
    eng = ReplayEngine(seed=seed)
    hub = MarketHub()
    hub.time_fn = lambda: eng.sim_time
    for sc, n in scenario_plan:
        eng.set_scenario(sc)
        for _ in range(n):
            for m in eng.step():
                hub.handle_message(m)
    return eng, hub


def freeze_clock(state):
    """Make age_ms deterministic (0) in tests."""
    state.clock_override_ms = state.last_message_monotonic_ms

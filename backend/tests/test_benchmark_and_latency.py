import time

import numpy as np

from app.execution.safety_guards import Order, SafetyGuards
from app.quant.controller import ExecutionController, default_profiles
from tests.helpers import warmed_hub, freeze_clock


def test_decision_latency_under_15ms():
    ctrl = ExecutionController()
    prof = default_profiles()
    eng, hub = warmed_hub((("CALM_LIQUID", 200), ("SUNDAY_FLASH_CRASH", 30)))
    inst = hub.get("BTCUSD")
    freeze_clock(inst.state)
    safety = SafetyGuards()
    lat = []
    names = list(prof)
    for i in range(500):
        o = Order("BTCUSD", "buy" if i % 2 else "sell", 1 + (i * 7) % 120, intent="EXIT" if i % 5 == 0 else "ENTRY", webhook_id=f"w{i}")
        t0 = time.perf_counter()
        ctrl.evaluate_order(o, inst.state, inst.regime.p_shift, inst.aci, inst.fill_model, prof[names[i % 4]], safety)
        lat.append((time.perf_counter() - t0) * 1000)
    assert np.percentile(lat, 99) < 15.0


def test_5way_benchmark_profitability_gate():
    from app.benchmark.runner import run_benchmark

    mr = run_benchmark("MEAN_REVERSION")
    ts, b0 = mr["systems"]["TAPESIGHT"], mr["systems"]["B0"]
    assert ts["net_pnl_bps"] > b0["net_pnl_bps"] and ts["sharpe_ratio"] > b0["sharpe_ratio"]
    assert ts["exit_completion_pct"] == 100.0
    assert mr["profitability_first_verdict"] == "PASS"

    mo = run_benchmark("MOMENTUM_BREAKOUT")
    assert mo["systems"]["TAPESIGHT"]["net_pnl_bps"] > mo["systems"]["B3"]["net_pnl_bps"]   # no abstention paradox
    assert mo["systems"]["TAPESIGHT"]["exit_completion_pct"] == 100.0
    assert 80.0 <= mo["aci_empirical_coverage_pct"] <= 97.0

import math

import numpy as np

from app.microstructure.orderbook import L2Book
from app.microstructure.perp_features import VPINTracker, OFITracker
from app.quant.beta_bocpd import BetaBOCPD
from app.quant.shadow_aci import ShadowACI


def _calm(rng):
    return np.array([rng.normal(0, 1), abs(rng.normal(0.25, 0.12)), rng.normal(0, 1)])


def test_beta_bocpd_outlier_robustness():
    rng = np.random.default_rng(3)
    det = BetaBOCPD(prior_mean=[0, 0.25, 0], prior_var=[1.5, 0.12, 1.5])
    for _ in range(150):
        det.update(_calm(rng))
    spike = _calm(rng)
    spike[0] = 12.0
    p_spike = [det.update(spike)]
    for _ in range(5):
        p_spike.append(det.update(_calm(rng)))
    assert max(p_spike) < 0.55

    for _ in range(60):
        det.update(_calm(rng))
    p = 0.0
    for _ in range(6):
        p = det.update(np.array([4.0 + rng.normal(0, 0.4), 0.85, 4.0 + rng.normal(0, 0.4)]))
    assert p > 0.75


def test_beta_likelihood_is_bounded_for_freak_ticks():
    det = BetaBOCPD()
    mu, var = np.zeros((1, 3)), np.ones((1, 3))
    far = det.log_beta_likelihood(np.array([1e6, 1e6, 1e6]), mu, var)[0]
    bound = -3 * (2 * math.pi) ** (-0.1) / (1.2 ** 1.5)
    assert math.isfinite(far) and abs(far - bound) < 1e-9


def test_shadow_aci_coverage():
    rng = np.random.default_rng(5)
    aci = ShadowACI()
    covered = 0
    for t in range(300):
        # non-stationary: volatility regime switches + level shift
        vol = 2.0 if (t // 60) % 2 == 0 else 7.0
        spread = 3.0 if vol < 3 else 20.0
        phi = np.array([1.0, spread, rng.uniform(0, 0.8), rng.uniform(0, 1.2), rng.uniform(0, 10)])
        truth = 0.5 + 0.12 * spread + 5.0 * phi[2] + rng.normal(0, vol)
        rec = aci.step(phi, truth)
        covered += rec["covered"]
    cov = covered / 300
    assert 0.83 <= cov <= 0.97, cov


def test_book_walk_and_depth_exhaustion():
    b = L2Book(bids=[[99.0, 5], [98.0, 5]], asks=[[101.0, 5], [102.0, 5]])
    assert abs(b.mid - 100) < 1e-9 and abs(b.spread_bps - 200) < 1e-9
    assert abs(b.book_walk_bps("buy", 5) - 100) < 1e-9           # half-spread
    assert abs(b.book_walk_bps("buy", 10) - 150) < 1e-9          # vwap 101.5
    # remainder priced at worst level + 35 bps
    v, filled = b.vwap("buy", 20)
    assert filled == 10 and abs(v - (5 * 101 + 5 * 102 + 10 * 102 * 1.0035) / 20) < 1e-9
    assert b.book_walk_bps("sell", 3) >= b.spread_bps / 2 - 1e-9


def test_ofi_sign_and_vpin_range():
    o = OFITracker()
    for i in range(15):  # bid price falling, ask falling -> selling pressure
        o.update([(100 - i, 10)], [(101 - i, 10)])
    assert o.value < -0.5
    v = VPINTracker(bucket_volume=10, n_buckets=5)
    for _ in range(50):
        v.add_trade(3, "sell")
    assert abs(v.value - 1.0) < 1e-9


def test_replay_engine_stays_bounded_under_long_breakout():
    from app.delta.replay_engine import ReplayEngine
    eng = ReplayEngine(seed=1, with_options=False)
    eng.set_scenario("MOMENTUM_BREAKOUT_SURGE")
    for _ in range(12000):
        eng.step()
    assert 0.5 * eng.start_price <= eng.mid <= 2.0 * eng.start_price

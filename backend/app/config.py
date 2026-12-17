"""Runtime configuration, verified Delta Exchange fee schedules and rate limits."""
from __future__ import annotations

import os
from dataclasses import dataclass, field, asdict
from pathlib import Path


def _load_dotenv() -> None:
    """Minimal .env loader (no extra dependency)."""
    for candidate in (Path(__file__).resolve().parents[1] / ".env", Path(__file__).resolve().parents[2] / ".env"):
        if candidate.exists():
            for line in candidate.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


_load_dotenv()

# ---------------------------------------------------------------- endpoints
DELTA_ENDPOINTS = {
    "india": {"rest": "https://api.india.delta.exchange", "ws": "wss://socket.india.delta.exchange"},
    "global": {"rest": "https://api.delta.exchange", "ws": "wss://socket.delta.exchange"},
    "testnet": {"rest": "https://cdn-ind.testnet.deltaex.org", "ws": "wss://socket-ind.testnet.deltaex.org"},
}

# ---------------------------------------------------------------- fees (bps per side)
GST = 1.18
FEE_SCHEDULES = {
    "india_gst": {"maker_bps": round(2.0 * GST, 4), "taker_bps": round(5.0 * GST, 4)},  # 2.36 / 5.90
    "global": {"maker_bps": 2.0, "taker_bps": 5.0},
}
OPTIONS_FEE_RATE = 0.0002          # 0.02% of notional (base)
OPTIONS_PREMIUM_CAP = 0.035        # fee capped at 3.5% of premium

# ---------------------------------------------------------------- rate limits
RATE_LIMIT_WEIGHT_PER_5MIN = 20_000
MATCHING_OPS_PER_SEC_PER_PRODUCT = 500

# ---------------------------------------------------------------- engine constants
FEED_LAG_LIMIT_MS = 2000.0
IDEMPOTENCY_COOLDOWN_SEC = 60.0
CONTRACT_VALUE_BTC = 0.001         # Delta BTCUSD perp: 1 lot = 0.001 BTC
CONTRACT_VALUE_ETH = 0.01
CONTRACT_VALUE_SOL = 1.0


def options_fee_bps(notional_usd: float, premium_usd: float, india: bool = True) -> float:
    """fee = min(notional * f, 0.035 * premium), returned in bps of notional."""
    f = OPTIONS_FEE_RATE * (GST if india else 1.0)
    fee = min(notional_usd * f, OPTIONS_PREMIUM_CAP * premium_usd)
    return fee / max(notional_usd, 1e-9) * 1e4


@dataclass
class Settings:
    region: str = field(default_factory=lambda: os.getenv("DELTA_REGION", "india"))
    source: str = field(default_factory=lambda: os.getenv("TAPESIGHT_SOURCE", "auto"))  # auto (live, falls back to replay) | live | replay
    mode: str = field(default_factory=lambda: os.getenv("TAPESIGHT_MODE", "paper"))       # shadow | paper | live
    fee_schedule: str = field(default_factory=lambda: os.getenv("TAPESIGHT_FEES", "india_gst"))
    symbols: tuple = ("BTCUSD", "ETHUSD", "SOLUSD")
    api_key: str = field(default_factory=lambda: os.getenv("DELTA_API_KEY", ""))
    api_secret: str = field(default_factory=lambda: os.getenv("DELTA_API_SECRET", ""))
    api_env: str = field(default_factory=lambda: os.getenv("DELTA_API_ENV", "testnet"))
    db_path: str = field(default_factory=lambda: os.getenv("TAPESIGHT_DB", str(Path(__file__).resolve().parents[1] / "tapesight.db")))
    replay_hz: float = field(default_factory=lambda: float(os.getenv("TAPESIGHT_REPLAY_HZ", "8")))
    seed: int = 7

    @property
    def fees(self) -> dict:
        return FEE_SCHEDULES[self.fee_schedule]

    @property
    def f_maker(self) -> float:
        return self.fees["maker_bps"]

    @property
    def f_taker(self) -> float:
        return self.fees["taker_bps"]

    def public(self) -> dict:
        d = asdict(self)
        d.pop("api_secret", None)
        d["api_key"] = (self.api_key[:4] + "…") if self.api_key else ""
        d["fees"] = self.fees
        d["endpoints"] = DELTA_ENDPOINTS
        return d


settings = Settings()

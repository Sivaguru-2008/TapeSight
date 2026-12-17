"""Pydantic request/response & WebSocket event models."""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class WebhookOrder(BaseModel):
    """TradingView / Python bot alert payload."""
    webhook_id: Optional[str] = Field(None, description="Unique alert id ({{timenow}}-{{ticker}} works well)")
    symbol: str = "BTCUSD"
    side: Literal["buy", "sell"]
    qty: int = Field(40, ge=1, le=100000)
    intent: Literal["ENTRY", "EXIT"] = "ENTRY"
    reduce_only: bool = False
    archetype: Optional[str] = None
    bot_position: Optional[float] = None
    edge_bps: Optional[float] = Field(None, ge=0.0, le=500.0)

    @field_validator("side", mode="before")
    @classmethod
    def _side(cls, v):
        return str(v).lower()

    @field_validator("intent", mode="before")
    @classmethod
    def _intent(cls, v):
        return str(v).upper()


class ScenarioRequest(BaseModel):
    scenario: Literal["CALM_LIQUID", "SUNDAY_FLASH_CRASH", "MOMENTUM_BREAKOUT_SURGE", "OPTIONS_SPREAD_BLOWOUT", "THIN_BOOK"]


class TriggerRequest(BaseModel):
    trigger: Literal["routine_entry", "crash_toxic_entry", "breakout_urgent_entry", "crash_stoploss_exit",
                     "duplicate_webhook_glitch", "stale_feed_spike"]


class BenchmarkRequest(BaseModel):
    suite: Literal["MEAN_REVERSION", "MOMENTUM_BREAKOUT"] = "MEAN_REVERSION"


class ProfilePatch(BaseModel):
    mu_edge_bps: Optional[float] = Field(None, ge=0, le=1000)
    lambda_decay: Optional[float] = Field(None, ge=0, le=5)
    tau_chase_sec: Optional[float] = Field(None, ge=0.5, le=120)
    cascade_sensitive: Optional[bool] = None
    shift_thresh: Optional[float] = Field(None, ge=0, le=1)
    fail_open: Optional[bool] = None


class ConfigPatch(BaseModel):
    mode: Optional[Literal["shadow", "paper", "live"]] = None
    fee_schedule: Optional[Literal["india_gst", "global"]] = None
    active_archetype: Optional[str] = None
    active_symbol: Optional[str] = None
    source: Optional[Literal["replay", "live"]] = None
    profiles: Optional[dict[str, ProfilePatch]] = None


class DeltaKeyTest(BaseModel):
    api_key: str
    api_secret: str
    env: Literal["testnet", "india", "global"] = "testnet"


class WSEvent(BaseModel):
    type: Literal["tick", "receipt", "ledger", "status", "probe"]
    data: dict

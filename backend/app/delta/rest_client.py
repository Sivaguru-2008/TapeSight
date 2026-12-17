"""HMAC-SHA256 signed Delta Exchange REST client (+ Deadman's Switch heartbeat)."""
from __future__ import annotations

import hashlib
import hmac
import json
import time
from urllib.parse import urlencode

import httpx


def sign(api_secret: str, method: str, timestamp: str, path: str, query_string: str = "", body: str = "") -> str:
    """signature_data = method + timestamp + path + query_string + body"""
    data = method + timestamp + path + query_string + body
    return hmac.new(api_secret.encode(), data.encode(), hashlib.sha256).hexdigest()


class DeltaRESTClient:
    def __init__(self, base_url: str, api_key: str = "", api_secret: str = "", timeout: float = 6.0):
        self.base = base_url.rstrip("/")
        self.key = api_key
        self.secret = api_secret
        self.timeout = timeout
        self.heartbeat_ok: bool | None = None
        self.last_error: str | None = None

    @property
    def authenticated(self) -> bool:
        return bool(self.key and self.secret)

    def _headers(self, method: str, path: str, query: str, body: str, auth: bool = True) -> dict:
        h = {"Content-Type": "application/json", "User-Agent": "tapesight-python/1.0"}
        if auth and self.authenticated:
            ts = str(int(time.time()))
            h.update({"api-key": self.key, "timestamp": ts, "signature": sign(self.secret, method, ts, path, query, body)})
        return h

    async def request(self, method: str, path: str, params: dict | None = None, body: dict | None = None, auth: bool = True) -> dict:
        query = ("?" + urlencode(params)) if params else ""
        body_s = json.dumps(body, separators=(",", ":")) if body is not None else ""
        async with httpx.AsyncClient(timeout=self.timeout) as c:
            r = await c.request(method, self.base + path + query, content=body_s or None, headers=self._headers(method, path, query, body_s, auth=auth))
        try:
            data = r.json()
        except ValueError:
            data = {"success": False, "error": r.text[:300]}
        if r.status_code >= 400:
            self.last_error = str(data)[:300]
        return {"status": r.status_code, **(data if isinstance(data, dict) else {"result": data})}

    # ------------------------------------------------------------------ public (no API key / no IP check)
    async def products(self) -> dict:
        return await self.request("GET", "/v2/products", auth=False)

    async def ticker(self, symbol: str) -> dict:
        return await self.request("GET", f"/v2/tickers/{symbol}", auth=False)

    # ------------------------------------------------------------------ private
    async def positions_margined(self) -> dict:
        return await self.request("GET", "/v2/positions/margined")

    async def wallet(self) -> dict:
        return await self.request("GET", "/v2/wallet/balances")

    async def place_order(self, product_id: int, product_symbol: str, size: int, side: str, order_type: str = "market_order",
                          limit_price: float | None = None, time_in_force: str = "gtc", post_only: bool = False,
                          reduce_only: bool = False, client_order_id: str | None = None) -> dict:
        body = {
            "product_id": int(product_id),
            "product_symbol": product_symbol,
            "size": int(size),                 # whole-integer lots
            "side": side,
            "order_type": order_type,
            "time_in_force": time_in_force,    # ioc valid on single POST /v2/orders only
            "post_only": bool(post_only),
            "reduce_only": bool(reduce_only),
        }
        if order_type == "limit_order" and limit_price is not None:
            body["limit_price"] = f"{limit_price}"
        if client_order_id:
            body["client_order_id"] = client_order_id[:32]
        return await self.request("POST", "/v2/orders", body=body)

    async def cancel_order(self, order_id: int, product_id: int) -> dict:
        return await self.request("DELETE", "/v2/orders", body={"id": int(order_id), "product_id": int(product_id)})

    async def heartbeat_create(self, heartbeat_id: str = "tapesight", ttl_ms: int = 30000) -> dict:
        r = await self.request("POST", "/v2/heartbeat/create", body={"heartbeat_id": heartbeat_id, "impact": "contracts",
                                                                       "contract_types": ["perpetual_futures", "call_options", "put_options"]})
        ack = await self.request("POST", "/v2/heartbeat", body={"heartbeat_id": heartbeat_id, "ttl": ttl_ms})
        self.heartbeat_ok = bool(ack.get("success"))
        return {"create": r, "ack": ack}

    async def heartbeat_ack(self, heartbeat_id: str = "tapesight", ttl_ms: int = 30000) -> dict:
        ack = await self.request("POST", "/v2/heartbeat", body={"heartbeat_id": heartbeat_id, "ttl": ttl_ms})
        self.heartbeat_ok = bool(ack.get("success"))
        return ack


async def discover_atm_btc_option(base_url: str, timeout: float = 3.5) -> str | None:
    """Best-effort lookup of a liquid ATM live BTC call option on Delta public tickers."""
    try:
        async with httpx.AsyncClient(timeout=timeout) as c:
            r = await c.get(f"{base_url.rstrip('/')}/v2/tickers", params={"contract_types": "call_options"})
        if r.status_code >= 400:
            return None
        data = r.json().get("result", []) or []
        opts = [
            x for x in data
            if x.get("underlying_asset_symbol") == "BTC"
            and (x.get("quotes") or {}).get("best_bid")
            and (x.get("quotes") or {}).get("best_ask")
        ]
        if not opts:
            return None
        opts.sort(key=lambda x: abs(float(x.get("strike_price") or 0) - float(x.get("spot_price") or 0)))
        return opts[0].get("symbol")
    except Exception:
        return None

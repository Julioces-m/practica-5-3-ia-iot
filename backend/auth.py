import asyncio
import os
import time
from collections import OrderedDict, deque
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx

from schemas import CODES, Problem

DEFAULT_API = "https://excavadora-iot-backend-bridge.vercel.app"


@dataclass(frozen=True)
class Operator:
    user_id: int
    allowed: set[str]


def require_bearer(header: str | None) -> str:
    scheme, separator, value = (header or "").partition(" ")
    if not separator or scheme.lower() != "bearer" or not value or len(value) > 4096 or any(c.isspace() for c in value):
        raise Problem(401, "sesion_requerida", "Inicia sesión en el backend IoT.", {"WWW-Authenticate": "Bearer"})
    return value


class IoTAuth:
    def __init__(self):
        self.base = os.getenv("IOT_API_BASE", DEFAULT_API).rstrip("/")
        url = urlsplit(self.base)
        if url.scheme != "https" or not url.hostname or url.username or url.password or url.path or url.query or url.fragment:
            raise ValueError("IOT_API_BASE debe ser un origen HTTPS de confianza.")
        self.timeout = float(os.getenv("IOT_TIMEOUT_SECONDS", "5"))

    async def get(self, client, path, token, company=None):
        headers = {"Authorization": f"Bearer {token}"}
        if company is not None:
            headers["X-Empresa-ID"] = str(company)
        try:
            response = await client.get(self.base + path, headers=headers)
            if response.status_code == 401:
                raise Problem(401, "sesion_invalida", "La sesión IoT expiró o fue revocada.", {"WWW-Authenticate": "Bearer"})
            if response.status_code in (403, 404):
                raise Problem(response.status_code, "vehiculo_no_autorizado", "La sesión no tiene acceso al recurso IoT.")
            if response.status_code != 200:
                raise Problem(502, "iot_no_disponible", "El backend IoT no pudo validar el acceso.")
            return response.json()
        except httpx.TimeoutException as exc:
            raise Problem(504, "iot_timeout", "La verificación IoT agotó el tiempo de espera.") from exc
        except (httpx.HTTPError, ValueError) as exc:
            raise Problem(502, "respuesta_iot_invalida", "Respuesta inválida del backend IoT.") from exc

    async def verify(self, token, vehicle, company, rate_limit):
        async with httpx.AsyncClient(timeout=self.timeout, follow_redirects=False, trust_env=False) as client:
            me = await self.get(client, "/api/v1/auth/me", token)
            if not isinstance(me, dict) or type(me.get("id_usuario")) is not int or me["id_usuario"] < 1:
                raise Problem(502, "identidad_invalida", "El backend IoT no devolvió una identidad válida.")
            await rate_limit.check(me["id_usuario"])
            rows = await self.get(client, f"/api/v1/comandos/vehiculo/{vehicle}", token, company)
        if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
            raise Problem(502, "catalogo_invalido", "El backend IoT no devolvió un catálogo válido.")
        allowed = {
            name for name, code in CODES.items()
            if len(matching := [row for row in rows if type(row.get("codigo")) is int and row["codigo"] == code]) == 1
            and type(matching[0].get("activo")) in {bool, int}
            and matching[0]["activo"] == 1
            and matching[0].get("id_vehiculo", vehicle) == vehicle
        }
        if not allowed:
            raise Problem(403, "catalogo_no_verificado", "El vehículo carece de comandos activos verificables.")
        return Operator(me["id_usuario"], allowed)


class RateLimit:
    def __init__(self, limit: int, window: int = 60, clock=time.monotonic):
        if limit < 1:
            raise ValueError("El límite por usuario debe ser positivo.")
        self.limit = limit
        self.window = window
        self.clock = clock
        self.users = OrderedDict()
        self.lock = asyncio.Lock()

    async def check(self, user_id: int):
        async with self.lock:
            now = self.clock()
            while self.users and next(iter(self.users.values()))[-1] <= now - self.window:
                self.users.popitem(last=False)
            entries = self.users.get(user_id)
            if entries is None:
                if len(self.users) >= 10_000:
                    raise Problem(429, "capacidad_ia", "Capacidad temporal agotada.", {"Retry-After": "60"})
                entries = self.users[user_id] = deque()
            while entries and entries[0] <= now - self.window:
                entries.popleft()
            if len(entries) >= self.limit:
                retry = max(1, int(self.window - now + entries[0] + 0.999))
                raise Problem(429, "limite_usuario", "Alcanzaste el límite de interpretaciones.", {"Retry-After": str(retry)})
            entries.append(now)
            self.users.move_to_end(user_id)

import asyncio
import os
from pathlib import Path
from typing import Annotated, Literal

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, Header, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

import providers
from audio_validation import validate_audio
from auth import IoTAuth, RateLimit, require_bearer
from schemas import MAX_AUDIO_BYTES, Problem, Proposal, recognize, verify_proposal

load_dotenv(Path(__file__).with_name(".env"))
ALLOWED_ORIGINS = {"http://127.0.0.1:5500", "http://localhost:5500", "http://localhost:3000", "https://julioces-m.github.io"}
BODY_LIMIT = MAX_AUDIO_BYTES + 10_000


def failure(error: Problem):
    return JSONResponse({"error": {"codigo": error.code, "mensaje": error.message}},
                        status_code=error.status, headers={"Cache-Control": "no-store", **(error.headers or {})})


class BoundedBody:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] != "POST" or scope["path"] != "/voice/interpret":
            return await self.app(scope, receive, send)
        size = 0
        messages = []
        try:
            async with asyncio.timeout(10):
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        return
                    size += len(message.get("body", b""))
                    if size > BODY_LIMIT:
                        return await failure(Problem(413, "solicitud_grande", "La solicitud supera el límite."))(scope, receive, send)
                    messages.append(message)
                    if not message.get("more_body"):
                        break
        except TimeoutError:
            return await failure(Problem(408, "carga_timeout", "La carga del audio tardó demasiado."))(scope, receive, send)

        buffered = iter(messages)

        async def replay():
            message = next(buffered, None)
            return message if message is not None else await receive()

        return await self.app(scope, replay, send)


def create_app(auth=None, provider=None, rate_limit=None, timeout=None):
    app = FastAPI(title="Interpretación de voz · Práctica 5.3", version="0.1.0")
    auth = auth if auth is not None else IoTAuth()
    provider = provider if provider is not None else providers.interpret
    rate_limit = rate_limit if rate_limit is not None else RateLimit(int(os.getenv("AI_REQUESTS_PER_MINUTE", "6")))
    timeout = timeout if timeout is not None else float(os.getenv("AI_TIMEOUT_SECONDS", "15"))
    configured = {s.strip() for s in os.getenv("CORS_ORIGINS", ",".join(sorted(ALLOWED_ORIGINS))).split(",")}
    app.add_middleware(BoundedBody)
    app.add_middleware(CORSMiddleware, allow_origins=sorted(ALLOWED_ORIGINS & configured),
                       allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"],
                       expose_headers=["Retry-After", "WWW-Authenticate"])

    @app.exception_handler(Problem)
    async def problem_handler(request: Request, error: Problem):
        return failure(error)

    @app.exception_handler(RequestValidationError)
    async def invalid_form(request: Request, error: RequestValidationError):
        return failure(Problem(422, "formulario_invalido", "Los campos de interpretación son inválidos."))

    @app.exception_handler(HTTPException)
    async def invalid_http(request: Request, error: HTTPException):
        return failure(Problem(error.status_code, "solicitud_invalida", "No se pudo procesar la solicitud.", error.headers))

    @app.get("/health")
    async def health():
        return {"status": "ok", "proveedores_configurados": {
            "gemini": bool(os.getenv("GEMINI_API_KEY") and os.getenv("GEMINI_MODEL")),
            "groq": bool(os.getenv("GROQ_API_KEY") and os.getenv("GROQ_CHAT_MODEL")),
        }}

    @app.post("/voice/interpret", response_model=Proposal)
    async def voice_interpret(
        response: Response,
        origen: Annotated[Literal["audio", "texto_prueba"], Form()],
        proveedor: Annotated[Literal["gemini", "groq"], Form()],
        vehiculo_id: Annotated[int, Form(gt=0, le=2**53 - 1)],
        empresa_id: Annotated[int | None, Form(gt=0, le=2**53 - 1)] = None,
        texto: Annotated[str | None, Form(min_length=1, max_length=240)] = None,
        audio: Annotated[UploadFile | None, File()] = None,
        authorization: Annotated[str | None, Header()] = None,
    ):
        token = require_bearer(authorization)
        if (origen == "audio" and (audio is None or texto is not None)) or (
            origen == "texto_prueba" and (audio is not None or not texto)
        ):
            raise Problem(422, "entrada_invalida", "Envía exclusivamente audio o texto de prueba.")
        user = await auth.verify(token, vehiculo_id, empresa_id, rate_limit)
        if texto:
            code, _ = recognize(texto)
            if code not in user.allowed:
                raise Problem(403, "comando_no_autorizado", "El comando no está activo para este vehículo.")
        parsed_audio = await validate_audio(audio) if audio else None
        try:
            async with asyncio.timeout(timeout):
                proposal, source = await provider(proveedor, parsed_audio, texto, user.allowed)
        except TimeoutError as exc:
            raise Problem(504, "ia_timeout", "La interpretación agotó el tiempo de espera.") from exc
        validated = verify_proposal(proposal, user.allowed, texto if texto is not None else source)
        response.headers["Cache-Control"] = "no-store"
        return validated

    return app


app = create_app()

import json
import re
import unicodedata
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator

MAX_AUDIO_BYTES = 2_000_000
MAX_AUDIO_SECONDS = 8
CATALOG = json.loads(
    (Path(__file__).resolve().parents[1] / "frontend/assets/catalogo.json").read_text(encoding="utf-8")
)
CODES = {row["nombre"]: row["codigo"] for row in CATALOG}


class Problem(Exception):
    def __init__(self, status: int, code: str, message: str, headers: dict | None = None):
        self.status = status
        self.code = code
        self.message = message
        self.headers = headers


class Proposal(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    valido: bool
    transcripcion: str = Field(max_length=240)
    codigo: str | None
    duracion_ms: int | None = Field(ge=500, le=1000)

    @model_validator(mode="after")
    def validate_result(self):
        if self.valido:
            if self.codigo not in CODES or self.duracion_ms is None or not self.transcripcion.strip():
                raise ValueError("Propuesta incompleta o código desconocido")
        elif self.codigo is not None or self.duracion_ms is not None:
            raise ValueError("Un resultado inválido debe llevar código y duración nulos")
        return self


def normalize(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.casefold())
    return " ".join("".join(c for c in decomposed if not unicodedata.combining(c)).split())


PHRASES = {
    normalize(phrase): row["nombre"]
    for row in CATALOG for phrase in [row["nombre"].replace("_", " "), *row["frases"]]
}
DURATION = re.compile(r" (?:por|durante) (\d{1,5} (?:ms|milisegundos)|medio segundo|(?:1|un) segundo)$")


def recognize(text: str) -> tuple[str, int | None]:
    phrase = normalize(text).rstrip(".!").lstrip("¡")
    phrase = phrase.removeprefix("por favor ").removesuffix(", por favor")
    duration = None
    if match := DURATION.search(phrase):
        amount = match[1]
        duration = 500 if amount == "medio segundo" else 1000 if amount in {"1 segundo", "un segundo"} else int(amount.split()[0])
        phrase = phrase[:match.start()]
    code = PHRASES.get(phrase)
    if code is None or (duration is not None and not 500 <= duration <= 1000):
        raise Problem(422, "instruccion_no_admitida", "Usa una sola instrucción explícita del catálogo.")
    return code, duration


def verify_proposal(result: Proposal, allowed: set[str], submitted_text: str | None) -> Proposal:
    if not result.valido:
        raise Problem(422, "sin_instruccion", "No se identificó una instrucción válida.")
    source = submitted_text if submitted_text is not None else result.transcripcion
    code, duration = recognize(source)
    transcript_code, transcript_duration = recognize(result.transcripcion)
    if (
        (code, duration) != (transcript_code, transcript_duration)
        or result.codigo != code or code not in allowed
        or (duration is not None and result.duracion_ms != duration)
    ):
        raise Problem(422, "propuesta_no_autorizada", "La propuesta no coincide con la instrucción o el catálogo.")
    return result.model_copy(update={"transcripcion": source})

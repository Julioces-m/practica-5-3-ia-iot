import io
import struct
import wave
from dataclasses import dataclass

from fastapi import UploadFile

from schemas import MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, Problem


@dataclass(frozen=True)
class Audio:
    data: bytes
    mime: str = "audio/wav"


async def validate_audio(upload: UploadFile) -> Audio:
    mime = (upload.content_type or "").lower()
    if mime not in {"audio/wav", "audio/wave", "audio/x-wav"}:
        raise Problem(415, "mime_invalido", "Se requiere WAV PCM mono de 16 bits.")
    data = await upload.read(MAX_AUDIO_BYTES + 1)
    if len(data) > MAX_AUDIO_BYTES:
        raise Problem(413, "audio_grande", "El audio supera el límite de 2 MB.")
    # Canonical RIFF PCM produced by the recorder. Checking the data size against
    # actual bytes prevents forged duration metadata and trailing payloads.
    try:
        if len(data) < 44:
            raise ValueError
        riff, size, wav, fmt, fmt_size, encoding, channels, rate, byte_rate, align, bits, chunk, length = struct.unpack(
            "<4sI4s4sIHHIIHH4sI", data[:44]
        )
        if (
            (riff, wav, fmt, chunk) != (b"RIFF", b"WAVE", b"fmt ", b"data")
            or (fmt_size, encoding, channels, align, bits) != (16, 1, 1, 2, 16)
            or not 8000 <= rate <= 96000 or byte_rate != rate * 2
            or size != len(data) - 8 or length != len(data) - 44 or length % 2 or not length
        ):
            raise ValueError
        with wave.open(io.BytesIO(data)) as wav_file:
            frames = wav_file.getnframes()
            samples = wav_file.readframes(frames)
        if frames > rate * MAX_AUDIO_SECONDS:
            raise Problem(422, "audio_largo", "El audio supera ocho segundos.")
        if len(samples) != frames * 2:
            raise ValueError
        energy = sum(sample * sample for (sample,) in struct.iter_unpack("<h", samples))
        if frames < rate // 5 or energy < frames * 65**2:
            raise Problem(422, "audio_silencioso", "No se detectó una señal de voz suficiente.")
    except (ValueError, wave.Error, EOFError, struct.error) as exc:
        raise Problem(415, "audio_invalido", "El contenido WAV PCM es inválido.") from exc
    return Audio(data)

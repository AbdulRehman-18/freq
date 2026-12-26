"""One explicit, bounded Sarvam Dictate clip request; never sends private replies.

The API authorizes the source and owns the private note version and generation
lease. This adapter returns text to review; it never persists provider output.
"""
import io
import json
import os
import wave
import unicodedata

import httpx
from . import memory
from .language_support import PROFILES

MODEL = "dictate-v1-2026-11-04"
ENDPOINT = "https://api.sarvam.ai/v2/dictate"
MAX_PCM = 30 * 24000 * 2
MAX_NOTE = 4000
_post = httpx.post


def configured():
    return bool(os.getenv("SARVAM_API_KEY"))


def valid_pcm(pcm):
    return isinstance(pcm, bytes) and 4800 <= len(pcm) <= MAX_PCM and len(pcm) % 2 == 0


def clean_text(value):
    if not isinstance(value, str) or len(value) > MAX_NOTE:
        return None
    # Preserve Unicode scripts, punctuation and line breaks; reject control
    # bytes and unpaired surrogates. The UI uses textContent/textarea values.
    if any(unicodedata.category(c) in ("Cc", "Cs") and c not in "\n\t\r" for c in value):
        return None
    return value.strip()


def generate(actor, pcm, language):
    """Single bounded call, same interactive rate/semaphore budget as Memory Finder."""
    key = os.getenv("SARVAM_API_KEY")
    if not key or not valid_pcm(pcm) or language not in PROFILES:
        return {"status":"unavailable"}
    if not memory._slots.acquire(blocking=False):
        return {"status":"unavailable"}
    try:
        if not memory._reserve(actor):
            return {"status":"unavailable"}
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wav:
            wav.setparams((1, 2, 24000, 0, "NONE", "NONE"))
            wav.writeframes(pcm)
        try:
            response = _post(ENDPOINT, headers={"api-subscription-key":key},
                files={"file":("recording.wav",buf.getvalue(),"audio/wav")},
                data={"language_code":language,"model":MODEL,"mode":"codemix",
                      "style":json.dumps({"preset":"clean"},separators=(",",":"))},
                timeout=12,follow_redirects=False,trust_env=False)
            if response.status_code != 200 or len(response.content)>2_000_000:
                return {"status":"unavailable"}
            body=response.json()
        except (httpx.HTTPError,ValueError,TypeError):
            return {"status":"unavailable"}
        if not isinstance(body,dict) or body.get("model")!=MODEL or "degraded" not in body:
            return {"status":"unavailable"}
        raw=clean_text(body.get("transcript"));polished=clean_text(body.get("text"));degraded=body["degraded"]
        if raw is None or polished is None or (degraded is not None and (not isinstance(degraded,str) or not degraded)):
            return {"status":"unavailable"}
        if not raw:
            return {"status":"empty"}
        # A degraded finish is expressly raw transcript, not a polished note.
        if degraded is not None:
            return {"status":"degraded","text":raw,"transcript":raw}
        if not polished:
            return {"status":"unavailable"}
        return {"status":"ready","text":polished,"transcript":raw}
    finally:
        memory._slots.release()

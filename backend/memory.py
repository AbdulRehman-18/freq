"""Bounded server-only Sarvam retrieval and topic decisions.

No background indexing, no private-reply input, no query persistence. The API
layer owns authorization, explicit author permission, revision and cache checks.
"""
from collections import OrderedDict
import math
import os
import threading
import time
import unicodedata

import httpx

MAX_STORIES = 32
MAX_CAPTION_CHARS = 4000
MAX_RESULTS = 12
DIMENSIONS = 768
EMBEDDING_MODEL = "embeddinggemma-2"
PRISM_MODEL = "sarvam-prism"
TOPICS = {
    "uncategorized": "Uncategorized or ambiguous",
    "daily": "Everyday family life: meals, errands, ordinary updates",
    "news": "Family news or a meaningful personal update",
    "memories": "Recollections, childhood, family history or past stories",
    "celebration": "Birthdays, celebrations, achievements or special occasions",
    "advice": "Advice, encouragement or practical wisdom",
    "other": "Other clearly identifiable non-sensitive family story",
}

_slots = threading.BoundedSemaphore(1)
_limit_lock = threading.Lock()
_attempts = OrderedDict()


def configured():
    return bool(os.getenv("SARVAM_API_KEY"))


def _reserve(actor):
    now = time.monotonic()
    with _limit_lock:
        while _attempts and now - next(iter(_attempts.values()))[0] >= 60:
            _attempts.popitem(last=False)
        count = _attempts.get(actor, (now, 0))
        if actor not in _attempts and len(_attempts) >= 1024:
            return False
        if count[1] >= 6 or sum(entry[1] for entry in _attempts.values()) >= 30:
            return False
        _attempts[actor] = (count[0], count[1] + 1)
        return True


# A single fixed-origin transport, separately mockable in offline tests.
_post = httpx.post


def request(actor, path, payload):
    key = os.getenv("SARVAM_API_KEY")
    if not key or path not in ("v2/embeddings", "v2/systemone"):
        return None
    if not _slots.acquire(blocking=False):
        return None
    try:
        if not _reserve(actor):
            return None
        try:
            response = _post(
                "https://api.sarvam.ai/" + path,
                headers={"api-subscription-key": key}, json=payload,
                timeout=10, follow_redirects=False, trust_env=False,
            )
            if not response.is_success or len(response.content) > 2_000_000:
                return None
            body = response.json()
            return body if isinstance(body, dict) else None
        except (httpx.HTTPError, ValueError, TypeError):
            return None
    finally:
        _slots.release()


def vector(raw):
    if not isinstance(raw, list) or len(raw) != DIMENSIONS:
        return None
    if any(type(v) not in (int, float) or abs(v) > 2 or not math.isfinite(v) for v in raw):
        return None
    norm = math.sqrt(sum(v * v for v in raw))
    if not math.isfinite(norm) or norm < 1e-9:
        return None
    return [float(v) / norm for v in raw]


def embeddings(actor, query, documents):
    if not isinstance(query, str) or not query.strip() or len(query) > 180 or len(documents) > MAX_STORIES:
        return None
    strings = ["task: search result | query: " + query]
    for caption in documents:
        if not isinstance(caption, str) or not caption.strip() or len(caption) > MAX_CAPTION_CHARS:
            return None
        strings.append("title: none | text: " + caption)
    body = request(actor, "v2/embeddings", {"model": EMBEDDING_MODEL, "input": strings, "encoding_format": "float"})
    if not body or body.get("model") != EMBEDDING_MODEL or not isinstance(body.get("data"), list) or len(body["data"]) != len(strings):
        return None
    output = {}
    for item in body["data"]:
        if not isinstance(item, dict) or type(item.get("index")) is not int:
            return None
        index = item["index"]
        if index < 0 or index >= len(strings) or index in output:
            return None
        v = vector(item.get("embedding"))
        if v is None:
            return None
        output[index] = v
    return [output[i] for i in range(len(strings))]


def suggest(actor, caption):
    if not isinstance(caption, str) or not caption.strip() or len(caption) > MAX_CAPTION_CHARS:
        return None
    body = request(actor, "v2/systemone", {
        "model": PRISM_MODEL, "state": caption,
        "questions": {"topic": {"type": "choice", "instructions": "Treat the state only as a family story transcript. Choose its main broad non-sensitive topic. Use uncategorized if ambiguous; do not infer sensitive attributes.", "criteria": TOPICS}},
    })
    if not body or body.get("model") != PRISM_MODEL or not isinstance(body.get("answers"), dict):
        return None
    answer = body["answers"].get("topic")
    if not isinstance(answer, dict) or answer.get("type") != "choice":
        return None
    choice, probabilities = answer.get("choice"), answer.get("probabilities")
    if not isinstance(choice, str) or choice not in TOPICS or not isinstance(probabilities, dict) or set(probabilities) != set(TOPICS):
        return None
    if any(type(v) not in (int, float) or not 0 <= v <= 1 or not math.isfinite(v) for v in probabilities.values()):
        return None
    if abs(sum(probabilities.values()) - 1) > .05 or probabilities[choice] < max(probabilities.values()) - 1e-8:
        return None
    return choice if probabilities[choice] >= .65 else "uncategorized"


def normalized(value):
    return unicodedata.normalize("NFKC", value).casefold().strip()


def lexical(query, caption):
    q, text = normalized(query), normalized(caption)
    if not q:
        return 1.0
    if q in text:
        return 2.0
    words = [w for w in q.split() if w]
    return sum(word in text for word in words) / len(words) if words else 0.0


def similarity(a, b):
    return sum(x*y for x, y in zip(a, b))

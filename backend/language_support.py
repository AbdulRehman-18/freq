"""One shared, validated profile table for real FREQ speech and caption codes.

Sarvam REST Saaras v4, Translate and Bulbul v3 all accept these codes.
Odia deliberately uses od-IN, not the realtime endpoint's or-IN spelling.
"""
import json
from pathlib import Path

PROFILES = json.loads((Path(__file__).resolve().parents[1] / "shared" / "languages.json").read_text(encoding="utf-8"))
LANGS = list(PROFILES)
EXPECTED = {"en-IN", "hi-IN", "kn-IN", "bn-IN", "gu-IN", "mr-IN", "pa-IN", "ta-IN", "te-IN", "ml-IN", "od-IN"}
if set(LANGS) != EXPECTED or LANGS[0] != "en-IN":
    raise RuntimeError("Unexpected speech language profile table")
for code, profile in PROFILES.items():
    if not (profile["name"] and profile["native"] and len(profile["host"]) == 3 and all(isinstance(line,str) and 0 < len(line) <= 200 for line in profile["host"])):
        raise RuntimeError("Invalid speech language profile")


def caption_targets(source: str, broadcast: str) -> tuple[str, ...]:
    """Only the broadcast's selected target plus English, never every locale.
    Original speech is always retained in source; repeated codes deduplicate."""
    if source not in EXPECTED or broadcast not in EXPECTED:
        raise ValueError("Unsupported language")
    return tuple(dict.fromkeys(lang for lang in ("en-IN", broadcast) if lang != source))

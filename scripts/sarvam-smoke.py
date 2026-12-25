"""Bounded live proof with one local, synthetic voice (explicit opt-in only).

Uses the real FREQ API and worker in a disposable data directory. Five
provider calls at most: STT, two translations, one capped transition, TTS.
Any network/auth/schema error stops the smoke without automatic repeats.
No real family data, remote Supabase storage, or live app server is used.
"""
import json
import os
import re
import sys
import tempfile
import subprocess
import wave
from pathlib import Path
from uuid import uuid4

root = Path(__file__).resolve().parents[1]
os.chdir(root)
sys.path.insert(0, str(root))
if os.environ.get("FREQ_ALLOW_LIVE_SYNTHETIC") != "1":
    raise SystemExit("Not run: set FREQ_ALLOW_LIVE_SYNTHETIC=1 explicitly.")
if "--stored-key" in sys.argv and not os.environ.get("SARVAM_API_KEY"):
    p = root / ".env.supabase.local"
    if not p.is_file() or p.is_symlink() or p.stat().st_mode & 0o777 != 0o600:
        raise SystemExit("Expected owner-only FREQ credential file.")
    keys = [v.split("=",1)[1] for v in p.read_text().splitlines() if v.startswith("SARVAM_API_KEY=")]
    if len(keys) != 1:
        raise SystemExit("Expected exactly one stored Sarvam key.")
    os.environ["SARVAM_API_KEY"] = keys[0]
if not os.environ.get("SARVAM_API_KEY"):
    raise SystemExit("Not run: set SARVAM_API_KEY or explicitly use --stored-key.")

# Never connect this test to the owner's hosted or local data.
for name in ("HOSTED", "DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_KEY", "SUPABASE_ANON_KEY", "PUBLIC_ORIGIN"):
    os.environ.pop(name, None)

class SmokeStop(Exception):
    pass

calls = []
chat_usage = {}
selection = {}

try:
    with tempfile.TemporaryDirectory(prefix="freq-sarvam-fictional-") as work:
        temp = Path(work)
        os.environ["DATA_DIR"] = str(temp / "data")
        os.environ["DIST_DIR"] = str(temp / "none")
        import api
        import worker
        import httpx
        from fastapi.testclient import TestClient

        # Use a fresh, known Kannada phrase through the local OS voice.
        phrase = "ಇದು ಒಂದು ಪರೀಕ್ಷೆ. ತೋಟದಲ್ಲಿ ಮೂರು ಹೂವುಗಳಿವೆ."
        voice = temp / "fictional.aiff"
        try:
            t = subprocess.run(
                ["say", "-v", "Soumya", "-o", str(voice), phrase],
                capture_output=True, timeout=15, check=True,
            )
            clip = voice.read_bytes()
            name, mime, source = "fictional.aiff", "audio/aiff", "kn-IN"
            print("Input: local synthetic Kannada voice", flush=True)
        except (OSError, subprocess.SubprocessError):
            clip = (root / "samples/mum.mp3").read_bytes()
            name, mime, source = "fictional.mp3", "audio/mpeg", "en-IN"
            print("Input: bundled fictional English voice (local Kannada voice unavailable)", flush=True)
        if not clip or len(clip)>2_000_000:
            raise SmokeStop("Invalid test clip size; no provider requests made.")

        # Prevent the real worker's normal transient retry policy from
        # repeating live paid requests during this explicitly bounded smoke.
        original = worker.httpx.post
        allowed = {"speech-to-text", "translate", "v2/chat/completions", "text-to-speech"}

        def bounded_post(url, **kwargs):
            prefix = "https://api.sarvam.ai/"
            path = url.removeprefix(prefix)
            if not url.startswith(prefix) or path not in allowed:
                raise SmokeStop("Unexpected provider endpoint blocked.")
            body = kwargs.get("json", {})
            label = path + (":" + str(body.get("target_language_code")) if path == "translate" else "")
            if label in calls or len(calls) >= 5:
                raise SmokeStop("Duplicate or over-budget provider request blocked.")
            # Only the worker's actual test payload is sent; never print it or
            # exception bodies containing headers/URLs or user-provided keys.
            calls.append(label)
            try:
                response = original(url, **kwargs)
            except httpx.HTTPError as exc:
                raise SmokeStop("Provider network failure: " + type(exc).__name__) from None
            print(label + " HTTP " + str(response.status_code), flush=True)
            if response.status_code in (401,403):
                raise SmokeStop("Provider authentication rejected; stopped immediately.")
            if not response.is_success:
                # Bounded, purely categorical error context.
                try:
                    err = response.json()
                    code = err.get("error", {}).get("code", "") if isinstance(err.get("error"), dict) else ""
                    code = code if re.fullmatch(r"[a-zA-Z0-9_.-]{1,60}",str(code)) else ""
                except (ValueError, AttributeError, TypeError):
                    code = ""
                raise SmokeStop("Provider rejected " + label + " (HTTP " + str(response.status_code) + (", "+code if code else "") + "); no automatic retry.")
            if path == "v2/chat/completions":
                try:
                    value = response.json()
                    payload = json.loads(body["messages"][1]["content"])
                    result = json.loads(value["choices"][0]["message"]["content"])
                    if result["id"] == payload["id"] and type(result["choice"]) is int and result["choice"] in payload["allowed_choices"]:
                        selection["text"] = payload["options"][result["choice"]]
                    for k,v in value.get("usage",{}).items():
                        if k in ("prompt_tokens","completion_tokens","total_tokens") and type(v) is int:
                            chat_usage[k]=v
                except (ValueError, KeyError, IndexError, TypeError, AttributeError):
                    pass
            if path == "text-to-speech":
                selection["narrated_selected_line"] = bool(selection.get("text")) and body.get("text")==selection.get("text")
            return response

        worker.httpx.post = bounded_post
        c = TestClient(api.app,headers={"authorization":"Bearer "+uuid4().hex,"x-freq":"1"})
        s = c.post("/stations",json=dict(name="Fictional provider smoke",freq=99.8,zone="Asia/Kolkata",alarm="20:00",lang="hi-IN"))
        s.raise_for_status()
        sid = s.json()
        drop = c.post(f"/stations/{sid}/drops",
            files={"audio":(name,clip,mime)},
            data={"request_id":str(uuid4()),"consent":"true","lang":source})
        drop.raise_for_status()
        eid = c.post(f"/stations/{sid}/episodes").json()
        worker.tick(False)
        episode = c.get("/episodes/"+eid); episode.raise_for_status()
        parts = json.loads(episode.json()["manifest"])
        speech = next((x for x in parts if x["id"]==drop.json()),{})
        captions = speech.get("captions",{})
        narration = next((p for p in parts if p["id"]=="host-"+drop.json()),{})
        speech_locale_valid = bool(captions.get(source))
        if source=="kn-IN":
            speech_locale_valid = bool(re.search(r"[\u0c80-\u0cff]",captions.get(source,"")))
        tests = {
            "saaras_source_transcription":speech_locale_valid,
            "english_caption":bool(captions.get("en-IN")),
            "hindi_caption":bool(re.search(r"[\u0900-\u097f]",captions.get("hi-IN",""))),
            **({"kannada_caption":bool(re.search(r"[\u0c80-\u0cff]",captions.get("kn-IN","")))} if source=="kn-IN" else {}),
            "model_selected_valid_transition":bool(selection.get("narrated_selected_line")),
            "bulbul_host_audio":bool(narration and 0 < narration["end"]-narration["start"] <= 20 and narration["end"]==speech.get("start")),
        }
        media = c.get("/audio/"+eid)
        result = subprocess.run(["ffmpeg","-v","error","-nostdin","-i","pipe:0","-f","null","-"],input=media.content,capture_output=True,timeout=30) if media.is_success else None
        tests["decodable_composed_episode"] = bool(result and result.returncode==0)
        for stage,ok in tests.items():
            print(stage,"PASS" if ok else "FAIL")
        # The exact sample is fictional and fixed. Report only bounded
        # evidence, not sensitive content or a full provider response.
        if source=="kn-IN":
            print("Fictional English caption mentions garden/flowers:", bool(re.search(r"garden|flower",captions.get("en-IN",""),re.I)))
        if narration:
            print("Actual narrated host segment seconds:",round(narration["end"]-narration["start"],2))
        if speech:
            print("Synthetic source segment seconds:",round(speech["end"]-speech["start"],2))
        if chat_usage:
            print("Chat token usage as reported:",chat_usage)
        if not all(tests.values()):
            raise SmokeStop("Provider integration incomplete; a fallback MP3 is not a live AI success.")
except SmokeStop as exc:
    print("STOP:",str(exc))
    raise SystemExit(1)
finally:
    print("Real provider requests attempted:",len(calls),"of maximum 5",flush=True)
    print("Disposable test data released; no user recordings or live database used.",flush=True)

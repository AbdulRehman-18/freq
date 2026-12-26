"""Offline synthetic-browser fixture worker. Never use for a normal preview."""
import base64
import json
import os
from pathlib import Path
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
data = Path(os.getenv("DATA_DIR", "")).resolve()
temporary = (Path("/tmp").resolve(), Path(tempfile.gettempdir()).resolve())
# Explicit synthetic mode, dummy key, a caller-created private temporary
# directory and no hosted settings are mandatory before importing FREQ.
if (os.getenv("FREQ_MOCK_AI") != "1" or os.getenv("SARVAM_API_KEY") != "fixture-only-not-real"
        or not data.is_dir() or not any(data.is_relative_to(t) and data != t for t in temporary)
        or any(os.getenv(k) for k in ("HOSTED","DATABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_KEY","SUPABASE_ANON_KEY","PUBLIC_ORIGIN","FREQ_SCHEDULER_SECRET"))):
    raise SystemExit("Refusing to start offline fixture worker outside its isolated synthetic mode")
sys.path.insert(0,str(ROOT))
import httpx
from backend import worker

# This is fictional repository sample speech, NOT live Sarvam TTS. All
# requests are intercepted before network transport. The real worker call
# counter, caption-cache, render, consent and lease machinery still runs.
encoded_voice=base64.b64encode((ROOT/"samples/mum.mp3").read_bytes()).decode("ascii")
def fake_post(url,**kwargs):
    prefix="https://api.sarvam.ai/"
    if not url.startswith(prefix):
        raise AssertionError("Unexpected fixture outbound POST")
    path=url[len(prefix):]
    if path=="speech-to-text":
        result={"transcript":"Fictional fixture transcript"}
    elif path=="translate":
        result={"translated_text":"Fictional localized fixture caption"}
    elif path=="v2/chat/completions":
        value=json.loads(kwargs["json"]["messages"][-1]["content"])
        result={"choices":[{"message":{"content":json.dumps({"id":value["id"],"choice":value["allowed_choices"][0]})}}]}
    elif path=="text-to-speech":
        result={"audios":[encoded_voice]}
    else:
        raise AssertionError("Unknown offline fixture provider path")
    print("fake-provider:",path,flush=True)
    return httpx.Response(200,json=result)
worker.httpx.post=fake_post
while True:
    worker.tick()
    time.sleep(2)

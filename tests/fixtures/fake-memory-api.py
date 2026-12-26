"""Offline guarded browser fixture for genuine API adapter requests. No network."""
import os
from pathlib import Path
import sys
import tempfile

root=Path(__file__).resolve().parents[2]
data=Path(os.getenv("DATA_DIR", "")).resolve()
temporary=(Path("/tmp").resolve(),Path(tempfile.gettempdir()).resolve())
if (os.getenv("FREQ_MOCK_MEMORY")!="1" or os.getenv("SARVAM_API_KEY")!="fixture-only-not-real"
    or not data.is_dir() or not any(data.is_relative_to(t) and data!=t for t in temporary)
    or any(os.getenv(k) for k in ("HOSTED","DATABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_KEY","SUPABASE_ANON_KEY","PUBLIC_ORIGIN","FREQ_SCHEDULER_SECRET"))):
    raise SystemExit("Refusing fake Memory Finder outside an isolated fixture")
sys.path.insert(0,str(root))
import httpx
import uvicorn
from backend import api, memory

unit=[1.0]+[0.0]*767

def fake_post(url,**kw):
    body=kw["json"]
    assert kw["headers"]["api-subscription-key"]=="fixture-only-not-real"
    if url=="https://api.sarvam.ai/v2/embeddings":
        assert body["model"]=="embeddinggemma-2" and body["input"][0].startswith("task: search result | query: ")
        assert all(x=="title: none | text: Fictional fixture transcript" for x in body["input"][1:])
        response={"model":"embeddinggemma-2","data":[{"index":i,"embedding":unit} for i in range(len(body["input"]))]}
    elif url=="https://api.sarvam.ai/v2/systemone":
        assert body["model"]=="sarvam-prism" and body["state"]=="Fictional fixture transcript"
        probs={k:(.94 if k=="memories" else .01) for k in memory.TOPICS}
        response={"model":"sarvam-prism","answers":{"topic":{"type":"choice","choice":"memories","probabilities":probs}}}
    else:
        raise AssertionError("Unexpected fixture outbound request")
    print("fake-memory:",url.rsplit("/",1)[-1],flush=True)
    return httpx.Response(200,json=response)

memory._post=fake_post
uvicorn.run(api.app,host="127.0.0.1",port=4187,access_log=False,proxy_headers=False)

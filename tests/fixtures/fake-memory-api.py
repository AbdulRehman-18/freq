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
from backend import api, memory, dictate, document_ai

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
# Never allow a live Dictate request from the guarded synthetic API, even
# when running an unrelated memory fixture test with a dummy provider key.
def fake_dictate(url,**kw):
    import io,wave,json
    assert os.getenv("FREQ_MOCK_DICTATE")=="1" and url==dictate.ENDPOINT
    assert kw["headers"]["api-subscription-key"]=="fixture-only-not-real"
    assert not kw["follow_redirects"] and not kw["trust_env"]
    assert kw["data"]["model"]==dictate.MODEL and kw["data"]["language_code"]=="en-IN"
    assert json.loads(kw["data"]["style"])=={"preset":"clean"}
    name,data,mime=kw["files"]["file"]
    with wave.open(io.BytesIO(data),"rb") as f:assert f.getframerate()==24000 and f.getnframes()<=720000
    print("fake-dictate: one bounded clip",flush=True)
    return httpx.Response(200,json={"model":dictate.MODEL,"text":"A polished fictional garden note.","transcript":"um, a fictional garden note","degraded":None})
dictate._post=fake_dictate
# Offline Document AI Parse/status/results fixture; never use real transport.
from uuid import uuid4
document_jobs={}
def fake_document(method,path,**kw):
    assert os.getenv("FREQ_MOCK_DOCUMENT")=="1"
    if method=="POST":
        assert path=="/parse" and len(kw["headers"]["Idempotency-Key"])==64
        assert kw["data"]=={"language":"en-IN","content_type":"handwritten","model":"sarvam-vision-v1","output_format":"json"}
        name,data,mime=kw["files"]["file"]
        assert name=="family-letter.jpg" and mime=="image/jpeg" and document_ai.image_header(data)=="mjpeg"
        job=str(uuid4());document_jobs[job]=0
        print("fake-document: parse",flush=True)
        return 201,{"job_id":job,"status":"pending"},None
    job,kind=path.strip("/").split("/")
    assert method=="GET" and job in document_jobs
    if kind=="status":
        document_jobs[job]+=1
        print("fake-document: status",flush=True)
        return 200,{"job_id":job,"pipeline":"digitise","status":"running" if document_jobs[job]==1 else "completed"},"3"
    assert kind=="results" and document_jobs[job]>=2 and kw["params"]=={"format":"json"}
    print("fake-document: results",flush=True)
    return 200,{"job_id":job,"type":"digitise","status":"completed","documents":[{"page_count":1,"pages":[{"page_num":1,"blocks":[
        {"text":"Fictional family recipe","layout_tag":"section-title","reading_order":1},
        {"text":"Add fresh herbs and stir slowly.","layout_tag":"paragraph","reading_order":2}
    ]}]}]},None
document_ai._transport=fake_document
uvicorn.run(api.app,host="127.0.0.1",port=4187,access_log=False,proxy_headers=False)

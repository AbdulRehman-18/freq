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
from backend import api, memory, dictate, document_ai, dubbing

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
# Content Studio is guarded in the same isolated synthetic runtime.
import json,math,struct
dub_jobs={}
def fake_dub(method,url,auth=True,**kw):
    assert os.environ.get("FREQ_MOCK_DUBBING")=="1" and url.startswith(dubbing.BASE)
    path=url.removeprefix(dubbing.BASE)
    def ok(data):return 200,json.dumps({"status":"success","data":data}).encode()
    if path=="/jobs":
        assert method=="POST" and auth
        assert kw["json"]=={"src_lang":"en-IN","target_langs":["hi-IN"],"export_options":["audio","vtt"],"voice_cloning":False,"voice_id":"ishita","num_speakers":1,"pace_preset":"normal","editor_flow":False,"job_name":"FREQ single voice"}
        job="dub_"+uuid4().hex;dub_jobs[job]=0
        print("fake-dubbing: create once",flush=True)
        return ok({"job_id":job,"upload_url":dubbing.BASE+"/uploads/"+job+"?sig=fixture","voice_cloning":False,"processing_started":False})
    if path.startswith("/uploads/"):
        job=path.split("/")[2].split("?")[0]
        assert method=="PUT" and not auth and job in dub_jobs
        assert kw["headers"]=={"Content-Type":"audio/wav","x-ms-blob-type":"BlockBlob"}
        assert 1<=dubbing.wav_duration(kw["content"])<=15
        print("fake-dubbing: upload once",flush=True)
        return 200,b""
    if path.startswith("/jobs/"):
        _,job,action=path.strip("/").split("/")
        assert auth and job in dub_jobs
        if action=="start":
            assert method=="POST" and dub_jobs[job]==0
            dub_jobs[job]=1;print("fake-dubbing: start once",flush=True)
            return ok({"job_id":job,"status":"processing"})
        assert method=="GET"
        if action=="live-status":
            dub_jobs[job]+=1
            return ok({"job_id":job,"status":"queued" if dub_jobs[job]==2 else "completed"})
        assert action=="export-status" and kw["params"]=={"limit":5}
        return ok({"exports":[{"target_language":"hi-IN","export_type":fmt,"status":"completed","is_stale":False,
          "download_url":dubbing.BASE+f"/exports/{job}/hi-IN/{fmt}?sig=fixture"} for fmt in ("audio","vtt")]})
    assert method=="GET" and not auth and path.startswith("/exports/")
    _,job,lang,fmt=path.strip("/").split("/")
    assert job in dub_jobs and lang=="hi-IN"
    if fmt=="audio?sig=fixture":
        # A synthetic PCM test signal, not any real voice or live provider output.
        return 200,dubbing.wav_source(b"".join(struct.pack("<h",int(1000*math.sin(i/18))) for i in range(3*24000)))
    assert fmt=="vtt?sig=fixture"
    return 200,b"WEBVTT\n\n00:00:00.000 --> 00:00:02.500\nFictional localized words.\n"
dubbing._transport=fake_dub
# Guarded real SDK + FREQ relay over a loopback WebSocket. All upstream
# interactions are fictional, and the UI clearly marks fixture mode.
from backend import voice_coach
import asyncio,base64
from contextlib import asynccontextmanager
if os.getenv("FREQ_MOCK_VOICE_COACH")=="1":
    assert os.getenv("SARVAM_VOICE_API_KEY")=="fixture-only-not-real"
    assert voice_coach.profile() and voice_coach.profile().app=="fixture-app"
    voice_coach.FIXTURE_MODE=True
    async def fake_coach_signed(cfg,nonce):
        assert cfg.app=="fixture-app" and cfg.version==7
        print("fake-coach: one signed session",flush=True)
        return voice_coach.signed_url("wss://apps.sarvam.ai/api/app-runtime/fixture?sig=mock",nonce)
    @asynccontextmanager
    async def fake_coach_upstream(url):
        assert url.startswith("wss://apps.sarvam.ai/api/app-runtime/fixture?sig=mock")
        class Provider:
            queue=asyncio.Queue()
            voiced=False
            async def send(self,raw):
                msg=json.loads(raw)
                if msg["type"]=="client.action.interaction_start":
                    assert msg["initial_language_name"] in ("English","Kannada")
                    await self.queue.put(json.dumps({"type":"server.action.interaction_connected","reference_id":"fixture-ref","interaction_id":"fixture-interaction"}))
                elif msg["type"]=="client.media.audio_chunk":
                    assert msg["sample_rate"]==16000 and len(base64.b64decode(msg["audio_base64"]))==640
                    if not self.voiced:
                        self.voiced=True
                        print("fake-coach: first valid PCM frame",flush=True)
                        await self.queue.put(json.dumps({"type":"server.event.transcription","role":"bot","content":"Tell me one little story from your day."}))
                        # Synthetic nonpersonal tone, not actual Sarvam narration.
                        raw=b"".join(struct.pack("<h",int(1200*math.sin(i/10))) for i in range(8000))
                        await self.queue.put(json.dumps({"type":"server.media.audio_chunk","audio_base64":base64.b64encode(raw).decode(),"status":"pending","format":"audio/wav","sample_rate":16000}))
                        await self.queue.put(json.dumps({"type":"server.media.audio_chunk","audio_base64":"","status":"completed","format":"audio/wav","sample_rate":16000}))
            async def recv(self):return await self.queue.get()
        try:yield Provider()
        finally:print("fake-coach: upstream closed",flush=True)
    voice_coach.fetch_signed=fake_coach_signed
    voice_coach.upstream=fake_coach_upstream
else:
    async def reject_coach(*a,**kw):raise AssertionError("No live voice request in fixture")
    voice_coach.fetch_signed=reject_coach
# Cowork's optional CLI is never contacted by this guarded fixture. Exercise
# the real identity/policy gate and JSONL validation with synthetic transport.
from backend import editorial
if os.getenv("FREQ_MOCK_COWORK")=="1":
    import hashlib
    cow_path=data/"fake-cowork-cli"
    cow_path.write_text("synthetic executable; not a real CLI")
    cow_path.chmod(0o700)
    policy={"version":1,"tool_choice":"none","builtin_tools":{k:False for k in editorial.TOOLS},
            "tool_policy":{"default":"deny","rules":[]},"limits":{"max_turns":1,"max_tool_calls_per_turn":0,"max_tokens_per_turn":8000,"max_output_tokens":1600}}
    config=editorial.Profile("fixture-only-not-real","fixture-cowork",cow_path,hashlib.sha256(cow_path.read_bytes()).hexdigest(),editorial.fingerprint(policy))
    editorial.FIXTURE_MODE=True
    editorial.profile=lambda:config
    def fake_cowork_read(cfg,path):
        assert cfg is config
        if path=="/v2/agents/fixture-cowork":return {"id":"fixture-cowork","scope":"user","isOwnedByMe":True,"agentTypes":["cowork_agent"]}
        assert path=="/v1/agents/fixture-cowork/settings"
        return {"warnings":[],"settings":policy}
    def fake_cowork_turn(cfg,prompt):
        p=editorial.sample_packet();assert prompt==p["prompt"] and cfg is config
        raw=json.dumps({"packet_id":p["packet_id"],"summary":"The proposed sale is unsupported.","issues":[{"category":"unsupported_claim","severity":"review","evidence":"We sold every plant.","note":"The source does not mention a sale."}]})
        print("fake-cowork: verified immutable packet",flush=True)
        return "\n".join(json.dumps(e) for e in ({"type":"text","delta":raw},{"type":"done","session_id":"fixture-session","finish_reason":"stop","final_output":raw}))
    editorial._read=fake_cowork_read
    editorial._cli=fake_cowork_turn
else:
    editorial.profile=lambda:None
uvicorn.run(api.app,host="127.0.0.1",port=4187,access_log=False,proxy_headers=False)

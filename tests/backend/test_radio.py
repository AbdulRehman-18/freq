import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

# Never run integration tests against hosted services.
temp = TemporaryDirectory()
os.environ["DATA_DIR"] = temp.name
for key in ["HOSTED", "DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_KEY", "SUPABASE_ANON_KEY", "PUBLIC_ORIGIN", "SARVAM_API_KEY", "FREQ_SCHEDULER_SECRET","SARVAM_VOICE_API_KEY","SARVAM_VOICE_ORG_ID","SARVAM_VOICE_WORKSPACE_ID","SARVAM_VOICE_APP_ID","SARVAM_VOICE_VERSION","FREQ_VOICE_COACH_ENABLED","FREQ_VOICE_COACH_LANGUAGES","FREQ_COWORK_ENABLED","SARVAM_COWORK_API_KEY","SARVAM_COWORK_AGENT_ID","FREQ_COWORK_CLI_PATH","FREQ_COWORK_CLI_SHA256","FREQ_COWORK_SETTINGS_SHA256"]:
    os.environ.pop(key, None)
from fastapi.testclient import TestClient

from backend import api, worker

sample = (Path(__file__).resolve().parents[2] / "samples" / "mum.mp3").read_bytes()


def account():
    c = TestClient(api.app)
    c.headers.update({"authorization": "Bearer " + uuid4().hex, "x-freq": "1"})
    return c


def station(c):
    return c.post(
        "/stations",
        json=dict(
            name="Test", freq=99.9, zone="UTC", alarm="00:00", lang="hi-IN"
        ),
    ).json()


def join(c, s, other):
    token = c.post(f"/stations/{s}/invites").json()
    assert other.post("/invites/redeem", data={"token": token}).json() == s


def send(c, path, key=None, ai=False):
    return c.post(
        path,
        files={"audio": ("sample.mp3", sample, "audio/mpeg")},
        data=dict(request_id=key or uuid4().hex, consent=str(ai), offset="0.25"),
    )


def test_private_flow(monkeypatch):
    monkeypatch.setattr(worker, "KEY", "dummy")
    calls = []
    monkeypatch.setattr(worker, "call", lambda *a, **kw: calls.append(a) or {})
    host, author, listener, outside = [account() for _ in range(4)]
    s = station(host)
    join(host, s, author)
    join(host, s, listener)
    base = f"/stations/{s}"
    assert outside.get(base + "/episodes").status_code == 403
    assert host.post(base + "/episodes").json() is None
    req = uuid4().hex
    d = send(author, base + "/drops", req).json()
    assert send(author, base + "/drops", req).json() == d
    assert listener.post(base + "/episodes").status_code == 403
    e = host.post(base + "/episodes").json()
    late = send(author, base + "/drops").json()
    worker.tick()
    assert host.post(base + "/episodes").json() == e
    assert len(host.get(base + "/episodes").json()) == 1
    assert listener.get("/audio/" + e).headers["content-type"] == "audio/mpeg"
    assert outside.get("/audio/" + e).status_code == 403
    assert send(listener, f"/segments/{late}/replies").status_code == 403
    r = send(listener, f"/segments/{d}/replies", ai=True).json()
    assert host.get("/replies").json() == []
    assert host.get("/audio/" + r).status_code == 403
    assert author.get("/replies").json()[0]["source"] == d
    assert listener.get("/audio/" + r).is_success
    listener_id = listener.get("/state").json()["id"]
    old_invite=host.post(base+"/invites").json()
    assert host.delete(base + "/members/" + listener_id).is_success
    assert listener.post("/invites/redeem",data={"token":old_invite}).status_code==403
    assert listener.get("/audio/" + e).status_code == 403
    assert listener.get("/audio/" + r).status_code == 403
    assert author.get("/audio/" + r).status_code == 403
    assert author.delete("/drops/" + d).is_success
    assert host.get("/audio/" + e).status_code == 403
    assert author.get("/audio/" + r).status_code == 403
    assert calls == []
    author.delete("/drops/" + late)


def test_delete_during_render_and_timeout(monkeypatch):
    host = account()
    s = station(host)
    base = f"/stations/{s}"
    a = send(host, base + "/drops", ai=True).json()
    b = send(host, base + "/drops").json()
    e = host.post(base + "/episodes").json()
    original = worker.save

    def interrupt(data):
        assert host.delete("/drops/" + a).is_success
        return original(data)

    monkeypatch.setattr(worker, "save", interrupt)
    attempts = []

    def timeout(*args, **kwargs):
        attempts.append(1)
        raise worker.httpx.ReadTimeout("test")

    monkeypatch.setattr(worker, "KEY", "dummy")
    monkeypatch.setattr(worker.httpx, "post", timeout)
    monkeypatch.setattr(worker.time, "sleep", lambda t: None)
    worker.tick(False)
    assert len(attempts) == 6
    assert host.get("/audio/" + e).status_code == 403
    monkeypatch.setattr(worker, "save", original)
    worker.tick(False)
    assert host.get("/audio/" + e).is_success
    assert a not in host.get("/episodes/" + e).text
    assert b in host.get("/episodes/" + e).text


def test_revocation():
    owner, other = account(), account()
    s = station(owner)
    base = f"/stations/{s}/invites"
    token = owner.post(base).json()
    owner.delete(base + "/" + api.digest(token))
    assert other.post("/invites/redeem", data={"token": token}).status_code == 403


def test_mixed_consent_daily_show(monkeypatch):
    host = account()
    s = station(host)
    base = f"/stations/{s}"
    opted = send(host, base + "/drops", ai=True).json()
    private = send(host, base + "/drops").json()
    sent = []

    def provider(e, path, **args):
        sent.append(path)
        if path == "speech-to-text":
            return {"transcript": "A fictional greeting"}
        if path == "translate":
            return {
                "translated_text": {"hi-IN": "नमस्ते", "kn-IN": "ನಮಸ್ಕಾರ"}[
                    args["json"]["target_language_code"]
                ]
            }
        if path == "v2/chat/completions":
            assert args["json"]["reasoning_effort"] == "none"
            assert args["json"]["max_tokens"] == 128
            assert args["json"]["response_format"] == {"type":"json_object"}
            return {
                "choices": [
                    {"message": {"content": '{"id":"wrong","choice":"invented quote"}'}}
                ]
            }
        if path == "text-to-speech":
            assert args["json"]["language_code"] == "hi-IN"
            assert "target_language_code" not in args["json"]
            assert args["json"]["text"] == worker.lines[1][0]
            return {"audios": [worker.base64.b64encode(sample).decode()]}
        raise AssertionError(path)

    monkeypatch.setattr(worker, "call", provider)
    monkeypatch.setattr(worker, "KEY", "dummy")
    e = host.post(base+"/episodes").json()
    worker.tick(False)
    assert host.get(base+"/episodes").json()[0]["id"]==e
    parts = api.json.loads(host.get("/episodes/" + e).json()["manifest"])
    assert [p["id"] for p in parts] == ["host-" + opted, opted, private]
    assert parts[1]["captions"] == {"en-IN":"A fictional greeting","hi-IN":"नमस्ते"}
    assert parts[2]["captions"] == {}
    assert "host" not in parts[1] and "host" not in parts[2]
    assert parts[1]["end"] == parts[2]["start"]
    assert parts[0]["name"]=="FREQ." and parts[0]["author"]==""
    assert parts[0]["start"]==0 and 0<parts[0]["end"]<=20
    assert parts[0]["end"]==parts[1]["start"] and all(p["end"]>p["start"] for p in parts)
    assert host.get("/audio/"+e).headers["content-type"]=="audio/mpeg"
    assert sent == [
        "speech-to-text",
        "translate",
        "v2/chat/completions",
        "text-to-speech",
    ]

def test_configuration_and_request_boundary():
    from backend.server_security import hosted_config, storage_headers, MAX_CONTROL_BODY
    import pytest
    for env in ({"HOSTED":"1"}, {"SUPABASE_URL":"https://example.invalid"}):
        with pytest.raises(RuntimeError):
            hosted_config(env)
    env = {"HOSTED":"1","SUPABASE_URL":"https://project.example.invalid",
           "DATABASE_URL":"postgresql+psycopg://test:test@db.example.invalid/freq?sslmode=require",
           "SUPABASE_SERVICE_KEY":"sb_secret_dummy","SUPABASE_ANON_KEY":"sb_publishable_dummy",
           "PUBLIC_ORIGIN":"https://radio.example.invalid"}
    assert hosted_config(env).origin == "https://radio.example.invalid"
    for change in ({"PUBLIC_ORIGIN":"http://radio.example.invalid"},
                   {"SUPABASE_ANON_KEY":"sb_secret_dummy"},
                   {"DATABASE_URL":"postgresql+psycopg://test@db.example.invalid/freq?sslmode=disable"}):
        with pytest.raises(RuntimeError):
            hosted_config({**env,**change})
    assert storage_headers("sb_secret_dummy") == {"apikey":"sb_secret_dummy"}
    assert storage_headers("old.jwt.key")["Authorization"] == "Bearer old.jwt.key"
    c = account()
    assert c.get("/config").json() == {"mode":"demo","url":"","key":"","ai_configured":False,"realtime_configured":False,"voice_coach_languages":[],"voice_coach_fixture":False}
    assert c.get("/state",headers={"host":"evil.invalid"}).status_code == 403
    assert c.post("/profile",headers={"Origin":"https://evil.invalid"},data={"name":"A"}).status_code == 403
    assert c.post("/profile",headers={"x-freq":""},data={"name":"A"}).status_code == 403
    assert c.post("/profile",content=b"x"*(MAX_CONTROL_BODY+1)).status_code == 413
    assert c.post("/profile",content=iter([b"x"*65536,b"x"*65536])).status_code == 413
    r = c.get("/state")
    assert r.headers["cache-control"] == "private, no-store"
    assert r.headers["content-security-policy"].find("frame-ancestors 'none'") >= 0
    assert c.get("/state",headers={"authorization":"Bearer sample-invalid"}).status_code == 401


def test_media_idempotency_scope_and_staging():
    c = account()
    s, other = station(c), station(c)
    req = uuid4().hex
    d = send(c,f"/stations/{s}/drops",req).json()
    assert send(c,f"/stations/{other}/drops",req).status_code == 409
    assert send(c,f"/stations/{s}/drops",req).json() == d
    assert c.delete("/drops/"+d).is_success
    assert send(c,f"/stations/{s}/drops",req).status_code == 409
    with api.transaction(write=False) as q:
        assert not q("select * from object_staging")
    key = api.stage(b"orphan test")
    assert api.obj(key) == b"orphan test"
    with api.transaction() as q:
        q("update object_staging set expires=0 where audio=:k",k=key)
    api.clean()
    assert not (api.root/key).exists()
    with api.transaction(write=False) as q:
        assert not q("select * from object_staging where audio=:k",k=key)
        assert not q("select * from garbage where audio=:k",k=key)


def test_stale_worker_fence(monkeypatch):
    c = account()
    s = station(c)
    send(c,f"/stations/{s}/drops")
    eid = c.post(f"/stations/{s}/episodes").json()
    with api.transaction() as q:
        first = q("update episodes set status='working',attempts=1 where id=:id returning *",id=eid)[0]
        q("update episodes set attempts=2 where id=:id",id=eid)
    sent = []
    monkeypatch.setattr(worker.httpx,"post",lambda *a,**k: sent.append(1))
    assert worker.call(first,"text-to-speech") == {}
    assert not sent
    worker.produce(first)
    with api.transaction(write=False) as q:
        e = q("select status,audio,attempts from episodes where id=:id",id=eid)[0]
    assert e == {"status":"working","audio":None,"attempts":2}
    with api.transaction() as q:
        q("update episodes set lease=0 where id=:id",id=eid)
    worker.tick(False)
    assert c.get("/audio/"+eid).is_success
    assert c.get("/healthz").json()["worker_recent"]


def test_revocation_during_storage_read(monkeypatch):
    owner, other = account(), account()
    s = station(owner)
    join(owner,s,other)
    send(owner,f"/stations/{s}/drops")
    e = owner.post(f"/stations/{s}/episodes").json()
    worker.tick(False)
    person = other.get("/state").json()["id"]
    original = api.obj
    def race(key, method="GET", data=None):
        if method=="GET":
            assert owner.delete(f"/stations/{s}/members/{person}").is_success
        return original(key,method,data)
    monkeypatch.setattr(api,"obj",race)
    assert other.get("/audio/"+e).status_code==403

def test_hosted_auth_and_private_storage_contract(monkeypatch):
    from backend.server_security import hosted_config
    from contextlib import contextmanager
    import httpx
    ctx = hosted_config({
        "HOSTED":"1","SUPABASE_URL":"https://example.invalid",
        "DATABASE_URL":"postgresql+psycopg://example:dummy@db.invalid/freq",
        "SUPABASE_SERVICE_KEY":"sb_secret_dummy","SUPABASE_ANON_KEY":"sb_publishable_dummy",
        "PUBLIC_ORIGIN":"https://radio.invalid",
    })
    monkeypatch.setattr(api,"hosted",ctx)
    monkeypatch.setattr(api,"url",ctx.url)
    monkeypatch.setattr(api,"service",ctx.service_key)
    monkeypatch.setattr(api,"public_key",ctx.public_key)
    observed=[]
    identity=str(uuid4())
    def fake_get(url,headers,**kwargs):
        observed.append((url,headers.copy()))
        request=httpx.Request("GET",url)
        if url.endswith("/auth/v1/user"):
            if headers["Authorization"]=="Bearer allowed-jwt":
                return httpx.Response(200,json={"id":identity},request=request)
            return httpx.Response(401,request=request)
        from backend.server_security import MAX_STORAGE_BYTES, STORAGE_MIME_TYPES
        return httpx.Response(200,json={"id":"freq","name":"freq","public":False,"type":"STANDARD","versioning_status":"DISABLED","file_size_limit":MAX_STORAGE_BYTES,"allowed_mime_types":list(STORAGE_MIME_TYPES)},request=request)
    def fake_request(method,url,headers,**kwargs):
        observed.append((method,url,headers.copy(),kwargs))
        return httpx.Response(200,request=httpx.Request(method,url))
    @contextmanager
    def fake_stream(method,url,headers,**kwargs):
        observed.append((method,url,headers.copy(),kwargs))
        yield httpx.Response(200,content=b"fixture",request=httpx.Request(method,url))
    monkeypatch.setattr(api.httpx,"get",fake_get)
    monkeypatch.setattr(api.httpx,"request",fake_request)
    monkeypatch.setattr(api.httpx,"stream",fake_stream)
    c=account()
    assert c.get("/state").status_code==401
    c.headers["authorization"]="Bearer allowed-jwt"
    state=c.get("/state").json()
    assert state["id"]==identity and state["stations"]==[]
    assert observed[-1][1]=={"apikey":"sb_publishable_dummy","Authorization":"Bearer allowed-jwt"}
    assert c.get("/config").json()=={"mode":"hosted","url":"https://example.invalid","key":"sb_publishable_dummy","ai_configured":False,"realtime_configured":False,"voice_coach_languages":[],"voice_coach_fixture":False}
    api.verify_private_bucket()
    identifier=uuid4().hex
    api.obj(identifier,"POST",b"fixture")
    assert observed[-1][1].endswith("/storage/v1/object/freq/"+identifier)
    assert observed[-1][2]["x-upsert"]=="false"
    assert "Authorization" not in observed[-1][2]
    assert api.obj(identifier)==b"fixture"
    assert observed[-1][1].endswith("/storage/v1/object/authenticated/freq/"+identifier)
    api.obj(identifier,"DELETE")
    assert observed[-1][3]["json"]=={"prefixes":[identifier]}

def test_manual_failed_retry_fences_old_attempt_number(monkeypatch):
    c=account()
    sid=station(c)
    send(c,f"/stations/{sid}/drops")
    eid=c.post(f"/stations/{sid}/episodes").json()
    with api.transaction() as q:
        stale=q("update episodes set status='working',attempts=1 where id=:id returning *",id=eid)[0]
        q("update episodes set status='failed',attempts=3 where id=:id",id=eid)
    assert c.post(f"/stations/{sid}/episodes").json()==eid
    with api.transaction() as q:
        fresh=q("update episodes set status='working',attempts=1 where id=:id returning *",id=eid)[0]
    assert fresh["attempts"]==stale["attempts"]==1
    assert fresh["revision"]==stale["revision"]+1
    sent=[]
    monkeypatch.setattr(worker.httpx,"post",lambda *a,**k:sent.append(1))
    assert worker.call(stale,"text-to-speech")=={} and not sent
    worker.produce(stale)
    with api.transaction(write=False) as q:
        row=q("select status,revision,audio from episodes where id=:id",id=eid)[0]
        assert row=={"status":"working","revision":fresh["revision"],"audio":None}
    worker.produce(fresh)
    assert c.get("/audio/"+eid).is_success

def test_first_transition_is_bounded_and_applied(monkeypatch):
    record={"id":"synthetic","consent":1,"lang":"en-IN"}
    seen=[]
    def provider(e,path,**kwargs):
        seen.append(path)
        if path=="v2/chat/completions":
            body=kwargs["json"]
            assert body["max_tokens"]==128 and body["reasoning_effort"]=="none"
            payload=api.json.loads(body["messages"][1]["content"])
            assert payload["allowed_choices"]==[0,1]
            return {"choices":[{"message":{"content":'{"id":"synthetic","choice":1}'}}]}
        if path=="text-to-speech":
            assert kwargs["json"]["text"]==worker.lines[1][1]
            return {"audios":[worker.base64.b64encode(sample).decode()]}
        raise AssertionError(path)
    monkeypatch.setattr(worker,"KEY","dummy")
    monkeypatch.setattr(worker,"call",provider)
    line,pcm=worker.host({},record,{"en-IN":"Fictional"},"hi-IN",0)
    assert line==worker.lines[1][1] and len(pcm)>0
    assert seen==["v2/chat/completions","text-to-speech"]

def test_private_bucket_metadata_policy():
    from backend.server_security import MAX_STORAGE_BYTES, STORAGE_MIME_TYPES, valid_private_bucket
    expected={"id":"freq","name":"freq","public":False,"type":"STANDARD",
              "versioning_status":"DISABLED","file_size_limit":MAX_STORAGE_BYTES,
              "allowed_mime_types":list(STORAGE_MIME_TYPES)}
    assert valid_private_bucket(expected)
    for other in ({"id":"other"},{"public":True},{"type":"ANALYTICS"},
                  {"versioning_status":"ENABLED"},{"versioning_enabled":True},
                  {"versioning_status":"SUSPENDED"},{"file_size_limit":None},
                  {"file_size_limit":MAX_STORAGE_BYTES+1},{"allowed_mime_types":["audio/mpeg"]},
                  {"allowed_mime_types":["*/*"]},{"allowed_mime_types":None}):
        assert not valid_private_bucket({**expected,**other})


def test_all_supported_language_workflows_and_cost_bounded_cache(monkeypatch):
    """Real API + worker + composed audio using controlled synthetic provider
    responses. This confirms requests/permissions and each locale's pipeline,
    not live provider recognition or voice quality."""
    from backend.language_support import PROFILES, LANGS, caption_targets
    import base64, json
    assert len(LANGS)==11 and "od-IN" in LANGS and "or-IN" not in LANGS
    assert len(set(LANGS))==11
    monkeypatch.setattr(worker,"KEY","fictional-test-key")
    monkeypatch.setattr(worker,"AI_BLOCKED_UNTIL",0.0)
    for i,source in enumerate(LANGS):
        selected=LANGS[(i+1)%len(LANGS)]
        client=account()
        config=dict(name="Fictional locale test",freq=97.5,zone="UTC",alarm="20:00",lang=selected)
        created=client.post("/stations",json=config);assert created.is_success
        sid=created.json();base=f"/stations/{sid}"
        drop=client.post(base+"/drops",files={"audio":("fictional.mp3",sample,"audio/mpeg")},data={"request_id":uuid4().hex,"consent":"true","lang":source});assert drop.is_success
        real_id=drop.json();expected_targets=caption_targets(source,selected);calls=[]
        def provider(e,path,**args):
            calls.append((path,args.get("json",{}).get("target_language_code")))
            if path=="speech-to-text":
                assert args["data"]=={"model":"saaras:v4","mode":"codemix","language_code":source}
                assert args["files"]["file"][0]=="clip.wav"
                return {"transcript":PROFILES[source]["host"][1]}
            if path=="translate":
                body=args["json"];t=body["target_language_code"]
                assert t in expected_targets and t!=source and body["source_language_code"]==source
                assert body["model"]=="sarvam-translate:v1" and body["input"]==PROFILES[source]["host"][1]
                return {"translated_text":PROFILES[t]["host"][1]}
            if path=="v2/chat/completions":
                body=args["json"];payload=json.loads(body["messages"][1]["content"])
                assert body["model"]=="sarvam-105b" and body["reasoning_effort"]=="none"
                assert payload["id"]==real_id and payload["options"]==PROFILES[selected]["host"] and payload["allowed_choices"]==[0,1]
                assert payload["transcript"]==PROFILES[source]["host"][1]
                return {"choices":[{"message":{"content":json.dumps({"id":real_id,"choice":1})}}]}
            if path=="text-to-speech":
                assert args["json"]["model"]=="bulbul:v3" and args["json"]["language_code"]==selected
                assert args["json"]["text"]==PROFILES[selected]["host"][1]
                return {"audios":[base64.b64encode(sample).decode()]}
            raise AssertionError(path)
        monkeypatch.setattr(worker,"call",provider)
        eid=client.post(base+"/episodes").json();worker.tick(False)
        e=client.get("/episodes/"+eid);assert e.is_success and e.json()["status"]=="ready"
        parts=json.loads(e.json()["manifest"]);assert [p["id"] for p in parts]==["host-"+real_id,real_id]
        assert parts[0]["captions"]=={selected:PROFILES[selected]["host"][1]}
        assert parts[0]["end"]==parts[1]["start"] and parts[0]["end"]>0
        assert set(parts[1]["captions"])=={source,*expected_targets}
        assert len(calls)==3+len(expected_targets)
        assert [t for path,t in calls if path=="translate"]==list(expected_targets)
        assert client.get("/audio/"+eid).headers["content-type"]=="audio/mpeg"
        # Cached caption variants are not re-requested on a later regeneration.
        with api.transaction(write=False) as q:
            row=q("select * from drops where id=:id",id=real_id)[0];stored=json.loads(row["captions"])
        assert stored==parts[1]["captions"]
        before=len(calls);assert worker.captions({},row,b"",selected)==stored;assert len(calls)==before
    # Reject incorrect endpoint code and non-supported languages at both boundaries.
    c=account();config=dict(name="Locale rejection",freq=90.2,zone="UTC",alarm="20:00",lang="or-IN")
    assert c.post("/stations",json=config).status_code==422
    config['lang']='od-IN';sid=c.post("/stations",json=config).json()
    assert c.post(f"/stations/{sid}/drops",files={"audio":("fictional.mp3",sample,"audio/mpeg")},data={"request_id":uuid4().hex,"consent":"true","lang":"fr-FR"}).status_code==422


def test_sarvam_attempt_budget_and_quota_failure_stop(monkeypatch):
    client=account();sid=station(client);drop=send(client,f"/stations/{sid}/drops",ai=True);assert drop.is_success
    eid=client.post(f"/stations/{sid}/episodes").json()
    with api.transaction() as q:
        q("update episodes set status='working',attempts=1,calls=:n where id=:e",n=worker.MAX_AI_CALLS_PER_EPISODE,e=eid)
        e=q("select * from episodes where id=:e",e=eid)[0]
    monkeypatch.setattr(worker,"KEY","fictional-test-key")
    actual=[]
    class Exhausted:
        status_code=402
        is_success=False
    def provider(*args,**kwargs):
        actual.append('mock quota response');return Exhausted()
    monkeypatch.setattr(worker.httpx,"post",provider)
    assert worker.call(e,"translate",json={})=={} and actual==[]
    with api.transaction() as q:
        q("update episodes set calls=0 where id=:e",e=eid)
    assert worker.call(e,"translate",json={})=={} and len(actual)==1
    assert worker.call(e,"text-to-speech",json={})=={} and len(actual)==1
    with api.transaction() as q:
        row=q("select calls from episodes where id=:e",e=eid)[0];assert row['calls']==1
        q("update episodes set status='failed',lease=0 where id=:e",e=eid)


def test_station_creation_idempotency_and_valid_names():
    owner,other=account(),account()
    rid=uuid4().hex
    payload=dict(name="  Fixture Family  ",freq=99.9,zone="UTC",alarm="20:00",lang="en-IN",request_id=rid)
    first=owner.post("/stations",json=payload);assert first.is_success
    sid=first.json()
    assert owner.post("/stations",json=payload).json()==sid
    assert owner.post("/stations",json={**payload,"name":"Different retry content"}).json()==sid
    rows=[s for s in owner.get("/state").json()["stations"] if s["id"]==sid]
    assert len(rows)==1 and rows[0]["name"]=="Fixture Family" and len(rows[0]["members"])==1
    other_id=other.post("/stations",json=payload).json();assert other_id!=sid
    assert owner.post("/stations",json={**payload,"request_id":uuid4().hex,"name":"   "}).status_code==422
    assert owner.post("/profile",data={"name":" \t "}).status_code==422
    assert owner.post("/profile",data={"name":"  Fictional Host "}).is_success
    assert owner.get("/state").json()["name"]=="Fictional Host"


def test_station_timezone_canonical_alias_invalid_and_local_schedule():
    from datetime import datetime, timezone
    c=account()
    initial=len(c.get("/state").json()["stations"])
    payload=dict(name="Timezone fixture",freq=98.9,zone="Etc/Unknown",alarm="20:00",lang="en-IN")
    invalid=c.post("/stations",json=payload)
    assert invalid.status_code==422 and "time zone" in invalid.json()["detail"].lower()
    assert len(c.get("/state").json()["stations"])==initial
    sid=c.post("/stations",json={**payload,"zone":"Asia/Calcutta"}).json()
    row=next(s for s in c.get("/state").json()["stations"] if s["id"]==sid)
    assert row["zone"]=="Asia/Kolkata"
    before=api.due_broadcast(row,now=datetime(2027,1,1,14,29,tzinfo=timezone.utc))
    after=api.due_broadcast(row,now=datetime(2027,1,1,14,30,tzinfo=timezone.utc))
    assert before[0]=="2026-12-31" and after==("2027-01-01",datetime(2027,1,1,14,30,tzinfo=timezone.utc).timestamp())
    assert c.post(f"/stations/{sid}/settings",json={**payload,"zone":"Etc/Unknown"}).status_code==422
    assert next(s for s in c.get("/state").json()["stations"] if s["id"]==sid)["zone"]=="Asia/Kolkata"
    assert c.post(f"/stations/{sid}/settings",json={**payload,"zone":"UTC"}).is_success
    assert next(s for s in c.get("/state").json()["stations"] if s["id"]==sid)["zone"]=="UTC"


def test_invitation_exhaustion_idempotence_revocation_and_stale_remove():
    owner,guest,stranger=account(),account(),account()
    sid=station(owner);base=f"/stations/{sid}"
    token=owner.post(base+"/invites").json()
    with api.transaction() as q:q("update invites set remaining=1 where token=:t",t=api.digest(token))
    assert guest.post("/invites/redeem",data={"token":token}).json()==sid
    assert guest.post("/invites/redeem",data={"token":token}).json()==sid
    assert stranger.post("/invites/redeem",data={"token":token}).status_code==403
    with api.transaction(write=False) as q:assert q("select remaining from invites where token=:t",t=api.digest(token))[0]["remaining"]==0
    assert owner.delete(base+"/invites/"+api.digest(token)).is_success
    assert guest.post("/invites/redeem",data={"token":token}).status_code==403
    replacement=owner.post(base+"/invites").json()
    assert owner.delete(base+"/members/"+uuid4().hex).status_code==404
    assert stranger.post("/invites/redeem",data={"token":replacement}).json()==sid
    assert owner.delete(base+"/membership").status_code==409


def test_station_schedule_catchup_cutoff_and_one_episode_per_local_day():
    from datetime import datetime
    from zoneinfo import ZoneInfo
    c=account()
    s=c.post("/stations",json=dict(name="Schedule fixture",freq=98.1,zone="UTC",alarm="20:00",lang="en-IN")).json()
    base=f"/stations/{s}"
    early=send(c,base+"/drops").json();late=send(c,base+"/drops").json()
    utc=ZoneInfo("UTC")
    with api.transaction() as q:
        station_row=q("select * from stations where id=:s",s=s)[0]
        q("update drops set created=:t where id=:d",t=datetime(2027,1,1,19,59,tzinfo=utc).timestamp(),d=early)
        q("update drops set created=:t where id=:d",t=datetime(2027,1,1,20,1,tzinfo=utc).timestamp(),d=late)
        wake=datetime(2027,1,2,9,tzinfo=utc)
        eid=api.queue(q,station_row,now=wake)
        assert eid and api.queue(q,station_row,now=wake)==eid
        assert q("select day from episodes where id=:e",e=eid)[0]["day"]=="2027-01-01"
        assert q("select episode from drops where id=:d",d=early)[0]["episode"]==eid
        assert q("select episode from drops where id=:d",d=late)[0]["episode"] is None
        second=api.queue(q,station_row,now=datetime(2027,1,2,21,tzinfo=utc))
        assert second and second!=eid
        assert q("select day from episodes where id=:e",e=second)[0]["day"]=="2027-01-02"
        assert q("select episode from drops where id=:d",d=late)[0]["episode"]==second
        # Keep simulated future jobs from leaking into other test cases.
        q("update episodes set status='failed' where station=:s",s=s)
    from datetime import timezone
    local={"zone":"America/New_York","alarm":"02:30"}
    before=api.due_broadcast(local,now=datetime(2027,3,14,7,20,tzinfo=timezone.utc))
    after=api.due_broadcast(local,now=datetime(2027,3,14,7,31,tzinfo=timezone.utc))
    assert before[0]=="2027-03-13" and after[0]=="2027-03-14"


def claim_fixture(eid):
    with api.transaction() as q:
        return q("update episodes set status='working',attempts=attempts+1,lease=:l where id=:e returning *",e=eid,l=api.time.time()+worker.LEASE_SECONDS)[0]


def test_withdraw_consent_invalidates_old_audio_and_rebuilds_originals(monkeypatch):
    owner,guest=account(),account();sid=station(owner);base=f"/stations/{sid}"
    consented=send(owner,base+"/drops",ai=True).json()
    private=send(owner,base+"/drops").json()
    eid=owner.post(base+"/episodes").json();assert eid
    requests=[]
    def provider(e,path,**kwargs):
        requests.append(path)
        if path=="speech-to-text":return {"transcript":"A fictional sentence"}
        if path=="translate":return {"translated_text":"Synthetic caption"}
        if path=="v2/chat/completions":return {}
        if path=="text-to-speech":return {"audios":[worker.base64.b64encode(sample).decode()]}
        raise AssertionError(path)
    monkeypatch.setattr(worker,"KEY","fixture")
    monkeypatch.setattr(worker,"call",provider)
    initial=claim_fixture(eid);worker.produce(initial)
    assert owner.get("/audio/"+eid).is_success and requests
    assert guest.post("/drops/"+consented+"/withdraw-consent",json={}).status_code==403
    assert owner.post("/drops/"+consented+"/withdraw-consent",json={}).is_success
    assert owner.get("/audio/"+eid).status_code==403
    with api.transaction(write=False) as q:
        latest=q("select status,revision,audio from episodes where id=:e",e=eid)[0]
        drop=q("select consent,captions,original from drops where id=:d",d=consented)[0]
    assert latest==dict(status="queued",revision=initial["revision"]+1,audio=None)
    assert drop["consent"]==0 and drop["captions"]=="{}" and api.obj(drop["original"])==sample
    assert owner.post("/drops/"+consented+"/withdraw-consent",json={}).is_success
    with api.transaction(write=False) as q:assert q("select revision from episodes where id=:e",e=eid)[0]["revision"]==latest["revision"]
    requests.clear();worker.produce(claim_fixture(eid))
    result=owner.get("/episodes/"+eid).json()
    parts=api.json.loads(result["manifest"])
    assert [p["id"] for p in parts]==[consented,private]
    assert all(p["captions"]=={} and "host" not in p for p in parts)
    assert requests==[] and owner.get("/audio/"+eid).is_success


def test_reply_sender_deletion_and_member_leave_privacy(monkeypatch):
    owner,guest,outsider=account(),account(),account()
    sid=station(owner);base=f"/stations/{sid}"
    old=owner.post(base+"/invites").json()
    assert guest.post("/invites/redeem",data={"token":old}).json()==sid
    source=send(owner,base+"/drops").json();eid=owner.post(base+"/episodes").json()
    monkeypatch.setattr(worker,"KEY",None)
    worker.produce(claim_fixture(eid))
    req=uuid4().hex
    reply=send(guest,"/segments/"+source+"/replies",req,True).json()
    assert owner.get("/audio/"+reply).is_success
    assert outsiders_status(outsider,reply)==403
    assert owner.delete("/replies/"+reply).status_code==403
    assert guest.delete("/replies/"+reply).is_success
    assert guest.get("/audio/"+reply).status_code==403
    assert owner.get("/audio/"+reply).status_code==403
    assert send(guest,"/segments/"+source+"/replies",req).status_code==409
    own=send(guest,base+"/drops").json()
    assert guest.delete(base+"/membership").is_success
    assert guest.get(base+"/episodes").status_code==403
    assert guest.get("/audio/"+eid).status_code==403
    assert guest.post("/invites/redeem",data={"token":old}).status_code==403
    assert owner.get("/audio/"+eid).is_success
    assert all(d["id"]!=own for s in owner.get("/state").json()["stations"] for d in s["drops"])
    with api.transaction(write=False) as q:assert not q("select id from drops where id=:d",d=own)
    new=owner.post(base+"/invites").json();assert guest.post("/invites/redeem",data={"token":new}).json()==sid


def outsiders_status(client,reply):
    return client.get("/audio/"+reply).status_code


def test_renewable_lease_and_unspoken_failed_ai_host(monkeypatch):
    c=account();sid=station(c);base=f"/stations/{sid}"
    d=send(c,base+"/drops",ai=True).json();eid=c.post(base+"/episodes").json()
    e=claim_fixture(eid)
    with api.transaction() as q:q("update episodes set lease=0 where id=:e",e=eid)
    assert worker.renew_lease(e)
    with api.transaction(write=False) as q:
        assert q("select lease from episodes where id=:e",e=eid)[0]["lease"]>api.time.time()+200
        assert q("select status from service_status where name='worker'")[0]["status"]=="online"
    calls=[]
    def unavailable(e,path,**args):
        calls.append(path)
        if path=="speech-to-text":return {"transcript":"Fictional actual caption"}
        if path=="translate":return {"translated_text":"Fictional translated caption"}
        return {} # TTS unavailable, never display hypothetical host words.
    monkeypatch.setattr(worker,"KEY","fixture")
    monkeypatch.setattr(worker,"call",unavailable)
    worker.produce(e)
    parts=api.json.loads(c.get("/episodes/"+eid).json()["manifest"])
    assert len(parts)==1 and parts[0]["id"]==d and "host" not in parts[0]
    assert parts[0]["start"]==0 and parts[0]["end"]>0
    assert c.get("/audio/"+eid).headers["content-type"]=="audio/mpeg"
    assert parts[0]["captions"]["en-IN"]=="Fictional actual caption"
    assert "text-to-speech" in calls and not worker.renew_lease(e)

def test_signed_scheduler_is_due_only_and_idempotent(monkeypatch,tmp_path,request):
    import hashlib
    import hmac
    from datetime import datetime, timezone
    from concurrent.futures import ThreadPoolExecutor

    from sqlalchemy import create_engine
    fixture_db=create_engine(f"sqlite:///{tmp_path}/cron-fixture.db",connect_args={"timeout":5})
    request.addfinalizer(fixture_db.dispose)
    monkeypatch.setattr(api,"db",fixture_db)
    monkeypatch.setattr(api,"root",tmp_path)
    api.init()
    owner = account()
    sid = owner.post("/stations", json=dict(name="Cron fixture", freq=98.3,
        zone="UTC", alarm="20:00", lang="en-IN")).json()
    base = f"/stations/{sid}"
    early = send(owner, base+"/drops").json()
    late = send(owner, base+"/drops").json()
    now = datetime(2027, 1, 2, 9, tzinfo=timezone.utc)
    with api.transaction() as q:
        q("update drops set created=:t where id=:d",
          t=datetime(2027,1,1,19,59,tzinfo=timezone.utc).timestamp(), d=early)
        q("update drops set created=:t where id=:d",
          t=datetime(2027,1,1,20,1,tzinfo=timezone.utc).timestamp(), d=late)

    secret = "ab"*32  # synthetic fixture, never a real credential
    def headers(at=None, key=secret):
        stamp=str(int(api.time.time()) if at is None else at)
        sig=hmac.new(key.encode(),("freq.scheduler.wake.v1."+stamp+".{}").encode(),
                     hashlib.sha256).hexdigest()
        return {"x-freq":"1", "x-freq-scheduler-timestamp":stamp,
                "x-freq-scheduler-signature":sig}

    path="/internal/scheduler/wake"
    client=TestClient(api.app)
    assert client.post(path,json={},headers=headers()).status_code==404
    monkeypatch.setattr(api,"SCHEDULER_SECRET",secret)
    # Keep real request-signature time, but freeze only the schedule instant.
    real_schedule=api.schedule_due
    schedule_calls=[]
    def schedule(q):
        schedule_calls.append(True)
        return real_schedule(q,now=now)
    monkeypatch.setattr(api,"schedule_due",schedule)
    monkeypatch.setattr(worker,"produce",lambda *args: (_ for _ in ()).throw(AssertionError("Cron must never render")))
    assert client.post(path,json={},headers={"x-freq":"1"}).status_code==403
    assert client.post(path,json={},headers=headers(key="cd"*32)).status_code==403
    assert client.post(path,json={},headers=headers(at=int(api.time.time())-301)).status_code==403
    assert client.post(path,json={},headers=headers(at=int(api.time.time())+31)).status_code==403
    assert client.post(path,json={"station":sid},headers=headers()).status_code==403
    assert client.post(path,json={},headers={k:v for k,v in headers().items() if k!="x-freq"}).status_code==403
    with api.transaction(write=False) as q:
        assert q("select id from episodes where station=:s",s=sid)==[]
    # Concurrent signed requests do not create multiple jobs, override leases,
    # expose family data, or call the AI worker.
    signed=headers()
    def wake(_):
        with TestClient(api.app) as caller:
            r=caller.post(path,json={},headers=signed)
            return r.status_code,r.json()
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert list(pool.map(wake,range(8)))==[(200,{"status":"accepted"})]*8
    assert len(schedule_calls)==1
    with api.transaction() as q:
        jobs=q("select id,day,status,attempts,calls from episodes where station=:s",s=sid)
        assert len(jobs)==1 and jobs[0]["day"]=="2027-01-01"
        assert jobs[0]["status"]=="queued" and jobs[0]["attempts"]==jobs[0]["calls"]==0
        eid=jobs[0]["id"]
        assert q("select episode from drops where id=:d",d=early)[0]["episode"]==eid
        assert q("select episode from drops where id=:d",d=late)[0]["episode"] is None
        q("update episodes set status='working',attempts=1,calls=2,lease=:l where id=:e",l=now.timestamp()+300,e=eid)
    assert wake(0)==(200,{"status":"accepted"})
    assert len(schedule_calls)==1
    newer=headers(at=int(signed["x-freq-scheduler-timestamp"])+1)
    assert client.post(path,json={},headers=newer).json()=={"status":"accepted"}
    assert len(schedule_calls)==2
    with api.transaction() as q:
        job=q("select status,attempts,calls,lease from episodes where id=:e",e=eid)[0]
        assert job=={"status":"working","attempts":1,"calls":2,"lease":now.timestamp()+300}
        # Prevent this frozen fixture from affecting later tests.
        q("update episodes set status='failed' where station=:s",s=sid)
        q("update drops set created=:t where id=:d",t=now.timestamp()+1,d=late)

def test_retry_exact_failed_cassette_after_cutoff():
    from datetime import datetime,timedelta,timezone
    owner,guest,outsider=account(),account(),account()
    sid=station(owner);join(owner,sid,guest);base=f"/stations/{sid}"
    drop=send(guest,base+"/drops").json();eid=owner.post(base+"/episodes").json()
    with api.transaction() as q:
        # Use an earlier date outside the current manual Broadcast Now cutoff.
        yesterday=str((datetime.now(timezone.utc)-timedelta(days=2)).date())
        q("update episodes set day=:day,status='failed',attempts=3,calls=7,revision=4,lease=0 where id=:e",day=yesterday,e=eid)
    path=f"/episodes/{eid}/retry"
    assert guest.post(path,json={}).status_code==403
    assert outsider.post(path,json={}).status_code==403
    assert owner.post(path,json={}).json()==eid
    with api.transaction() as q:
        job=q("select day,status,attempts,calls,revision,lease from episodes where id=:e",e=eid)[0]
        assert job=={"day":yesterday,"status":"queued","attempts":0,"calls":7,"revision":5,"lease":0.0}
        assert q("select episode from drops where id=:d",d=drop)[0]["episode"]==eid
        q("update episodes set status='working',attempts=1,calls=8,lease=123 where id=:e",e=eid)
    assert owner.post(path,json={}).json()==eid
    with api.transaction() as q:
        job=q("select day,status,attempts,calls,revision,lease from episodes where id=:e",e=eid)[0]
        assert job=={"day":yesterday,"status":"working","attempts":1,"calls":8,"revision":5,"lease":123.0}
        q("update episodes set status='failed',attempts=3,lease=0 where id=:e",e=eid)

def test_next_broadcast_uses_same_station_timezone_and_skips_occupied_day():
    from datetime import datetime,timezone
    utc=timezone.utc
    row={"zone":"Asia/Kolkata","alarm":"20:00"}
    before=datetime(2027,1,1,14,29,tzinfo=utc)
    slot=api.next_broadcast_slot(row,set(),before)
    assert slot=={"at":datetime(2027,1,1,14,30,tzinfo=utc).timestamp(),"day":"2027-01-01","local_time":"20:00"}
    occupied=api.next_broadcast_slot(row,{"2027-01-01"},before)
    assert occupied["day"]=="2027-01-02" and occupied["at"]-slot["at"]==86400
    exact=api.next_broadcast_slot(row,set(),datetime(2027,1,1,14,30,tzinfo=utc))
    assert exact==occupied
    # A nonexistent spring alarm follows the same policy as due_broadcast.
    spring={"zone":"America/New_York","alarm":"02:30"}
    spring_slot=api.next_broadcast_slot(spring,set(),datetime(2027,3,14,7,20,tzinfo=utc))
    assert spring_slot["at"]==datetime(2027,3,14,7,30,tzinfo=utc).timestamp()
    assert spring_slot["local_time"]=="03:30"
    fall={"zone":"America/New_York","alarm":"01:30"}
    fold=api.next_broadcast_slot(fall,set(),datetime(2027,11,7,5,0,tzinfo=utc))
    assert fold["at"]==datetime(2027,11,7,5,30,tzinfo=utc).timestamp()


def test_schedule_and_invite_status_are_membership_scoped_and_truthful():
    owner,guest,outsider=account(),account(),account()
    sid=station(owner);base=f"/stations/{sid}"
    token=owner.post(base+"/invites").json()
    selected=lambda c:next(s for s in c.get("/state").json()["stations"] if s["id"]==sid)
    before=owner.get("/state").json()
    own=selected(owner)
    assert own["next_broadcast"]["at"]>before["server_now"]
    assert own["links"][0]["remaining"]==5
    assert 86390<=own["links"][0]["expires"]-before["server_now"]<=86400
    assert token not in str(own["links"])  # only hashed revoke ID, no raw credential
    assert not any(m["has_pending"] for m in own["members"])
    assert guest.post("/invites/redeem",data={"token":token}).json()==sid
    assert selected(owner)["links"][0]["remaining"]==4
    assert "links" not in selected(guest)
    assert not any(s["id"]==sid for s in outsider.get("/state").json()["stations"])
    assert send(guest,base+"/drops",ai=False).status_code==200
    ours=selected(owner);guest_id=guest.get("/state").json()["id"]
    member=next(m for m in ours["members"] if m["id"]==guest_id)
    assert member["has_pending"] is True and set(member)=={"id","name","has_pending"}
    assert not ours["drops"] and ours["pending"]==1
    eid=owner.post(base+"/episodes").json()
    assert eid and not any(m["has_pending"] for m in selected(owner)["members"])
    # Existing manual broadcast reserves this day's daily slot, even if
    # before the configured cutoff, so next display cannot promise another.
    assert selected(owner)["next_broadcast"]["day"]>selected(owner)["episodes"][0]["day"]


def share_memory_fixture(c,s,consent=True,opt=True):
    response=c.post(f"/stations/{s}/drops",files={"audio":("sample.mp3",sample,"audio/mpeg")},
        data={"request_id":uuid4().hex,"consent":str(consent),"memory_opt_in":str(opt),"lang":"en-IN"})
    return response


def test_memory_finder_semantic_cache_privacy_and_editable_prism(monkeypatch):
    import httpx
    from backend import memory
    owner,author,listener,outside=[account() for _ in range(4)]
    s=station(owner);join(owner,s,author);join(owner,s,listener);base=f"/stations/{s}/memory"
    assert share_memory_fixture(author,s,False,True).status_code==422
    opted=share_memory_fixture(author,s).json()
    withheld=share_memory_fixture(listener,s,True,False).json()
    assert isinstance(opted,str) and isinstance(withheld,str)
    assert owner.post(base+"/search",json={"query":"tomatoes"}).json()["results"]==[] # pending not ready
    monkeypatch.setattr(worker,"KEY",None)
    monkeypatch.setattr(worker,"captions",lambda e,d,pcm,lang:{"en-IN":"We planted tomatoes in the garden." if d["id"]==opted else "Confidential unindexed banana story."})
    eid=owner.post(f"/stations/{s}/episodes").json();worker.produce(claim_fixture(eid))
    assert owner.post(base+"/search",json={"query":"banana"}).json()["results"]==[]
    d=owner.post(base+"/search",json={"query":"tomatoes","semantic":True}).json()
    assert d["mode"]=="keyword" and "unavailable" in d["reason"] and d["results"][0]["segment"]==opted
    assert d["results"][0]["episode"]==eid and d["results"][0]["end"]>d["results"][0]["start"]
    assert listener.get(base+"/"+opted).json()["segment"]==opted
    assert outside.post(base+"/search",json={"query":"tomatoes"}).status_code==403
    assert outside.get(base+"/"+opted).status_code==403
    assert listener.post(f"/drops/{opted}/memory/topic",json={"category":"daily"}).status_code==403
    assert listener.post(f"/drops/{opted}/memory/suggest",json={}).status_code==403
    assert listener.post(f"/drops/{opted}/memory",json={"enabled":False}).status_code==403
    reply=send(listener,f"/segments/{opted}/replies",ai=True).json()
    assert listener.post(f"/drops/{reply}/memory",json={"enabled":True}).status_code==403
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    calls=[];unit=[1.0]+[0.0]*767
    def transport(url,**kw):
        assert kw["headers"]["api-subscription-key"]=="fixture-only-not-real"
        assert not kw["follow_redirects"] and not kw["trust_env"]
        payload=kw["json"];calls.append((url,payload))
        if url.endswith("/v2/embeddings"):
            assert payload["model"]=="embeddinggemma-2" and payload["encoding_format"]=="float"
            assert payload["input"][0].startswith("task: search result | query: ")
            assert all(v=="title: none | text: We planted tomatoes in the garden." for v in payload["input"][1:])
            # Deliberately reversed result order to test documented index mapping.
            return httpx.Response(200,json={"model":"embeddinggemma-2","data":[{"index":i,"embedding":unit} for i in reversed(range(len(payload["input"])))]})
        assert url.endswith("/v2/systemone") and payload["model"]=="sarvam-prism"
        assert payload["state"]=="We planted tomatoes in the garden."
        assert payload["questions"]["topic"]["type"]=="choice"
        probs={k:(.94 if k=="daily" else .01) for k in memory.TOPICS}
        return httpx.Response(200,json={"model":"sarvam-prism","answers":{"topic":{"type":"choice","choice":"daily","probabilities":probs}}})
    monkeypatch.setattr(memory,"_post",transport)
    for _ in range(2):
        result=owner.post(base+"/search",json={"query":"vegetable harvest","semantic":True}).json()
        assert result["mode"]=="semantic" and [r["segment"] for r in result["results"]]==[opted]
        assert "embedding" not in result["results"][0] and "permission_id" not in result["results"][0]
    assert len(calls)==2 and len(calls[0][1]["input"])==2 and len(calls[1][1]["input"])==1
    assert author.post(f"/drops/{opted}/memory/suggest",json={}).json()=={"status":"suggested","category":"daily"}
    assert author.post(f"/drops/{opted}/memory/suggest",json={}).json()["category"]=="daily" and len(calls)==3
    assert owner.get(base+"/"+opted).json()["category"]=="uncategorized" # not applied automatically
    assert author.post(f"/drops/{opted}/memory/topic",json={"category":"news"}).json()=={"category":"news"}
    filtered=listener.post(base+"/search",json={"category":"news"}).json()
    assert filtered["results"][0]["segment"]==opted and filtered["mode"]=="keyword"
    assert author.post(f"/drops/{opted}/memory",json={"enabled":False}).json()=={"enabled":False}
    assert author.post(f"/drops/{opted}/memory/topic",json={"category":"news"}).status_code==409
    assert owner.get(base+"/"+opted).status_code==404
    assert owner.post(base+"/search",json={"query":"tomatoes"}).json()["results"]==[]
    with api.transaction(write=False) as q:
        assert not q("select * from story_memory where drop_id=:d",d=opted)


def test_memory_late_provider_result_withdrawal_revision_and_member_removal(monkeypatch):
    import httpx
    from backend import memory
    owner,author=account(),account();s=station(owner);join(owner,s,author);base=f"/stations/{s}/memory"
    drop=share_memory_fixture(author,s).json();second=share_memory_fixture(owner,s).json()
    monkeypatch.setattr(worker,"KEY",None)
    monkeypatch.setattr(worker,"captions",lambda e,d,pcm,lang:{"en-IN":"Childhood garden story" if d["id"]==drop else "Ordinary family memory"})
    eid=owner.post(f"/stations/{s}/episodes").json();worker.produce(claim_fixture(eid))
    with api.transaction(write=False) as q: old=q("select permission_id from story_memory where drop_id=:d",d=drop)[0]["permission_id"]
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    unit=[1.0]+[0.0]*767
    def delayed(url,**kw):
        assert author.post(f"/drops/{drop}/memory",json={"enabled":False}).is_success
        assert author.post(f"/drops/{drop}/memory",json={"enabled":True}).is_success
        return httpx.Response(200,json={"model":"embeddinggemma-2","data":[{"index":i,"embedding":unit} for i in range(len(kw["json"]["input"]))]})
    monkeypatch.setattr(memory,"_post",delayed)
    result=owner.post(base+"/search",json={"query":"childhood garden","semantic":True}).json()
    assert drop not in [r["segment"] for r in result["results"]]
    with api.transaction(write=False) as q:
        row=q("select * from story_memory where drop_id=:d",d=drop)[0]
        assert row["permission_id"]!=old and row["embedding"] is None
        assert q("select embedding from story_memory where drop_id=:d",d=second)[0]["embedding"] is not None
    assert author.post(f"/drops/{drop}/withdraw-consent",json={}).is_success
    with api.transaction(write=False) as q:
        assert not q("select * from story_memory where drop_id=:d",d=drop)
        assert q("select embedding from story_memory where drop_id=:d",d=second)[0]["embedding"] is None
    assert owner.get(base+"/"+second).status_code==404 # invalidated cassette not yet ready
    assert author.post(f"/drops/{drop}/memory",json={"enabled":True}).status_code==409
    worker.produce(claim_fixture(eid))
    assert owner.get(base+"/"+second).is_success
    assert owner.delete(f"/drops/{second}").is_success
    with api.transaction(write=False) as q: assert not q("select * from story_memory where drop_id=:d",d=second)
    # A new pending permission is removed when its author leaves.
    pending=share_memory_fixture(author,s).json()
    guest_id=author.get("/state").json()["id"]
    assert owner.delete(f"/stations/{s}/members/{guest_id}").is_success
    with api.transaction(write=False) as q: assert not q("select * from story_memory where drop_id=:d",d=pending)


def test_memory_malformed_provider_fails_closed_and_low_confidence_is_uncategorized(monkeypatch):
    import httpx
    from backend import memory
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    actor=uuid4().hex
    def malformed(url,**kw):
        if url.endswith("embeddings"):
            return httpx.Response(200,json={"model":"embeddinggemma-2","data":[{"index":0,"embedding":[0.0]*768},{"index":0,"embedding":[1.0]*768}]})
        probs={k:1/len(memory.TOPICS) for k in memory.TOPICS}
        return httpx.Response(200,json={"model":"sarvam-prism","answers":{"topic":{"type":"choice","choice":"daily","probabilities":probs}}})
    monkeypatch.setattr(memory,"_post",malformed)
    assert memory.embeddings(actor,"garden",["tomatoes"]) is None
    assert memory.suggest(actor,"A short ambiguous story") == "uncategorized"
    assert memory.vector([float('nan')]*768) is None
    assert memory.vector([10**1000]*768) is None
    assert memory.embeddings(actor,"q",["x"*4001]) is None


def test_private_note_author_only_manual_save_edit_delete_and_no_shared_visibility(monkeypatch):
    owner,author,outside=account(),account(),account();sid=station(owner);join(owner,sid,author)
    d=send(author,f"/stations/{sid}/drops",ai=False).json();path=f"/drops/{d}/private-note"
    assert author.get(path).json()=={"version":None,"text":""}
    for listener in (owner,outside):
        assert listener.get(path).status_code==403
        assert listener.post(path,json={"text":"not mine","version":None}).status_code==403
        assert listener.post(path+"/dictate",json={"consent":True,"version":None}).status_code==403
    assert author.post(path,json={"text":"\u0000","version":None}).status_code==422
    assert author.post(path,json={"text":"x"*4001,"version":None}).status_code==422
    assert author.post(path,json={"text":"  ","version":None}).status_code==422
    first=author.post(path,json={"text":"My private tomato memory <not HTML>","version":None}).json()
    assert first["text"]=="My private tomato memory <not HTML>" and first["version"]
    assert author.get(path).json()==first
    assert author.post(path,json={"text":"stale edit","version":None}).status_code==409
    for c in (owner,author):assert "My private tomato memory" not in c.get("/state").text
    assert author.post(f"/stations/{sid}/memory/search",json={"query":"tomato"}).json()["results"]==[]
    second=author.post(path,json={"text":"Reviewed private note","version":first["version"]}).json()
    assert second["version"]!=first["version"]
    assert author.request("DELETE",path,json={"version":first["version"]}).status_code==409
    assert owner.request("DELETE",path,json={"version":second["version"]}).status_code==403
    assert author.request("DELETE",path,json={"version":second["version"]}).json()=={"version":None,"text":""}
    assert author.get(path).json()["text"]==""
    assert author.post(path,json={"text":"A note tied to my recording","version":None}).is_success
    assert author.delete(f"/drops/{d}").is_success
    with api.transaction(write=False) as q:assert not q("select * from private_notes where drop_id=:d",d=d)


def test_dictate_explicit_consent_exact_clip_transport_review_and_degraded_fallback(monkeypatch):
    import httpx,io,wave,json
    from backend import dictate
    owner,author=account(),account();sid=station(owner);join(owner,sid,author)
    d=send(author,f"/stations/{sid}/drops",ai=False).json();path=f"/drops/{d}/private-note"
    assert author.post(path+"/dictate",json={"consent":False}).status_code==422
    assert author.post(path+"/dictate",json={"consent":"true"}).status_code==422
    monkeypatch.delenv("SARVAM_API_KEY",raising=False)
    assert author.post(path+"/dictate",json={"consent":True}).json()=={"status":"unavailable","version":None}
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    calls=[];mode=["ready"]
    def transport(url,**kw):
        assert url=="https://api.sarvam.ai/v2/dictate" and kw["headers"]["api-subscription-key"]=="fixture-only-not-real"
        assert not kw["follow_redirects"] and not kw["trust_env"] and "json" not in kw
        fields=kw["data"];assert fields["language_code"]=="en-IN" and fields["model"]==dictate.MODEL and fields["mode"]=="codemix" and json.loads(fields["style"])=={"preset":"clean"}
        file_name,encoded,mime=kw["files"]["file"];assert file_name=="recording.wav" and mime=="audio/wav"
        with wave.open(io.BytesIO(encoded),"rb") as wav:assert wav.getframerate()==24000 and wav.getnchannels()==1 and 0<wav.getnframes()<=720000
        calls.append(mode[0]);body={"model":dictate.MODEL,"text":"A finished garden note.","transcript":"um, a garden note","degraded":None}
        if mode[0]=="degraded":body.update(text="Do not claim a polished result",degraded="finishing_timeout")
        if mode[0]=="malformed":body.update(text=42)
        if mode[0]=="failure":return httpx.Response(503)
        return httpx.Response(200,json=body)
    monkeypatch.setattr(dictate,"_post",transport)
    result=author.post(path+"/dictate",json={"consent":True,"version":None}).json()
    assert result["status"]=="ready" and result["text"]=="A finished garden note." and result["transcript"]=="um, a garden note" and result["version"]
    # The response remains an unsaved draft; only the explicit save persists it.
    assert author.get(path).json()=={"version":result["version"],"text":""}
    with api.transaction(write=False) as q:
        row=q("select * from private_notes where drop_id=:d",d=d)[0];assert row["note_text"]=="" and row["generation"] is None
    saved=author.post(path,json={"version":result["version"],"text":"My edited garden note"}).json()
    mode[0]="degraded";r=author.post(path+"/dictate",json={"consent":True,"version":saved["version"]}).json()
    assert r["status"]=="degraded" and r["text"]==r["transcript"]=="um, a garden note"
    assert author.get(path).json()==saved
    mode[0]="malformed";assert author.post(path+"/dictate",json={"consent":True,"version":saved["version"]}).json()["status"]=="unavailable"
    mode[0]="failure";assert author.post(path+"/dictate",json={"consent":True,"version":saved["version"]}).json()["status"]=="unavailable"
    assert calls==["ready","degraded","malformed","failure"] # no retries
    assert author.get(path).json()==saved
    with api.transaction(write=False) as q:audio=q("select audio from drops where id=:d",d=d)[0]["audio"]
    old_obj=api.obj;monkeypatch.setattr(api,"obj",lambda k,*a,**kw:b"\0"*(dictate.MAX_PCM+2) if k==audio else old_obj(k,*a,**kw))
    assert author.post(path+"/dictate",json={"consent":True,"version":saved["version"]}).status_code==422 and len(calls)==4
    monkeypatch.setattr(api,"obj",old_obj)
    assert dictate.valid_pcm(b"\0"*dictate.MAX_PCM) and not dictate.valid_pcm(b"\0"*(dictate.MAX_PCM+2)) and not dictate.valid_pcm(b"\0"*4801)
    # A reply ID is not an eligible recording, even if the reply is your own.
    monkeypatch.setattr(worker,"KEY",None);eid=owner.post(f"/stations/{sid}/episodes").json();worker.produce(claim_fixture(eid))
    reply=send(owner,f"/segments/{d}/replies").json();assert owner.post(f"/drops/{reply}/private-note/dictate",json={"consent":True}).status_code==403


def test_dictate_late_result_discarded_after_version_revocation_and_member_removal(monkeypatch):
    import httpx
    from backend import dictate
    owner,author=account(),account();sid=station(owner);join(owner,sid,author)
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    outcome={"model":dictate.MODEL,"text":"A private draft","transcript":"Private words","degraded":None}
    # A concurrent request can't bypass the one generation lease; revocation
    # of the note invalidates the first request before it can return text.
    d=send(author,f"/stations/{sid}/drops",ai=True).json();path=f"/drops/{d}/private-note"
    saved=author.post(path,json={"text":"Existing note"}).json();version=saved["version"]
    def cancel_during_call(url,**kw):
        assert author.post(path+"/dictate",json={"consent":True,"version":version}).status_code==409
        assert author.request("DELETE",path,json={"version":version}).is_success
        return httpx.Response(200,json=outcome)
    monkeypatch.setattr(dictate,"_post",cancel_during_call)
    r=author.post(path+"/dictate",json={"consent":True,"version":version});assert r.status_code==409 and "Private words" not in r.text
    assert author.get(path).json()=={"version":None,"text":""}
    def withdraw_during_call(url,**kw):
        assert author.post(f"/drops/{d}/withdraw-consent",json={}).is_success
        return httpx.Response(200,json=outcome)
    monkeypatch.setattr(dictate,"_post",withdraw_during_call)
    r=author.post(path+"/dictate",json={"consent":True});assert r.status_code==409 and "Private words" not in r.text
    assert author.get(path).json()=={"version":None,"text":""}
    other=send(author,f"/stations/{sid}/drops").json();path2=f"/drops/{other}/private-note"
    guest=author.get("/state").json()["id"]
    def remove_during_call(url,**kw):
        assert owner.delete(f"/stations/{sid}/members/{guest}").is_success
        return httpx.Response(200,json=outcome)
    monkeypatch.setattr(dictate,"_post",remove_during_call)
    r=author.post(path2+"/dictate",json={"consent":True});assert r.status_code==403 and "Private words" not in r.text
    with api.transaction(write=False) as q:assert not q("select * from private_notes where drop_id=:d",d=other)


def fictional_letter_png():
    # Real, tiny, one-page PNG with a synthetic metadata marker to test that
    # normalization sends a re-encoded photo rather than original bytes.
    import struct,zlib
    def chunk(tag,data):
        return struct.pack(">I",len(data))+tag+data+struct.pack(">I",zlib.crc32(tag+data)&0xffffffff)
    return (b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",64,64,8,2,0,0,0))
            +chunk(b"tEXt",b"Comment\x00fictional-metadata-marker")
            +chunk(b"IDAT",zlib.compress((b"\x00"+b"\xf0\xe8\xd8"*64)*64))+chunk(b"IEND",b""))


def letter_form(c,s,key=None,consent="true",data=None):
    return c.post(f"/stations/{s}/letters/scan",files={"photo":("fictional.png",data if data is not None else fictional_letter_png(),"image/png")},
          data={"request_id":key or uuid4().hex,"consent":consent,"language":"en-IN","content_type":"handwritten"})


def test_family_letter_manual_private_share_revoke_and_member_removal():
    owner,author,listener,outsider=[account() for _ in range(4)]
    s=station(owner);join(owner,s,author);join(owner,s,listener)
    base=f"/stations/{s}/letters";key=uuid4().hex
    payload={"title":"Family recipe","body":"Fictional garden recipe","shared":False,"request_id":key}
    assert outsider.get(base).status_code==403
    assert outsider.post(base+"/manual",json=payload).status_code==403
    assert author.post(base+"/manual",json={**payload,"shared":"true"}).status_code==422
    assert author.post(base+"/manual",json={**payload,"body":"\u0000"}).status_code==422
    result=author.post(base+"/manual",json=payload);assert result.is_success,result.text
    row=result.json();path="/letters/"+row["id"]
    assert row["body"]==payload["body"] and row["mine"] and not row["shared"]
    assert author.post(base+"/manual",json=payload).json()["id"]==row["id"]
    for other in (owner,listener):
        assert other.get(base).json()==[] and other.get(path).status_code==403
    assert payload["body"] not in author.get("/state").text
    assert author.post(path+"/save",json={"title":"Recipe","body":"Reviewed words","shared":True,"version":"wrong"}).status_code==409
    updated=author.post(path+"/save",json={"title":"Recipe","body":"Reviewed words","shared":True,"version":row["version"]}).json()
    assert updated["shared"] and listener.get(path).json()["body"]=="Reviewed words"
    assert "version" not in listener.get(path).json() and "job_id" not in listener.get(path).text
    assert outsider.get(path).status_code==403
    assert owner.post(path+"/save",json={"title":"Changed","body":"Not yours","shared":True,"version":updated["version"]}).status_code==403
    assert listener.post(path+"/poll",json={}).status_code==403
    private=author.post(path+"/save",json={"title":"Recipe","body":"Reviewed words","shared":False,"version":updated["version"]}).json()
    assert listener.get(path).status_code==403
    assert author.request("DELETE",path,json={"version":updated["version"]}).status_code==409
    assert author.request("DELETE",path,json={"version":private["version"]}).is_success
    assert author.post(base+"/manual",json=payload).status_code==409
    fresh=author.post(base+"/manual",json={**payload,"request_id":uuid4().hex,"shared":True}).json()
    author_id=author.get("/state").json()["id"]
    assert owner.delete(f"/stations/{s}/members/{author_id}").is_success
    assert listener.get("/letters/"+fresh["id"]).status_code==403 and author.get(base).status_code==403


def test_document_ai_exact_parse_status_results_and_photo_privacy(monkeypatch):
    from backend import document_ai
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    monkeypatch.setattr(document_ai.memory,"_reserve",lambda actor:True)
    owner,author,listener=[account() for _ in range(3)]
    s=station(owner);join(owner,s,author);join(owner,s,listener)
    calls=[];job="019ff577-91b7-7dde-b128-c5f418d06881"
    def transport(method,path,**kw):
        calls.append((method,path))
        if method=="POST":
            assert path=="/parse" and len(kw["headers"]["Idempotency-Key"])==64
            assert kw["data"]=={"language":"en-IN","content_type":"handwritten","model":"sarvam-vision-v1","output_format":"json"}
            name,image,mime=kw["files"]["file"]
            assert name=="family-letter.jpg" and mime=="image/jpeg" and document_ai.image_header(image)=="mjpeg"
            assert b"fictional-metadata-marker" not in image
            return 201,{"job_id":job,"status":"pending"},None
        if path.endswith("/status"):
            return 200,{"job_id":job,"pipeline":"digitise","status":"completed"},None
        assert path=="/"+job+"/results" and kw["params"]=={"format":"json"}
        return 200,{"job_id":job,"type":"digitise","status":"completed","documents":[{"page_count":1,"pages":[{"page_num":1,"blocks":[
            {"text":"Add fresh herbs.","layout_tag":"paragraph","reading_order":2},
            {"text":"Garden recipe","layout_tag":"section-title","reading_order":1},
            {"text":"Image description, not spoken words","layout_tag":"photograph","reading_order":3}
        ]}]}]},None
    monkeypatch.setattr(document_ai,"_transport",transport)
    key=uuid4().hex
    assert letter_form(author,s,key,consent="false").status_code==422
    assert letter_form(author,s,key,data=b"not an image").status_code==422
    assert letter_form(author,s,key,data=b"x"*4_000_001).status_code==413
    assert calls==[]
    r=letter_form(author,s,key);assert r.is_success,r.text
    pending=r.json();path="/letters/"+pending["id"]
    assert pending["status"]=="pending" and not pending["shared"] and not pending["body"] and "job_id" not in pending
    assert letter_form(author,s,key).json()["id"]==pending["id"]
    assert author.post(path+"/poll",json={}).json()["status"]=="pending" and len(calls)==1
    assert listener.get(path).status_code==403
    with api.transaction() as q:q("update family_letters set poll_after=0 where id=:l",l=pending["id"])
    review=author.post(path+"/poll",json={}).json()
    assert review["status"]=="partial" and review["body"]=="Garden recipe\n\nAdd fresh herbs." and not review["shared"]
    assert len(calls)==3 and listener.get(path).status_code==403
    assert "Garden recipe" not in author.get("/state").text
    shared=author.post(path+"/save",json={"title":"Our recipe","body":"Reviewed garden recipe","shared":True,"version":review["version"]}).json()
    assert listener.get(path).json()["body"]=="Reviewed garden recipe"
    assert author.post(path+"/poll",json={}).json()["status"]=="saved" and len(calls)==3


def test_document_ai_unknown_submission_and_late_revoked_result(monkeypatch):
    from backend import document_ai
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    monkeypatch.setattr(document_ai.memory,"_reserve",lambda actor:True)
    host,author=[account() for _ in range(2)];s=station(host);join(host,s,author)
    job="019ff577-91b7-7dde-b128-c5f418d06882";calls=[]
    def unknown(method,path,**kw):
        calls.append(path);return 0,None,None
    monkeypatch.setattr(document_ai,"_transport",unknown)
    k=uuid4().hex;row=letter_form(author,s,k).json()
    assert row["status"]=="unknown" and letter_form(author,s,k).json()["status"]=="unknown" and len(calls)==1
    assert author.post("/letters/"+row["id"]+"/poll",json={}).json()["status"]=="unknown" and len(calls)==1
    def submit(method,path,**kw):
        return 201,{"job_id":job,"status":"pending"},None
    monkeypatch.setattr(document_ai,"_transport",submit)
    pending=letter_form(author,s).json();path="/letters/"+pending["id"]
    with api.transaction() as q:q("update family_letters set poll_after=0 where id=:l",l=pending["id"])
    def revoke(method,subpath,**kw):
        if subpath.endswith("/status"):
            assert author.request("DELETE",path,json={"version":pending["version"]}).is_success
            return 200,{"job_id":job,"pipeline":"digitise","status":"completed"},None
        return 200,{"job_id":job,"type":"digitise","status":"completed","documents":[{"page_count":1,"pages":[{"page_num":1,"blocks":[{"text":"Late private output","reading_order":1,"layout_tag":"paragraph"}]}]}]},None
    monkeypatch.setattr(document_ai,"_transport",revoke)
    r=author.post(path+"/poll",json={})
    assert r.status_code==403 and "Late private output" not in r.text
    assert author.get(path).status_code==403
    assert not document_ai.valid_job("../../private")
    assert document_ai.read_results(job,{"job_id":job,"type":"digitise","status":"completed","documents":[]}) is None
    out=document_ai.prepare_image(fictional_letter_png())
    assert out.startswith(b"\xff\xd8") and b"fictional-metadata-marker" not in out


def test_document_ai_real_transport_is_exact_and_bounded(monkeypatch):
    from backend import document_ai
    from contextlib import contextmanager
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    class Response:
        status_code=200;headers={"Retry-After":"3"}
        def iter_bytes(self):yield b'{"status":"running"}'
    @contextmanager
    def stream(method,url,**kw):
        assert method=="GET" and url=="https://api.sarvam.ai/doc-ai/v1/job/019ff577-91b7-7dde-b128-c5f418d06881/status"
        assert kw["headers"]=={"api-subscription-key":"fixture-only-not-real"}
        assert kw["timeout"]==10 and kw["follow_redirects"] is False and kw["trust_env"] is False
        yield Response()
    monkeypatch.setattr(document_ai.httpx,"stream",stream)
    code,body,retry=document_ai._transport("GET","/019ff577-91b7-7dde-b128-c5f418d06881/status")
    assert (code,body,retry)==(200,{"status":"running"},"3")
    class Oversize(Response):
        def iter_bytes(self):yield b"x"*1_000_001
    @contextmanager
    def excessive(*a,**kw):yield Oversize()
    monkeypatch.setattr(document_ai.httpx,"stream",excessive)
    assert document_ai._transport("GET","/x")== (0,None,None)


def fiction_wav(seconds=3):
    import math,struct
    from backend import dubbing
    return dubbing.wav_source(b"".join(struct.pack("<h",int(1000*math.sin(i/18))) for i in range(seconds*24000)))


def fake_dubbing_transport(calls,job="dub_ab123456",target="hi-IN",start_unknown=False):
    import json
    from backend import dubbing
    def transport(method,url,auth=True,**kw):
        calls.append((method,url.split("?")[0]))
        def ok(data):return 200,json.dumps({"status":"success","data":data}).encode()
        path=url.removeprefix(dubbing.BASE)
        if path=="/jobs":
            assert method=="POST" and auth
            assert kw["json"]=={"src_lang":"en-IN","target_langs":[target],"export_options":["audio","vtt"],"voice_cloning":False,"voice_id":"ishita","num_speakers":1,"pace_preset":"normal","editor_flow":False,"job_name":"FREQ single voice"}
            return ok({"job_id":job,"upload_url":dubbing.BASE+"/uploads/"+job+"?sig=fixture","voice_cloning":False,"processing_started":False})
        if path.startswith("/uploads/"):
            assert method=="PUT" and not auth and path=="/uploads/"+job+"?sig=fixture"
            assert kw["headers"]=={"Content-Type":"audio/wav","x-ms-blob-type":"BlockBlob"}
            assert 1<=dubbing.wav_duration(kw["content"])<=15
            return 200,b""
        if path=="/jobs/"+job+"/start":
            assert method=="POST" and auth
            return (0,b"") if start_unknown else ok({"job_id":job,"status":"processing"})
        if path=="/jobs/"+job+"/live-status":
            assert method=="GET" and auth
            return ok({"job_id":job,"status":"completed"})
        if path=="/jobs/"+job+"/export-status":
            assert method=="GET" and auth and kw["params"]=={"limit":5}
            return ok({"exports":[{"target_language":target,"export_type":fmt,"status":"completed","is_stale":False,
                "download_url":dubbing.BASE+f"/exports/{job}/{target}/{fmt}?sig=fixture"} for fmt in ("audio","vtt")]})
        assert method=="GET" and not auth
        if path==f"/exports/{job}/{target}/audio?sig=fixture":return 200,fiction_wav()
        assert path==f"/exports/{job}/{target}/vtt?sig=fixture"
        return 200,b"WEBVTT\n\n00:00:00.000 --> 00:00:02.500\nFictional localized words.\n"
    return transport


def test_content_studio_exact_flow_private_review_and_revoke(monkeypatch):
    import hashlib
    from backend import dubbing,memory
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    monkeypatch.setattr(memory,"_reserve",lambda actor:True)
    owner,author,listener,outside=[account() for _ in range(4)]
    s=station(owner);join(owner,s,author);join(owner,s,listener)
    d=send(author,f"/stations/{s}/drops").json()
    with api.transaction() as q:
        src=q("select original,audio,lang from drops where id=:d",d=d)[0]
    assert src["lang"]=="en-IN"
    hashes={k:hashlib.sha256(api.obj(src[k])).hexdigest() for k in ("original","audio")}
    calls=[];monkeypatch.setattr(dubbing,"_transport",fake_dubbing_transport(calls,target="or-IN"))
    endpoint=f"/drops/{d}/localize"
    body={"request_id":uuid4().hex,"target":"od-IN","consent":True,"single_speaker":True}
    for actor in (owner,listener,outside):assert actor.post(endpoint,json=body).status_code==403
    for change in ({"consent":False},{"single_speaker":False},{"single_speaker":"true"},{"target":"en-IN"}):
        assert author.post(endpoint,json={**body,**change}).status_code==422
    assert not calls
    r=author.post(endpoint,json=body);assert r.is_success,r.text
    pending=r.json();path="/localizations/"+pending["id"];audio="/audio/"+pending["id"]
    assert pending["status"]=="pending" and not pending["shared"] and not pending["audio_ready"] and len(calls)==3
    assert "job_id" not in pending and "fixture" not in r.text
    assert author.post(endpoint,json=body).json()["id"]==pending["id"] and len(calls)==3
    assert author.post(endpoint,json={**body,"request_id":uuid4().hex}).status_code==409
    assert author.post(path+"/poll",json={}).json()["status"]=="pending" and len(calls)==3
    assert listener.get(path).status_code==403
    with api.transaction() as q:q("update localized_drops set poll_after=0 where id=:l",l=pending["id"])
    r=author.post(path+"/poll",json={});assert r.is_success,r.text
    ready=r.json();assert ready["status"]=="ready" and ready["audio_ready"] and not ready["shared"]
    assert ready["captions"][0]["text"]=="Fictional localized words." and len(calls)==7
    a=author.get(audio);assert a.is_success and a.headers["content-type"]=="audio/mpeg"
    assert len(api.convert(a.content))>48000
    assert listener.get(audio).status_code==403 and listener.get(f"/stations/{s}/localizations").json()==[]
    assert author.post(path+"/share",json={"version":ready["version"],"shared":True}).status_code==422
    assert owner.post(path+"/share",json={"version":ready["version"],"shared":True,"reviewed":True}).status_code==403
    shared=author.post(path+"/share",json={"version":ready["version"],"shared":True,"reviewed":True}).json()
    assert shared["shared"] and listener.get(audio).is_success and outside.get(audio).status_code==403
    assert "version" not in listener.get(path).json() and len(listener.get(f"/stations/{s}/localizations").json())==1
    assert author.post(path+"/share",json={"version":ready["version"],"shared":False}).status_code==409
    private=author.post(path+"/share",json={"version":shared["version"],"shared":False}).json()
    assert not private["shared"] and listener.get(audio).status_code==403
    with api.transaction() as q:
        object_id=q("select audio from localized_drops where id=:l",l=ready["id"])[0]["audio"]
    assert author.request("DELETE",path,json={"version":private["version"]}).is_success
    assert not (api.root/object_id).exists()
    assert author.post(endpoint,json=body).status_code==409 and len(calls)==7
    for k in hashes:assert hashlib.sha256(api.obj(src[k])).hexdigest()==hashes[k]


def test_content_studio_no_clone_signed_paths_and_payload_validation(monkeypatch):
    import json
    import pytest
    from backend import dubbing,memory
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    monkeypatch.setattr(memory,"_reserve",lambda actor:True)
    author=account();s=station(author);d=send(author,f"/stations/{s}/drops").json()
    calls=[];job="dub_ab123456";path="/dubbing/uploads/"+job
    def bad(method,url,auth=True,**kw):
        calls.append(method);assert method=="POST" and auth
        return 200,json.dumps({"status":"success","data":{"job_id":job,"upload_url":"https://api.sarvam.ai"+path+"?sig=test","voice_cloning":True,"processing_started":False}}).encode()
    monkeypatch.setattr(dubbing,"_transport",bad)
    payload={"request_id":uuid4().hex,"target":"hi-IN","consent":True,"single_speaker":True}
    r=author.post(f"/drops/{d}/localize",json=payload);assert r.is_success,r.text
    assert r.json()["status"]=="unknown" and calls==["POST"]
    assert author.post(f"/drops/{d}/localize",json=payload).json()["status"]=="unknown" and calls==["POST"]
    assert dubbing.valid_signed("https://api.sarvam.ai"+path+"?sig=test",path)
    for url in ("http://api.sarvam.ai"+path+"?sig=test","https://evil.test"+path+"?sig=test",
                "https://api.sarvam.ai@evil.test"+path+"?sig=test","https://api.sarvam.ai/dubbing/uploads/other?sig=test",
                "https://api.sarvam.ai"+path+"?sig=test#fragment","https://api.sarvam.ai"+path):
        assert not dubbing.valid_signed(url,path)
    assert dubbing.language("od-IN")=="or-IN" and not dubbing.valid_job("../other")
    assert dubbing.wav_duration(b"invalid") is None and dubbing.wav_duration(fiction_wav())==3
    assert dubbing.cues(b"WEBVTT\n\n00:00:02.000 --> 00:00:01.000\nBad\n",3) is None
    with pytest.raises(ValueError):dubbing.wav_source(b"\0"*(16*48000))


def test_content_studio_revocation_and_unknown_start_do_not_repeat(monkeypatch):
    from backend import dubbing,memory
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    monkeypatch.setattr(memory,"_reserve",lambda actor:True)
    owner,author,listener=[account() for _ in range(3)]
    s=station(owner);join(owner,s,author);join(owner,s,listener)
    d=send(author,f"/stations/{s}/drops",ai=True).json();endpoint=f"/drops/{d}/localize"
    payload={"request_id":uuid4().hex,"target":"hi-IN","consent":True,"single_speaker":True}
    calls=[];transport=fake_dubbing_transport(calls)
    def revoke(method,url,*a,**kw):
        result=transport(method,url,*a,**kw)
        if url.endswith("/jobs"):assert author.post(f"/drops/{d}/withdraw-consent").is_success
        return result
    monkeypatch.setattr(dubbing,"_transport",revoke)
    assert author.post(endpoint,json=payload).status_code==403
    assert len(calls)==1 and author.post(endpoint,json=payload).status_code==409
    calls=[];transport=fake_dubbing_transport(calls,start_unknown=True)
    monkeypatch.setattr(dubbing,"_transport",transport)
    pending=author.post(endpoint,json={**payload,"request_id":uuid4().hex}).json()
    assert pending["status"]=="checking" and len(calls)==3
    path="/localizations/"+pending["id"]
    with api.transaction() as q:q("update localized_drops set poll_after=0 where id=:l",l=pending["id"])
    ready=author.post(path+"/poll",json={}).json()
    assert ready["status"]=="ready" and len(calls)==7 and [m for m,url in calls].count("POST")==2
    author.post(path+"/share",json={"version":ready["version"],"shared":True,"reviewed":True})
    with api.transaction() as q:
        object_id=q("select audio from localized_drops where id=:l",l=pending["id"])[0]["audio"]
    assert listener.get("/audio/"+pending["id"]).is_success
    author_id=author.get("/state").json()["id"]
    assert owner.delete(f"/stations/{s}/members/{author_id}").is_success
    assert not (api.root/object_id).exists() and listener.get(path).status_code==403


def test_content_studio_late_revoked_download_is_discarded(monkeypatch):
    from backend import dubbing,memory
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    monkeypatch.setattr(memory,"_reserve",lambda actor:True)
    author=account();s=station(author);d=send(author,f"/stations/{s}/drops").json()
    calls=[];transport=fake_dubbing_transport(calls);monkeypatch.setattr(dubbing,"_transport",transport)
    r=author.post(f"/drops/{d}/localize",json={"request_id":uuid4().hex,"target":"hi-IN","consent":True,"single_speaker":True})
    assert r.is_success,r.text
    pending=r.json();path="/localizations/"+pending["id"]
    with api.transaction() as q:q("update localized_drops set poll_after=0 where id=:l",l=pending["id"])
    def revoke(method,url,*a,**kw):
        result=transport(method,url,*a,**kw)
        if "/exports/" in url and "/vtt?" in url:assert author.request("DELETE",path,json={"version":pending["version"]}).is_success
        return result
    monkeypatch.setattr(dubbing,"_transport",revoke)
    r=author.post(path+"/poll",json={})
    assert r.status_code==403 and "Fictional localized words" not in r.text
    assert author.get(path).status_code==403


def test_content_studio_transport_no_auth_for_signed_media(monkeypatch):
    from contextlib import contextmanager
    from backend import dubbing
    monkeypatch.setenv("SARVAM_API_KEY","fixture-only-not-real")
    hits=[]
    class Response:
        status_code=200
        def iter_bytes(self,chunk_size):yield b"fixture"
    @contextmanager
    def stream(method,url,**kw):
        assert kw["timeout"]==15 and kw["follow_redirects"] is False and kw["trust_env"] is False
        if method=="GET":assert kw["headers"]=={"api-subscription-key":"fixture-only-not-real"}
        else:assert "api-subscription-key" not in kw["headers"] and kw["headers"]["Content-Type"]=="audio/wav"
        hits.append(method);yield Response()
    monkeypatch.setattr(dubbing.httpx,"stream",stream)
    assert dubbing._transport("GET",dubbing.BASE+"/jobs/dub_ab123456/live-status")== (200,b"fixture")
    assert dubbing.upload("dub_ab123456",dubbing.BASE+"/uploads/dub_ab123456?sig=fixture",fiction_wav())=="uploaded"
    assert dubbing._transport("GET",dubbing.BASE+"/jobs/dub_ab123456/live-status",limit=1)==(0,b"")
    assert hits==["GET","PUT","GET"]


def configure_coach(monkeypatch):
    from backend import voice_coach
    monkeypatch.setattr(voice_coach,"gate",voice_coach.Gate())
    for key,value in {"FREQ_VOICE_COACH_ENABLED":"1","SARVAM_VOICE_ORG_ID":"fixture-org","SARVAM_VOICE_WORKSPACE_ID":"fixture-workspace",
                      "SARVAM_VOICE_APP_ID":"fixture-app","SARVAM_VOICE_VERSION":"7","SARVAM_VOICE_API_KEY":"fixture-only-not-real",
                      "FREQ_VOICE_COACH_LANGUAGES":"en-IN,kn-IN"}.items():monkeypatch.setenv(key,value)
    return voice_coach


def test_voice_coach_disabled_consent_membership_budget_and_single_use(monkeypatch):
    from backend import voice_coach
    from starlette.websockets import WebSocketDisconnect
    import pytest
    host,listener,outside=[account() for _ in range(3)]
    s=station(host);join(host,s,listener)
    body={"station":s,"language":"kn-IN","consent":True,"request_id":uuid4().hex}
    monkeypatch.delenv("FREQ_VOICE_COACH_ENABLED",raising=False)
    assert host.get("/config").json()["voice_coach_languages"]==[]
    assert host.post("/voice-coach/session",json=body).status_code==409
    vc=configure_coach(monkeypatch)
    assert host.get("/config").json()["voice_coach_languages"]==["en-IN","kn-IN"]
    assert "fixture-only-not-real" not in host.get("/config").text
    assert outside.post("/voice-coach/session",json=body).status_code==403
    assert listener.post("/voice-coach/session",json={**body,"consent":False}).status_code==422
    assert listener.post("/voice-coach/session",json={**body,"consent":"true"}).status_code==422
    assert listener.post("/voice-coach/session",json={**body,"language":"hi-IN"}).status_code==422
    r=listener.post("/voice-coach/session",json=body);assert r.is_success,r.text
    g=r.json()["grant"];assert len(g)==97 and r.json()["seconds"]==60
    assert host.post("/voice-coach/session",json={**body,"request_id":uuid4().hex}).status_code==429
    path="/voice-coach/sdk/orgs/freq/workspaces/freq/apps/freq/url?interaction_type=call&version=1"
    assert listener.get(path,headers={"X-Freq-Coach":"invalid"}).status_code==403
    x=listener.get(path,headers={"X-Freq-Coach":g});assert x.is_success,x.text
    assert x.json()["url"]=="ws://testserver/voice-coach/socket" and "apps.sarvam.ai" not in x.text
    assert listener.get(path,headers={"X-Freq-Coach":g}).status_code==403
    sock=x.json()["url"].split("testserver",1)[1];protocol=["freq-coach."+x.json()["reference_id"]]
    with pytest.raises(WebSocketDisconnect):
        with listener.websocket_connect(sock,subprotocols=protocol,headers={"origin":"https://evil.test"}):pass
    # Membership removal after grant exchange prevents the upstream connection.
    assert host.delete(f"/stations/{s}/members/"+listener.get("/state").json()["id"]).is_success
    async def never(*a,**kw):raise AssertionError("Provider must not be called")
    monkeypatch.setattr(vc,"fetch_signed",never)
    with pytest.raises(WebSocketDisconnect):
        with listener.websocket_connect(sock,subprotocols=protocol,headers={"origin":"http://testserver"}):pass
    assert vc.gate.current is None
    monkeypatch.setattr(vc,"ACTOR_DAILY",1)
    host_payload={**body,"request_id":uuid4().hex}
    assert host.post("/voice-coach/session",json=host_payload).is_success
    vc.gate.release(vc.gate.current)
    assert host.post("/voice-coach/session",json=host_payload).status_code==409
    assert host.post("/voice-coach/session",json={**body,"request_id":uuid4().hex}).status_code==429
    monkeypatch.setattr(vc,"ACTOR_DAILY",99);monkeypatch.setattr(vc,"GLOBAL_DAILY",0)
    assert host.post("/voice-coach/session",json={**body,"request_id":uuid4().hex}).status_code==429


def test_voice_coach_fixed_relay_actual_frames_and_no_reconnect(monkeypatch):
    import asyncio,json,base64
    from contextlib import asynccontextmanager
    from starlette.websockets import WebSocketDisconnect
    import pytest
    vc=configure_coach(monkeypatch);host=account();s=station(host)
    r=host.post("/voice-coach/session",json={"station":s,"language":"kn-IN","consent":True,"request_id":uuid4().hex})
    assert r.is_success,r.text
    path="/voice-coach/sdk/orgs/freq/workspaces/freq/apps/freq/url?interaction_type=call&version=1"
    exchange=host.get(path,headers={"X-Freq-Coach":r.json()["grant"]}).json();sock=exchange["url"].split("testserver",1)[1];protocol=["freq-coach."+exchange["reference_id"]]
    sent=[];events=[];calls=[]
    class Provider:
        async def send(self,raw):
            m=json.loads(raw);sent.append(m)
            if m["type"]=="client.action.interaction_start":
                await self.queue.put(json.dumps({"type":"server.action.interaction_connected","interaction_id":"secret-provider-id","reference_id":"private-provider-ref"}))
                await self.queue.put(json.dumps({"type":"server.event.transcription","role":"user","content":"private user words"}))
                await self.queue.put(json.dumps({"type":"server.event.tool_call","content":"tool data"}))
                await self.queue.put(json.dumps({"type":"server.event.transcription","role":"bot","content":"A fictional story prompt"}))
            elif m["type"]=="client.media.audio_chunk":
                await self.queue.put(json.dumps({"type":"server.media.audio_chunk","audio_base64":base64.b64encode(b"\0"*640).decode(),"status":"pending","format":"audio/wav","sample_rate":16000}))
        async def recv(self):return await self.queue.get()
    async def signed(cfg,nonce):
        assert cfg.version==7 and cfg.app=="fixture-app"
        calls.append(nonce);return vc.signed_url("wss://apps.sarvam.ai/api/app-runtime/fixture?sig=mock",nonce)
    @asynccontextmanager
    async def upstream(url):
        assert url.startswith("wss://apps.sarvam.ai/api/app-runtime/fixture?sig=mock") and "user_identifier=freq-" in url
        p=Provider();p.queue=asyncio.Queue()
        try:yield p
        finally:events.append("closed")
    monkeypatch.setattr(vc,"fetch_signed",signed);monkeypatch.setattr(vc,"upstream",upstream)
    with host.websocket_connect(sock,subprotocols=protocol,headers={"origin":"http://testserver"}) as ws:
        ws.send_json({"type":"client.action.interaction_start","origin":"client","initial_bot_message":"untrusted override","agent_variables":{"private":"ignored"}})
        conn=ws.receive_json();assert conn["interaction_id"]=="freq"
        prompt=ws.receive_json();assert prompt["content"]=="A fictional story prompt" and prompt["role"]=="bot"
        ws.send_json({"type":"client.media.audio_chunk","origin":"client","audio_base64":base64.b64encode(b"\0"*640).decode(),"format":"audio/wav","sample_rate":16000})
        assert ws.receive_json()["type"]=="server.media.audio_chunk"
        ws.send_json({"type":"client.action.state_transition","origin":"client","state":"unsafe"})
        with pytest.raises(WebSocketDisconnect):ws.receive_json()
    assert sent[0]["initial_language_name"]=="Kannada" and "agent_variables" not in sent[0] and "initial_bot_message" not in sent[0]
    assert [m["type"] for m in sent]==["client.action.interaction_start","client.media.audio_chunk"]
    assert events==["closed"] and len(calls)==1 and vc.gate.current is None
    with pytest.raises(WebSocketDisconnect):
        with host.websocket_connect(sock,subprotocols=protocol,headers={"origin":"http://testserver"}):pass


def test_voice_coach_expiry_redirect_and_frame_limits(monkeypatch):
    from backend import voice_coach as vc
    from urllib.parse import urlsplit
    local=vc.Gate();p=local.issue("a","s","en-IN");token=local.token(p,"issued")
    p.expires=0;assert local.exchange(token) is None
    new=local.issue("a","s","en-IN");assert new is not p and local.exchange(token) is None
    valid="wss://apps.sarvam.ai/api/app-runtime/fixture?sig=mock"
    assert urlsplit(vc.signed_url(valid,"x")).hostname=="apps.sarvam.ai"
    for bad in ("ws://apps.sarvam.ai/api/app-runtime/a?sig=x","wss://apps.sarvam.ai@evil.test/api/app-runtime/a?sig=x",
                "wss://apps.sarvam.ai/api/app-runtime/../outside?sig=x","wss://apps.sarvam.ai/api/app-runtime/a?sig=x#frag",
                valid+"&user_identifier=other","wss://apps.sarvam.ai/api/other?sig=x","wss://10.0.0.1/api/app-runtime/a?sig=x"):
        assert vc.signed_url(bad,"x") is None
    assert vc.client_message('{"type":"client.media.audio_chunk","origin":"client","sample_rate":8000}') is None
    assert vc.client_message("x"*(vc.MAX_CLIENT_FRAME+1)) is None
    assert vc.server_message('{"type":"server.event.transcription","role":"user","content":"private"}') is None
    assert vc.server_message('{"type":"server.event.variable_update","value":"private"}') is None
    err=RuntimeError("Synthetic redirect")
    c=vc.upstream(vc.signed_url(valid,"x"));assert c.process_redirect(err) is err


def test_voice_coach_hard_deadline_closes_provider(monkeypatch):
    import asyncio,json
    from contextlib import asynccontextmanager
    from starlette.websockets import WebSocketDisconnect
    import pytest
    vc=configure_coach(monkeypatch);host=account();s=station(host)
    r=host.post("/voice-coach/session",json={"station":s,"language":"en-IN","consent":True,"request_id":uuid4().hex})
    path="/voice-coach/sdk/orgs/freq/workspaces/freq/apps/freq/url?interaction_type=call&version=1"
    exchange=host.get(path,headers={"X-Freq-Coach":r.json()["grant"]}).json();sock=exchange["url"].split("testserver",1)[1];protocol=["freq-coach."+exchange["reference_id"]]
    closed=[]
    class Provider:
        async def send(self,raw):pass
        async def recv(self):await asyncio.sleep(5)
    async def signed(cfg,nonce):return "wss://apps.sarvam.ai/api/app-runtime/fixture?sig=mock"
    @asynccontextmanager
    async def upstream(url):
        try:yield Provider()
        finally:closed.append(True)
    monkeypatch.setattr(vc,"fetch_signed",signed);monkeypatch.setattr(vc,"upstream",upstream);monkeypatch.setattr(vc,"SECONDS",.25)
    with host.websocket_connect(sock,subprotocols=protocol,headers={"origin":"http://testserver"}) as ws:
        ws.send_json({"type":"client.action.interaction_start","origin":"client"})
        with pytest.raises(WebSocketDisconnect):ws.receive_json()
    assert closed==[True] and vc.gate.current is None


def test_voice_coach_signing_contract_fixed_headers_bounded_and_no_redirect(monkeypatch):
    import asyncio,json
    from contextlib import asynccontextmanager
    vc=configure_coach(monkeypatch);calls=[]
    class Response:
        status_code=200
        async def aiter_bytes(self):
            yield json.dumps({"url":"wss://apps.sarvam.ai/api/app-runtime/fixture?sig=synthetic","reference_id":"fixture-ref"}).encode()
    class Client:
        def __init__(self,**kw):
            assert kw=={"timeout":8,"follow_redirects":False,"trust_env":False}
        async def __aenter__(self):return self
        async def __aexit__(self,*a):pass
        @asynccontextmanager
        async def stream(self,method,url,**kw):
            assert method=="GET" and url=="https://apps.sarvam.ai/api/app-runtime/orgs/fixture-org/workspaces/fixture-workspace/apps/fixture-app/url"
            assert kw=={"params":{"interaction_type":"call","version":"7"},"headers":{"X-API-Key":"fixture-only-not-real"}}
            calls.append(1);yield Response()
    monkeypatch.setattr(vc.httpx,"AsyncClient",Client)
    result=asyncio.run(vc.fetch_signed(vc.profile(),"random"))
    assert result and result.startswith("wss://apps.sarvam.ai/api/app-runtime/fixture?sig=synthetic&") and "user_identifier=freq-random" in result and calls==[1]


def _cowork_example():
    from backend import editorial
    import json
    p=editorial.sample_packet()
    report={"packet_id":p["packet_id"],"summary":"The proposed sale is unsupported.","issues":[{"category":"unsupported_claim","severity":"review","evidence":"We sold every plant.","note":"No such sale appears in the approved source."}]}
    return p,report,json.dumps(report)


def test_cowork_manual_packet_owner_attestation_and_no_data_writes(monkeypatch):
    from backend import editorial
    p,report,raw=_cowork_example()
    host,other,outside=account(),account(),account()
    s=station(host);join(host,s,other);assert outside.get("/state").is_success;base=f"/stations/{s}/editorial"
    draft={**editorial.SAMPLE,"consent":True,"redacted":True}
    monkeypatch.setattr(editorial,"run_fixture",lambda *_: (_ for _ in ()).throw(AssertionError("unexpected outbound")))
    def counts():
        with api.transaction(write=False) as q:
            return tuple(q("select count(*) as n from "+t)[0]["n"] for t in ("episodes","drops","upload_requests"))
    before=counts()
    for actor in (other,outside):
        assert actor.get(base).status_code==403
        assert actor.post(base+"/packet",json=draft).status_code==403
        assert actor.post(base+"/review",json={"draft":draft,"report":raw}).status_code==403
        assert actor.post(base+"/fixture",json={"request_id":uuid4().hex,"consent":True}).status_code==403
    assert host.get(base).json()=={"sample":editorial.SAMPLE,"cowork_configured":False,"offline":False}
    for change in ({"consent":False},{"consent":"true"},{"redacted":False},{"source":"x@example.com"},
                   {"source":"https://example.com"},{"source":"1234567890"},{"source":"x"*1201},
                   {"source_language":"invalid"},{"extra":True}):
        assert host.post(base+"/packet",json={**draft,**change}).status_code==422
    assert host.post(base+"/packet",json={"source":"private"}).status_code==422
    result=host.post(base+"/packet",json=draft)
    assert result.json()=={"packet_id":p["packet_id"],"prompt":p["prompt"]}
    assert host.post(base+"/review",json={"draft":draft,"report":raw}).json()==report
    assert host.post(base+"/review",json={"draft":{**draft,"proposal":"Changed."},"report":raw}).status_code==422
    assert host.post(base+"/fixture",json={"request_id":uuid4().hex,"consent":False}).status_code==422
    assert host.post(base+"/fixture",json={"request_id":uuid4().hex,"consent":True}).status_code==409
    assert counts()==before


def test_cowork_report_strict_evidence_and_event_limits():
    from backend import editorial
    import json
    p,report,raw=_cowork_example()
    for invalid in ({"packet_id":"wrong"},{"summary":"a"*501},{"issues":[{"category":"tool","severity":"review","evidence":"", "note":"No"}]},
                    {"issues":[{**report["issues"][0],"evidence":"invented excerpt"}]},
                    {"issues":[{**report["issues"][0],"note":"https://example.com"}]}, {"issues":report["issues"]*9},{"extra":True}):
        try:editorial.review(p,json.dumps({**report,**invalid}))
        except ValueError:pass
        else:assert False,invalid
    for invalid in ("{}", '{"summary":"a","summary":"b"}', raw+"\n{}","["*1500,"x"*12001):
        try:editorial.review(p,invalid)
        except ValueError:pass
        else:assert False
    text={"type":"text","delta":raw}
    done={"type":"done","session_id":"fictional-session","finish_reason":"stop","final_output":raw}
    def events(*rows):return "\n".join(json.dumps(x) for x in rows)
    assert editorial.parse_cli(events(text,done),p)==report
    for rows in ((text,), (text,{"type":"tool_call"},done),(text,{**done,"finish_reason":"approval_required"}),(text,{**done,"final_output":"other"}),(text,done,text),(text,{"type":"clarify"},done)):
        try:editorial.parse_cli(events(*rows),p)
        except ValueError:pass
        else:assert False


def test_cowork_official_cli_profile_and_preflight(tmp_path,monkeypatch):
    from backend import editorial
    import hashlib,json
    p,report,raw=_cowork_example()
    binary=tmp_path/"sarvam"
    binary.write_text("#!/usr/bin/env python3\n"
        "import sys,os,json\n"
        "assert sys.argv[1:]==['agents','run','cowork-fixture','-','--json']\n"
        "assert os.environ['SARVAM_API_KEY']=='fixture-only-not-real'\n"
        "assert 'SUPABASE_SERVICE_KEY' not in os.environ\n"
        "assert os.environ['SARVAM_NO_INPUT']=='1' and os.environ['SARVAM_MANAGED_AGENTS_BASE_URL']=='https://chat.sarvamclaw.sarvam.ai'\n"
        "assert sys.stdin.read()=="+repr(p["prompt"])+"\n"
        "print("+repr(json.dumps({"type":"text","delta":raw})) +")\n"
        "print("+repr(json.dumps({"type":"done","session_id":"fixture-session","finish_reason":"stop","final_output":raw}))+")\n")
    binary.chmod(0o700)
    settings={"version":1,"tool_choice":"none","builtin_tools":{k:False for k in editorial.TOOLS},
              "tool_policy":{"default":"deny","rules":[]},"limits":{"max_turns":1,"max_tool_calls_per_turn":0,"max_tokens_per_turn":8000,"max_output_tokens":1600}}
    values=dict(zip(editorial.ENV,("1","fixture-only-not-real","cowork-fixture",str(binary),hashlib.sha256(binary.read_bytes()).hexdigest(),editorial.fingerprint(settings))))
    cfg=editorial.profile(values);assert cfg and "fixture-only-not-real" not in repr(cfg)
    agent={"id":"cowork-fixture","scope":"user","isOwnedByMe":True,"agentTypes":["cowork_agent"]}
    calls=[]
    def fake_read(cfg,path):
        calls.append(path)
        return agent if path.startswith("/v2/agents/") else {"warnings":[],"settings":settings}
    monkeypatch.setattr(editorial,"_read",fake_read)
    # Use the isolated official CLI argv/environment/stdin/event contract with
    # a local dummy executable; never install or call the genuine remote CLI.
    result=editorial.run_fixture(cfg);assert result["review"]==report
    assert calls==["/v2/agents/cowork-fixture","/v1/agents/cowork-fixture/settings"]
    monkeypatch.setattr(editorial,"_cli",lambda *_: (_ for _ in ()).throw(AssertionError("unsafe run")))
    for types in (["managed_agent"],[],["cowork_agent","managed_agent"],None):
        agent["agentTypes"]=types; assert editorial.run_fixture(cfg)["status"]=="unavailable"
    agent["agentTypes"]=["cowork_agent"]
    settings["builtin_tools"]["web_search"]=True
    assert editorial.run_fixture(cfg)["status"]=="unavailable"
    settings["builtin_tools"]["web_search"]=False
    binary.chmod(0o777);assert editorial.profile(values) is None
    binary.chmod(0o700);binary.write_text("changed")
    assert editorial.run_fixture(cfg)["status"]=="unavailable"


def test_cowork_fixture_only_one_use_daily_quota_and_owner_recheck(monkeypatch):
    from backend import editorial
    p,report,_=_cowork_example()
    host=account();s=station(host);base=f"/stations/{s}/editorial"
    monkeypatch.setattr(editorial,"profile",lambda:object())
    calls=[]
    def fixture(cfg):
        calls.append(1)
        return {"status":"review","review":report,"fixture":True,"offline":True}
    monkeypatch.setattr(editorial,"run_fixture",fixture)
    key=uuid4().hex
    assert host.post(base+"/fixture",json={"request_id":key,"consent":True,"source":"not allowed"}).status_code==422
    assert host.post(base+"/fixture",json={"request_id":key,"consent":True}).json()["review"]==report
    assert host.post(base+"/fixture",json={"request_id":key,"consent":True}).status_code==409
    assert host.post(base+"/fixture",json={"request_id":uuid4().hex,"consent":True}).is_success
    assert host.post(base+"/fixture",json={"request_id":uuid4().hex,"consent":True}).status_code==429
    assert calls==[1,1]
    another=account();s2=station(another);base2=f"/stations/{s2}/editorial"
    def leave(cfg):
        with api.transaction() as q:q("delete from members where station=:s",s=s2)
        return {"status":"review","review":report}
    monkeypatch.setattr(editorial,"run_fixture",leave)
    assert another.post(base2+"/fixture",json={"request_id":uuid4().hex,"consent":True}).status_code==403


def test_cowork_preflight_transport_uses_fixed_host_headers_no_redirect(monkeypatch,tmp_path):
    from backend import editorial
    import json,httpx
    from contextlib import contextmanager
    cfg=editorial.Profile("fixture-only-not-real","fixture",tmp_path/"unused","a"*64,"b"*64)
    calls=[]
    @contextmanager
    def stream(method,url,**kw):
        calls.append(url)
        assert method=="GET" and url==editorial.BASE+"/v2/agents/fixture"
        assert kw["headers"]["Authorization"]=="Bearer fixture-only-not-real"
        assert kw["headers"]["X-Panja-Origin"]=="managed_agents"
        assert kw["follow_redirects"] is False and kw["trust_env"] is False
        yield httpx.Response(200,json={"agentTypes":["cowork_agent"]})
    monkeypatch.setattr(editorial.httpx,"stream",stream)
    assert editorial._read(cfg,"/v2/agents/fixture")=={"agentTypes":["cowork_agent"]}
    assert len(calls)==1


def share_queued_fixture(client, base, *, early=False, request_id=None):
    response=client.post(base+"/drops",files={"audio":("fixture.mp3",sample,"audio/mpeg")},
                         data={"request_id":request_id or uuid4().hex,"consent":"false","early_listen":str(early)})
    assert response.is_success,response.text
    return response.json()


def test_queued_listen_requires_author_opt_in_and_current_station_membership():
    import io,wave
    owner,guest,outsider=account(),account(),account()
    sid=station(owner);base="/stations/"+sid;join(owner,sid,guest)
    req=uuid4().hex
    withheld=share_queued_fixture(owner,base,request_id=req)
    # Retrying an already successful upload never changes its privacy decision.
    assert share_queued_fixture(owner,base,early=True,request_id=req)==withheld
    shared=share_queued_fixture(guest,base,early=True)
    selected=lambda c:next(x for x in c.get("/state").json()["stations"] if x["id"]==sid)
    for listener in (owner,guest):
        st=selected(listener);assert st["pending"]==2
        assert {p["id"] for p in st["early_listens"]}=={shared}
        assert all(set(x)=={"id","author","name","created","expires"} for x in st["early_listens"])
    assert selected(owner)["drops"][0]["early_listen_expires"] is None
    assert selected(guest)["drops"][0]["early_listen_expires"]>api.time.time()
    assert guest.get("/audio/drop/"+withheld).status_code==403
    assert outsider.get("/audio/drop/"+shared).status_code==403
    assert not any(x["id"]==sid for x in outsider.get("/state").json()["stations"])
    for who,d in ((owner,withheld),(owner,shared),(guest,shared)):
        r=who.get("/audio/drop/"+d);assert r.is_success and r.headers["content-type"]=="audio/wav"
        assert r.headers["cache-control"]=="private, no-store"
        with wave.open(io.BytesIO(r.content),"rb") as f:
            assert (f.getnchannels(),f.getsampwidth(),f.getframerate())==(1,2,24000)
            assert f.getnframes()>2400
    assert guest.post("/drops/"+withheld+"/early-listen",json={"enabled":True}).status_code==403
    assert owner.post("/drops/"+withheld+"/early-listen",json={"enabled":"true"}).status_code==422
    grant=owner.post("/drops/"+withheld+"/early-listen",json={"enabled":True}).json()
    assert grant["enabled"] and grant["expires"]==selected(owner)["next_broadcast"]["at"]
    assert owner.post("/drops/"+withheld+"/early-listen",json={"enabled":True}).json()==grant
    assert guest.get("/audio/drop/"+withheld).is_success
    assert owner.post("/drops/"+withheld+"/early-listen",json={"enabled":False}).json()=={"enabled":False,"expires":None}
    assert guest.get("/audio/drop/"+withheld).status_code==403
    assert owner.get("/audio/drop/"+withheld).is_success
    assert guest.delete("/drops/"+shared).is_success
    assert owner.get("/audio/drop/"+shared).status_code==403
    assert not selected(owner)["early_listens"]
    # No unsafe leftover jobs for later worker tests.
    assert owner.delete("/drops/"+withheld).is_success


def test_queued_listen_expiry_revoke_regrant_and_removal_during_storage_fetch(monkeypatch):
    owner,guest=account(),account();sid=station(owner);base="/stations/"+sid;join(owner,sid,guest)
    d=share_queued_fixture(owner,base,early=True)
    with api.transaction() as q:
        key=q("select audio from drops where id=:d",d=d)[0]["audio"]
        q("update queued_listens set granted=:g,expires=:e where drop_id=:d",g=api.time.time()-20,e=api.time.time()-1,d=d)
    current=lambda c:next(x for x in c.get("/state").json()["stations"] if x["id"]==sid)
    assert not current(guest)["early_listens"] and guest.get("/audio/drop/"+d).status_code==403
    assert owner.get("/audio/drop/"+d).is_success
    assert owner.post("/drops/"+d+"/early-listen",json={"enabled":True}).is_success
    real=api.obj;fired=[]
    def revoke_then_regrant(k,method="GET",data=None):
        cached=real(k,method,data)
        if k==key and method=="GET" and not fired:
            fired.append(True)
            assert owner.post("/drops/"+d+"/early-listen",json={"enabled":False}).is_success
            assert owner.post("/drops/"+d+"/early-listen",json={"enabled":True}).is_success
        return cached
    monkeypatch.setattr(api,"obj",revoke_then_regrant)
    assert guest.get("/audio/drop/"+d).status_code==403 and fired==[True]
    monkeypatch.setattr(api,"obj",real);assert guest.get("/audio/drop/"+d).is_success
    member_id=guest.get("/state").json()["id"]
    def remove_during_fetch(k,method="GET",data=None):
        cached=real(k,method,data)
        if k==key and method=="GET":assert owner.delete(base+"/members/"+member_id).is_success
        return cached
    monkeypatch.setattr(api,"obj",remove_during_fetch)
    assert guest.get("/audio/drop/"+d).status_code==403
    monkeypatch.setattr(api,"obj",real);assert owner.get("/audio/drop/"+d).is_success
    assert owner.delete("/drops/"+d).is_success


def test_structured_broadcast_receipt_preserves_daily_snapshot_and_ends_early_listen(monkeypatch):
    from datetime import datetime,timedelta,timezone
    owner,guest=account(),account();sid=station(owner);base="/stations/"+sid;join(owner,sid,guest)
    calls=[];monkeypatch.setattr(worker,"call",lambda *a,**kw:calls.append(a) or {})
    empty=owner.post(base+"/episodes?receipt=true",json={}).json();assert empty["outcome"]=="empty" and empty["id"] is None
    first=share_queued_fixture(guest,base,early=True)
    assert guest.post(base+"/episodes?receipt=true",json={}).status_code==403
    made=owner.post(base+"/episodes?receipt=true",json={}).json();eid=made["id"]
    assert made["outcome"]=="created" and made["status"]=="queued" and made["pending"]==0
    assert owner.get("/audio/drop/"+first).status_code==403 # assigned, not just ready
    worker.produce(claim_fixture(eid));before=owner.get("/audio/"+eid).content
    late=share_queued_fixture(owner,base,early=True);assert guest.get("/audio/drop/"+late).is_success
    reused=owner.post(base+"/episodes?receipt=true",json={}).json()
    assert reused["id"]==eid and reused["outcome"]=="reused" and reused["status"]=="ready" and reused["pending"]==1
    assert reused["next_broadcast"]["day"]>reused["day"]
    assert owner.post(base+"/episodes",json={}).json()==eid # legacy client contract
    assert guest.get("/audio/"+eid).content==before
    private_reply=guest.post("/segments/"+first+"/replies",files={"audio":("fixture.mp3",sample,"audio/mpeg")},data={"request_id":uuid4().hex,"early_listen":"true"})
    assert private_reply.status_code==422
    with api.transaction() as q:
        st=q("select * from stations where id=:s",s=sid)[0]
        available=datetime.fromtimestamp(reused["next_broadcast"]["at"],timezone.utc)+timedelta(seconds=1)
        second=api.queue(q,st,now=available)
        assert second!=eid and not q("select 1 from queued_listens where drop_id=:d",d=late)
    assert guest.get("/audio/drop/"+late).status_code==403
    worker.produce(claim_fixture(second));assert guest.get("/audio/"+second).is_success
    assert [p["id"] for p in api.json.loads(guest.get("/episodes/"+second).json()["manifest"]) if p["author"]]==[late]
    assert guest.get("/audio/"+eid).content==before and not calls


def test_queued_permission_ends_when_station_schedule_changes():
    owner,guest=account(),account();sid=station(owner);base="/stations/"+sid;join(owner,sid,guest)
    d=share_queued_fixture(guest,base,early=True)
    assert owner.get("/audio/drop/"+d).is_success
    assert owner.post(base+"/settings",json=dict(name="New fixture name",freq=99.9,zone="UTC",alarm="00:00",lang="hi-IN")).is_success
    assert owner.get("/audio/drop/"+d).is_success
    assert owner.post(base+"/settings",json=dict(name="New fixture name",freq=99.9,zone="UTC",alarm="20:00",lang="hi-IN")).is_success
    assert owner.get("/audio/drop/"+d).status_code==403
    assert guest.get("/audio/drop/"+d).is_success and guest.delete("/drops/"+d).is_success

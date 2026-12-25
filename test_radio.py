import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

# Never run integration tests against hosted services.
temp = TemporaryDirectory()
os.environ["DATA_DIR"] = temp.name
for key in ["HOSTED", "DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_KEY", "SUPABASE_ANON_KEY", "PUBLIC_ORIGIN", "SARVAM_API_KEY"]:
    os.environ.pop(key, None)
from fastapi.testclient import TestClient

import api
import worker

sample = Path("samples/mum.mp3").read_bytes()


def account():
    c = TestClient(api.app)
    c.headers.update({"authorization": "Bearer " + uuid4().hex, "x-freq": "1"})
    return c


def station(c):
    return c.post(
        "/stations",
        json=dict(
            name="Test", freq=99.9, zone="Asia/Kolkata", alarm="00:00", lang="hi-IN"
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
    worker.tick()
    e = host.get(base + "/episodes").json()[0]["id"]
    parts = api.json.loads(host.get("/episodes/" + e).json()["manifest"])
    assert [p["id"] for p in parts] == ["host-" + opted, opted, private]
    assert parts[1]["captions"]["kn-IN"] == "ನಮಸ್ಕಾರ"
    assert parts[2]["captions"] == {}
    assert parts[1]["end"] == parts[2]["start"]
    assert sent == [
        "speech-to-text",
        "translate",
        "translate",
        "v2/chat/completions",
        "text-to-speech",
    ]

def test_configuration_and_request_boundary():
    from server_security import hosted_config, storage_headers, MAX_CONTROL_BODY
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
    assert c.get("/config").json() == {"url":"","key":""}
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
    from server_security import hosted_config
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
        from server_security import MAX_STORAGE_BYTES, STORAGE_MIME_TYPES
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
    assert c.get("/config").json()=={"url":"https://example.invalid","key":"sb_publishable_dummy"}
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
    from server_security import MAX_STORAGE_BYTES, STORAGE_MIME_TYPES, valid_private_bucket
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

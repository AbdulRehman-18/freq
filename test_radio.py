import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

# Never run integration tests against hosted services.
temp = TemporaryDirectory()
os.environ["DATA_DIR"] = temp.name
for key in ["HOSTED", "DATABASE_URL", "SUPABASE_URL", "SARVAM_API_KEY"]:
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
    assert host.delete(base + "/members/" + listener_id).is_success
    assert listener.get("/audio/" + e).status_code == 403
    assert listener.get("/audio/" + r).status_code == 403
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
        if path == "v1/chat/completions":
            return {
                "choices": [
                    {"message": {"content": '{"id":"wrong","choice":"invented quote"}'}}
                ]
            }
        if path == "text-to-speech":
            assert args["json"]["target_language_code"] == "hi-IN"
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
        "v1/chat/completions",
        "text-to-speech",
    ]

"""Synthetic v8 editions, direct voice privacy, and local migration regressions."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import create_engine

# The existing harness supplies a disposable DB, clears credentials before
# import, and uses the packaged fictional sample. No real family media.
from test_radio import api, worker, account, station, join, send, sample, claim_fixture


def test_explicit_editions_preserve_previous_cassette_and_replies(monkeypatch):
    monkeypatch.setattr(worker, "KEY", None)
    monkeypatch.setattr(worker, "call", lambda *a, **kw: (_ for _ in ()).throw(AssertionError("unexpected provider")))
    owner, speaker, listener, outside = [account() for _ in range(4)]
    sid = station(owner); base = f"/stations/{sid}"
    join(owner, sid, speaker); join(owner, sid, listener)
    def broadcast(key):
        response = owner.post(base + "/episodes?receipt=true", json={"request_id":key})
        assert response.is_success, response.text
        return response.json()
    first = send(speaker, base + "/drops").json(); key1 = uuid4().hex
    r1 = broadcast(key1); e1 = r1["id"]
    assert r1["outcome"] == "created" and r1["edition"] == 1
    worker.produce(claim_fixture(e1))
    reply = send(listener, f"/segments/{first}/replies").json()
    original = listener.get("/episodes/" + e1).json()
    audio = listener.get("/audio/" + e1).content
    anchor = listener.get("/replies").json()
    assert len(audio)>0 and anchor[0]["source"] == first and anchor[0]["episode"] == e1
    assert listener.get("/audio/"+reply).is_success
    second = send(owner, base + "/drops").json()
    assert broadcast(key1)["id"] == e1
    assert owner.post(base+"/episodes?receipt=true",json={}).json()["id"]==e1 # legacy caller
    key2=uuid4().hex
    with ThreadPoolExecutor(max_workers=4) as pool:
        receipts=list(pool.map(broadcast,[key2]*3+[uuid4().hex]))
    e2=receipts[0]["id"]
    assert e2!=e1 and all(r["id"]==e2 and r["edition"]==2 for r in receipts)
    assert sum(r["outcome"]=="created" and not r["replay"] for r in receipts)==1
    worker.produce(claim_fixture(e2))
    assert listener.get("/episodes/"+e1).json()==original
    assert listener.get("/audio/"+e1).content==audio
    assert listener.get("/replies").json()==anchor
    s=next(x for x in listener.get("/state").json()["stations"] if x["id"]==sid)
    assert [(e["id"],e["edition"]) for e in s["episodes"]]==[(e2,2),(e1,1)]
    assert [p["id"] for p in s["episodes"][0]["parts"] if p.get("author")]==[second]
    assert [p["id"] for p in s["episodes"][1]["parts"] if p.get("author")]==[first]
    assert outside.get("/audio/"+e2).status_code==403
    assert listener.post(base+"/episodes?receipt=true",json={"request_id":uuid4().hex}).status_code==403
    assert broadcast(uuid4().hex)["id"]==e2 # no new recording
    third=send(speaker,base+"/drops").json()
    with api.transaction() as q:
        st=q("select * from stations where id=:s",s=sid)[0]
        now=datetime.now(timezone.utc)
        # Make the clip genuinely eligible for today's automatic cutoff.
        q("update drops set created=:t where id=:d",t=now.replace(hour=0,minute=0,second=0,microsecond=0).timestamp()-1,d=third)
        api.queue(q,st,now=now)
        assert q("select episode from drops where id=:d",d=third)[0]["episode"] is None
        assert len(q("select id from episodes where station=:s",s=sid))==2
    assert speaker.delete("/drops/"+third).is_success


def test_direct_voice_is_only_for_current_named_recipient(monkeypatch):
    owner, sender, recipient, bystander, outsider = [account() for _ in range(5)]
    sid=station(owner); base=f"/stations/{sid}"
    for who in (sender,recipient,bystander):join(owner,sid,who)
    ids={name:c.get("/state").json()["id"] for name,c in (("sender",sender),("recipient",recipient),("bystander",bystander),("outsider",outsider))}
    def post(target,key=None,**flags):
        return sender.post(base+"/private-voice",files={"audio":("fixture.mp3",sample,"audio/mpeg")},data={"recipient":target,"request_id":key or uuid4().hex,**flags})
    req=uuid4().hex
    created=post(ids["recipient"],req);assert created.is_success,created.text
    mid=created.json();assert post(ids["recipient"],req).json()==mid
    assert post(ids["bystander"],req).status_code==409
    assert post(ids["outsider"]).status_code==403
    assert post(ids["sender"]).status_code==422
    assert post(ids["recipient"],consent="true").status_code==422
    for party in (sender,recipient):
        visible=party.get("/private-voices").json();assert [v["id"] for v in visible]==[mid]
        assert party.get("/audio/"+mid).is_success
    for party in (owner,bystander,outsider):
        assert party.get("/private-voices").json()==[]
        assert party.get("/audio/"+mid).status_code==403
        assert mid not in party.get("/state").text
    public=next(x for x in owner.get("/state").json()["stations"] if x["id"]==sid)
    assert public["pending"]==0 and not public["episodes"] and not public["early_listens"]
    assert not any(m["has_pending"] for m in public["members"])
    assert recipient.delete("/private-voices/"+mid).status_code==403
    # Permission changes during fetch: a slow existing-byte fetch must fail
    # the second membership check and return no audio.
    with api.transaction() as q:key=q("select audio from private_voice_messages where id=:m",m=mid)[0]["audio"]
    real=api.obj;fired=[]
    def delayed(k,method="GET",data=None):
        payload=real(k,method,data)
        if k==key and method=="GET" and not fired:
            fired.append(True)
            assert owner.delete(base+"/members/"+ids["recipient"]).is_success
        return payload
    monkeypatch.setattr(api,"obj",delayed)
    assert recipient.get("/audio/"+mid).status_code==403 and fired==[True]
    monkeypatch.setattr(api,"obj",real)
    join(owner,sid,recipient)
    assert recipient.get("/audio/"+mid).status_code==403 and sender.get("/private-voices").json()==[]
    assert post(ids["recipient"],req).status_code==409
    second=post(ids["recipient"]).json()
    assert sender.delete("/private-voices/"+second).is_success
    assert recipient.get("/audio/"+second).status_code==403


def test_sqlite_v7_edition_upgrade_preserves_old_values(tmp_path,monkeypatch):
    engine=create_engine("sqlite:///"+str(tmp_path/"fixture-v7.db"))
    monkeypatch.setattr(api,"db",engine)
    try:
        historical=("e","s","2026-01-01","ready","opaque-audio","[]",2,123.0,4,5,6,7)
        with engine.begin() as c:
            c.exec_driver_sql("create table episodes(id text primary key,station text,day text,status text,audio text,manifest text,attempts integer,lease double precision,revision integer,calls integer,listens integer,sent integer,unique(station,day))")
            c.exec_driver_sql("insert into episodes values(?,?,?,?,?,?,?,?,?,?,?,?)",historical)
            c.exec_driver_sql("create table schema_migrations(version integer primary key, applied double precision)")
            c.exec_driver_sql("insert into schema_migrations values "+",".join(f"({i},0)" for i in range(1,8)))
        api.init();api.init()
        with engine.begin() as c:
            assert tuple(c.exec_driver_sql("select * from episodes").first())==historical+(1,)
            assert c.exec_driver_sql("select max(version) from schema_migrations").scalar()==8
            c.exec_driver_sql("insert into episodes(id,station,day,edition,status) values('e2','s','2026-01-01',2,'ready')")
            assert c.exec_driver_sql("select count(*) from episodes").scalar()==2
    finally:engine.dispose()

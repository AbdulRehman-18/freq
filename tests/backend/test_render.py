"""Offline regression tests for the Render runtime contract; no hosted calls."""
import asyncio
import importlib.util
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

import pytest
from backend.server_security import RequestGuard, hosted_config, verify_existing_freq_schema

spec = importlib.util.spec_from_file_location("serve_render", Path(__file__).resolve().parents[2] / "scripts" / "serve-render.py")
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)

REF = "a" * 20
POOLER = "fixture.pooler.supabase.com"
FAKE = "\n".join([
    f"SUPABASE_URL=https://{REF}.supabase.co",
    "SUPABASE_ANON_KEY=sb_publishable_fixture",
    "SUPABASE_SERVICE_KEY=sb_secret_fixture",
    f"DATABASE_URL=postgresql+psycopg://postgres.{REF}:fake@{POOLER}:5432/postgres?sslmode=require",
    "SARVAM_API_KEY=fixture-key",
])
RENDER = {"RENDER": "true", "RENDER_EXTERNAL_URL": "https://freq-fixture.onrender.com", "PORT": "12345"}


def test_hosted_settings_never_fallback_or_inherit_old_key():
    config = launcher.settings({**RENDER, "HOSTED": "0", "SARVAM_API_KEY": "ignore-me", "DATA_DIR": "stale", "FREQ_ALLOW_HOSTED_MIGRATION":"1"}, FAKE)
    assert "FREQ_ALLOW_HOSTED_MIGRATION" not in config
    assert config["HOSTED"] == "1"
    assert config["PORT"] == "12345"
    assert config["FREQ_RENDER_PROFILE"] == "1"
    assert config["PUBLIC_ORIGIN"] == "https://freq-fixture.onrender.com"
    assert config["SARVAM_API_KEY"] == "fixture-key"
    assert hosted_config(config).origin == config["PUBLIC_ORIGIN"]
    assert "SARVAM_API_KEY" not in launcher.settings({**RENDER,"SARVAM_API_KEY":"old"}, FAKE.rsplit("\n",1)[0])
    for bad in ({"RENDER":"false"}, {"RENDER_EXTERNAL_URL":"http://freq-fixture.onrender.com"},
                {"RENDER_EXTERNAL_URL":"https://evil.invalid"}, {"RENDER_EXTERNAL_URL":"https://freq-fixture.onrender.com/other"},
                {"PUBLIC_ORIGIN":"https://elsewhere.onrender.com"}, {"PORT":"not-a-port"}, {"PORT":"80"}):
        with pytest.raises(ValueError):
            launcher.settings({**RENDER, **bad}, FAKE)
    for bad in ("", FAKE + "\nHOSTED=0", FAKE + "\nSUPABASE_URL=duplicate", FAKE.replace("DATABASE_URL=", "OTHER="),
                FAKE.replace(f"postgres.{REF}:", f"postgres.{'b'*20}:"),
                FAKE.replace(POOLER,"fixture.example.invalid"), FAKE.replace("sslmode=require","sslmode=disable"),
                FAKE.replace("sb_publishable_fixture","sb_secret_fixture"),
                FAKE.replace("sb_secret_fixture","sb_publishable_fixture")):
        with pytest.raises(ValueError):
            launcher.settings(RENDER, bad)


def test_realtime_csp_allows_only_the_configured_secure_project_and_same_origin_socket():
    hosted=hosted_config(launcher.settings(RENDER,FAKE))
    assert RequestGuard(None,hosted).headers["content-security-policy"].split("connect-src ")[1].split(";")[0] == f"'self' https://{REF}.supabase.co wss://{REF}.supabase.co wss://freq-fixture.onrender.com"
    assert RequestGuard(None).headers["content-security-policy"].split("connect-src ")[1].split(";")[0] == "'self'"


def test_scheduler_key_is_optional_runtime_only_and_format_checked():
    name="FREQ_SCHEDULER_SECRET"
    dummy="ab"*32
    assert name not in launcher.settings({**RENDER,name:"discard-inherited"},FAKE)
    assert launcher.settings(RENDER,FAKE,dummy+"\n")[name]==dummy
    for malformed in ("", "short", "g"*64, "A"*64):
        with pytest.raises(ValueError):
            launcher.settings(RENDER,FAKE,malformed)


def test_existing_hosted_schema_gate_is_read_only_and_fails_closed():
    expected={"profiles","schema_migrations"}
    def fixture(*,tables=None,versions=(1,2),schema_grant=False,table_grant=0):
        calls=[]
        def q(sql,**params):
            calls.append(sql)
            assert sql.lstrip().lower().startswith("select")
            if "relrowsecurity" in sql:
                return tables if tables is not None else [{"name":v,"rls":True} for v in expected]
            if "schema_migrations" in sql:
                return [{"version":v} for v in versions]
            if "has_schema_privilege" in sql:
                assert params["role"] in ("anon","authenticated")
                return [{"permitted":schema_grant}]
            if "has_table_privilege" in sql:
                assert params["role"] in ("anon","authenticated")
                return [{"exposed":table_grant}]
            raise AssertionError("Unknown verification query")
        return q,calls
    q,calls=fixture()
    verify_existing_freq_schema(q,expected,2)
    assert len(calls)==6
    for mutation in ({"tables":[{"name":"profiles","rls":True}]},
                     {"tables":[{"name":v,"rls":False} for v in expected]},
                     {"versions":(1,)},{"schema_grant":True},{"table_grant":1}):
        q,_=fixture(**mutation)
        with pytest.raises(RuntimeError):
            verify_existing_freq_schema(q,expected,2)


def test_container_default_runs_supervisor_not_single_api():
    dockerfile=(Path(__file__).resolve().parents[2]/"Dockerfile").read_text()
    assert 'CMD ["python","scripts/serve-render.py"]' in dockerfile


def test_render_low_resource_gate_covers_complete_response():
    async def run():
        entered, release = asyncio.Event(), asyncio.Event()
        async def app(scope, receive, send):
            if scope["path"].startswith("/audio/"):
                entered.set(); await release.wait()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})
        middleware = RequestGuard(app, hosted=hosted_config(launcher.settings(RENDER, FAKE)), low_resource=True)
        async def request(path, method="GET", host="freq-fixture.onrender.com"):
            result = []
            async def send(msg): result.append(msg)
            async def receive(): return {"type":"http.request","body":b"","more_body":False}
            await middleware({"type":"http","method":method,"path":path,"client":("203.0.113.1", 2345),
                              "headers":[(b"host",host.encode()),(b"x-freq",b"1")]}, receive, send)
            return result[0]["status"]
        first = asyncio.create_task(request("/audio/fixture"))
        await entered.wait()
        assert await request("/audio/second") == 429
        assert await request("/healthz") == 200
        assert await request("/healthz", host="evil.invalid") == 403
        release.set()
        assert await first == 200
        assert await request("/audio/second") == 200
        assert middleware.uploads.acquire(blocking=False)
        assert not middleware.uploads.acquire(blocking=False)
        middleware.uploads.release()
    asyncio.run(run())


def test_supervisor_stops_sibling_on_exit(tmp_path):
    pidfile = tmp_path / "worker.pid"
    def command(kind):
        if kind == "api":
            return [sys.executable, "-c", "import time;time.sleep(0.9)"]
        return [sys.executable, "-c", "import os,time,pathlib;pathlib.Path(__import__('sys').argv[1]).write_text(str(os.getpid()));time.sleep(60)", str(pidfile)]
    assert launcher.supervise(dict(os.environ), command=command) == 1
    pid = int(pidfile.read_text())
    with pytest.raises(ProcessLookupError):
        os.kill(pid, 0)


def test_voice_coach_config_is_optional_runtime_secret_only():
    vars={"FREQ_VOICE_COACH_ENABLED":"1","SARVAM_VOICE_API_KEY":"fixture-only-not-real","SARVAM_VOICE_ORG_ID":"fixture-org",
          "SARVAM_VOICE_WORKSPACE_ID":"fixture-workspace","SARVAM_VOICE_APP_ID":"fixture-app",
          "SARVAM_VOICE_VERSION":"7","FREQ_VOICE_COACH_LANGUAGES":"en-IN,kn-IN"}
    assert not (vars.keys() & launcher.settings({**RENDER,**vars},FAKE).keys())
    configured=launcher.settings(RENDER,FAKE+"\n"+"\n".join(k+"="+v for k,v in vars.items()))
    assert all(configured[k]==v for k,v in vars.items())


def test_cowork_config_is_optional_runtime_secret_only():
    vars={"FREQ_COWORK_ENABLED":"1","SARVAM_COWORK_API_KEY":"fixture-only-not-real","SARVAM_COWORK_AGENT_ID":"fixture-cowork",
          "FREQ_COWORK_CLI_PATH":"/opt/fake-cli","FREQ_COWORK_CLI_SHA256":"ab"*32,"FREQ_COWORK_SETTINGS_SHA256":"cd"*32}
    assert not (vars.keys() & launcher.settings({**RENDER,**vars},FAKE).keys())
    configured=launcher.settings(RENDER,FAKE+"\n"+"\n".join(k+"="+v for k,v in vars.items()))
    assert all(configured[k]==v for k,v in vars.items())

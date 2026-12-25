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
from backend.server_security import RequestGuard, hosted_config

spec = importlib.util.spec_from_file_location("serve_render", Path(__file__).resolve().parents[2] / "scripts" / "serve-render.py")
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)

FAKE = "\n".join([
    "SUPABASE_URL=https://fixture.example.invalid",
    "SUPABASE_ANON_KEY=public-fixture",
    "SUPABASE_SERVICE_KEY=server-fixture",
    "DATABASE_URL=postgresql+psycopg://fake:fake@fixture.example.invalid/postgres?sslmode=require",
    "SARVAM_API_KEY=fixture-key",
])
RENDER = {"RENDER": "true", "RENDER_EXTERNAL_URL": "https://freq-fixture.onrender.com", "PORT": "12345"}


def test_hosted_settings_never_fallback_or_inherit_old_key():
    config = launcher.settings({**RENDER, "HOSTED": "0", "SARVAM_API_KEY": "ignore-me", "DATA_DIR": "stale"}, FAKE)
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
    for bad in ("", FAKE + "\nHOSTED=0", FAKE + "\nSUPABASE_URL=duplicate", FAKE.replace("DATABASE_URL=", "OTHER=")):
        with pytest.raises(ValueError):
            launcher.settings(RENDER, bad)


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

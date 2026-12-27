"""Render Free entrypoint: hosted-only, one HTTP process and one worker.

The secret file is read at runtime, never sourced as shell code. It contains
only the allowlisted service values; no environment values are logged.
The immutable static release is built before Git push, not on the 0.1 CPU host.
"""
import os
import re
import runpy
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
SECRET_FILE = Path("/etc/secrets/freq-runtime.env")
SCHEDULER_FILE = Path("/etc/secrets/freq-scheduler.key")
REQUIRED = frozenset(("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_KEY", "DATABASE_URL"))
ALLOWED = REQUIRED | {"SARVAM_API_KEY","SARVAM_VOICE_API_KEY","SARVAM_VOICE_ORG_ID","SARVAM_VOICE_WORKSPACE_ID","SARVAM_VOICE_APP_ID","SARVAM_VOICE_VERSION","FREQ_VOICE_COACH_ENABLED","FREQ_VOICE_COACH_LANGUAGES","FREQ_COWORK_ENABLED","SARVAM_COWORK_API_KEY","SARVAM_COWORK_AGENT_ID","FREQ_COWORK_CLI_PATH","FREQ_COWORK_CLI_SHA256","FREQ_COWORK_SETTINGS_SHA256"}


def parse_secrets(source):
    if len(source) > 32_768:
        raise ValueError("Runtime secret file exceeds size limit")
    result = {}
    for line in source.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or key not in ALLOWED or key in result or not value.strip() or value != value.strip():
            raise ValueError("Invalid, duplicate or unsupported runtime secret field")
        result[key] = value
    if not REQUIRED <= result.keys():
        raise ValueError("Runtime secret file missing required hosted settings")
    return result


def verify_project_identity(secrets):
    """The hosted Auth/Storage project and session-pooler DB must agree."""
    from sqlalchemy.engine import make_url
    from sqlalchemy.exc import ArgumentError
    try:
        url = urlsplit(secrets["SUPABASE_URL"])
        match = re.fullmatch(r"([a-z0-9]{20})[.]supabase[.]co", url.hostname or "")
        if (url.scheme != "https" or not match or url.username is not None or url.password is not None
                or url.port is not None or url.path not in ("", "/") or url.query or url.fragment):
            raise ValueError
        ref = match[1]
        db = make_url(secrets["DATABASE_URL"])
        if (db.drivername != "postgresql+psycopg" or db.username != "postgres." + ref
                or not db.password or not db.host or not db.host.endswith(".pooler.supabase.com")
                or db.port != 5432 or db.database != "postgres"
                or db.query.get("sslmode") not in ("require", "verify-ca", "verify-full")
                or not secrets["SUPABASE_ANON_KEY"].startswith("sb_publishable_")
                or not secrets["SUPABASE_SERVICE_KEY"].startswith("sb_secret_")):
            raise ValueError
    except (KeyError, AttributeError, TypeError, ValueError, ArgumentError):
        raise ValueError("Hosted Supabase project/session-pooler/credential type mismatch") from None


def settings(env, secret_text, scheduler_text=None):
    # Trust the platform's fixed external URL, never a request Host or
    # X-Forwarded header. A custom origin is deliberately out of this profile.
    if env.get("RENDER") != "true":
        raise ValueError("Render production profile requires Render runtime")
    raw = env.get("RENDER_EXTERNAL_URL", "")
    origin = urlsplit(raw)
    if (origin.scheme != "https" or not origin.hostname or not origin.hostname.endswith(".onrender.com")
            or origin.username or origin.password or origin.port is not None or origin.path not in ("", "/")
            or origin.query or origin.fragment):
        raise ValueError("Expected the assigned HTTPS Render service origin")
    public = "https://" + origin.hostname.lower()
    if env.get("PUBLIC_ORIGIN", public).rstrip("/") != public:
        raise ValueError("PUBLIC_ORIGIN does not match the assigned HTTPS Render origin")
    try:
        port = int(env.get("PORT", "10000"))
        if not 1024 <= port <= 65535:
            raise ValueError
    except (TypeError, ValueError):
        raise ValueError("Invalid Render PORT") from None
    # Always source the credentials from the runtime file. Do not inherit an
    # accidental build-time value, alternate DB or new Sarvam credential.
    result = {k: v for k, v in env.items() if k not in ALLOWED and k not in {"FREQ_ALLOW_HOSTED_MIGRATION","FREQ_SCHEDULER_SECRET"}}
    # A separate runtime secret file avoids touching existing credentials.
    # Ignore inherited build-time or ordinary environment values.
    if scheduler_text is not None:
        scheduler_key = scheduler_text.strip()
        if not re.fullmatch(r"[0-9a-f]{64}", scheduler_key):
            raise ValueError("Invalid scheduler key file")
        result["FREQ_SCHEDULER_SECRET"] = scheduler_key
    secrets = parse_secrets(secret_text)
    verify_project_identity(secrets)
    result.update(secrets)
    result.update(HOSTED="1", PUBLIC_ORIGIN=public, PORT=str(port), FREQ_RENDER_PROFILE="1",
                  DIST_DIR=str(ROOT / "dist"), PYTHONDONTWRITEBYTECODE="1", PYTHONUNBUFFERED="1")
    return result


def child(kind):
    try:
        os.chdir(ROOT)
        sys.path.insert(0, str(ROOT))
        if kind == "api":
            from backend.api import app
            import uvicorn
            uvicorn.run(app, host="0.0.0.0", port=int(os.environ["PORT"]), workers=1,
                        proxy_headers=False, access_log=False, limit_concurrency=8,
                        timeout_keep_alive=2, timeout_graceful_shutdown=10, ws_max_size=131072, ws_max_queue=4)
        elif kind == "worker":
            # Lower scheduling priority to preserve interactive latency.
            try:
                os.nice(5)
            except OSError:
                pass
            runpy.run_module("backend.worker", run_name="__main__")
        else:
            raise ValueError("Unknown service child")
    except Exception:
        # Tracebacks from dependency startup or an upstream response may leak
        # credentials or user media details. Report a fixed operational event.
        print(f"FREQ {kind} startup or runtime failed; verify configured services", file=sys.stderr, flush=True)
        return 1
    return 0


def supervise(config, command=None):
    """Both children are required; fail/restart together, stop process groups."""
    children = []
    stopping = False
    command = command or (lambda kind: [sys.executable, __file__, "--child", kind])
    def stop(_signum=None, _frame=None):
        nonlocal stopping
        stopping = True
        for p in children:
            # Include any FFmpeg process belonging to the child group.
            try:
                os.killpg(p.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
    old = {s: signal.signal(s, stop) for s in (signal.SIGINT, signal.SIGTERM)}
    code = 1
    try:
        for role in ("api", "worker"):
            if stopping:
                break
            child_config=config if role=="api" else {k:v for k,v in config.items() if not k.startswith(("FREQ_COWORK_","SARVAM_COWORK_"))}
            children.append(subprocess.Popen(command(role), env=child_config, start_new_session=True, cwd=ROOT))
        print("FREQ supervisor started one API and one worker", flush=True)
        while not stopping and all(p.poll() is None for p in children):
            time.sleep(0.25)
        code = 0 if stopping else 1
    finally:
        stop()
        deadline = time.monotonic() + 12
        for p in children:
            try:
                p.wait(timeout=max(0.1, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(p.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                p.wait()
        # A child could exit first while a subprocess is still in its group.
        for p in children:
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        for sig, previous in old.items():
            signal.signal(sig, previous)
    return code


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--child":
        return child(sys.argv[2])
    try:
        # Refuse incomplete release or missing hosted credentials; no local
        # synthetic demo or on-disk SQLite is ever started on Render.
        if not (ROOT / "dist/index.html").is_file():
            raise ValueError("Static release missing")
        config = settings(dict(os.environ), SECRET_FILE.read_text(),
                          SCHEDULER_FILE.read_text() if SCHEDULER_FILE.is_file() else None)
        sys.path.insert(0, str(ROOT))
        from backend.server_security import hosted_config
        if hosted_config(config) is None:
            raise ValueError("Hosted config required")
        # Request temp spooling and all incidental local data are ephemeral,
        # unique to this container boot. Database/audio remain in Supabase.
        with tempfile.TemporaryDirectory(prefix="freq-render-") as scratch:
            config.update(DATA_DIR=scratch, TMPDIR=scratch)
            return supervise(config)
    except Exception:
        print("FREQ Render startup refused: check static release, exact HTTPS origin and private runtime secret file", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

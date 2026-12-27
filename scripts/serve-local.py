"""Session-only localhost FREQ preview supervisor. No hosted credentials."""
import os
import signal
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
os.chdir(root)
config = dict(os.environ)
for name in ("HOSTED","DATABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_KEY","SUPABASE_ANON_KEY","PUBLIC_ORIGIN","SARVAM_API_KEY","SARVAM_VOICE_API_KEY","SARVAM_VOICE_ORG_ID","SARVAM_VOICE_WORKSPACE_ID","SARVAM_VOICE_APP_ID","SARVAM_VOICE_VERSION","FREQ_VOICE_COACH_ENABLED","FREQ_VOICE_COACH_LANGUAGES","FREQ_COWORK_ENABLED","SARVAM_COWORK_API_KEY","SARVAM_COWORK_AGENT_ID","FREQ_COWORK_CLI_PATH","FREQ_COWORK_CLI_SHA256","FREQ_COWORK_SETTINGS_SHA256"):
    config.pop(name, None)
config["DATA_DIR"]=str(root/".data")
config["DIST_DIR"]=str(root/"dist")
config["PATH"]="/opt/homebrew/bin:/usr/local/bin:"+config.get("PATH","/usr/bin:/bin:/usr/sbin:/sbin")
if not shutil.which("ffmpeg",path=config["PATH"]):raise SystemExit("FFmpeg unavailable to local preview")
ai=False
if "--with-sarvam" in sys.argv:
    # Explicit local preview choice only. Do not process any prior pending
    # opted-in material just because a key was added. No contents inspected.
    db=root/".data/freq.db"
    pending=0
    if db.is_file():
        try:
            with sqlite3.connect(f"file:{db}?mode=ro",uri=True,timeout=2) as c:
                pending=c.execute("select count(*) from drops where consent=1 and (episode is null or episode in (select id from episodes where status in ('queued','working','failed')))").fetchone()[0]
        except sqlite3.Error:
            pending=1
    source=root/".env.supabase.local"
    if not pending and source.is_file() and not source.is_symlink() and source.stat().st_mode&0o777==0o600:
        keys=[line.split("=",1)[1] for line in source.read_text().splitlines() if line.startswith("SARVAM_API_KEY=")]
        if len(keys)==1 and keys[0].startswith("sk_"):
            config["SARVAM_API_KEY"]=keys[0]
            ai=True
    if not ai:print("Local AI not enabled: key or prior consent-work gate failed; no prior audio sent.",flush=True)
print("FREQ local demo; Sarvam="+("enabled on explicitly opted-in new recordings" if ai else "off"),flush=True)
children=[]
def stop(*_):
    for child in children:
        if child.poll() is None:child.terminate()
signal.signal(signal.SIGTERM,stop)
signal.signal(signal.SIGINT,stop)
try:
    # Both children share only the local SQLite DB; no hosted stack.
    children.append(subprocess.Popen([sys.executable,"-m","backend.worker"],env=config))
    children.append(subprocess.Popen([sys.executable,"-m","uvicorn","backend.api:app","--host","127.0.0.1","--port","8000","--no-access-log","--no-proxy-headers","--limit-concurrency","25","--ws-max-size","131072","--ws-max-queue","4"],env=config))
    print("LOCAL_WORKER_PID",children[0].pid,"LOCAL_API_PID",children[1].pid,flush=True)
    result=children[1].wait()
finally:
    stop()
    for child in children:
        try:child.wait(timeout=10)
        except subprocess.TimeoutExpired:print("Child still stopping",child.pid,flush=True)
raise SystemExit(result)

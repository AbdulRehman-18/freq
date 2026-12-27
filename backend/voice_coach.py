"""Bounded, optional Sarvam Voice Agents relay. Never store conversation media.

Official @sarvam/voice-agents-sdk 0.0.42 protocol. Provider credentials and
signed upstream URLs remain server-side; the browser receives a one-use
FREQ capability for this exact session. No arbitrary proxy, tools or calls.
"""
import asyncio
import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import threading
import time
from dataclasses import dataclass
from urllib.parse import parse_qsl, urlencode, urlsplit

import httpx
from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException
from starlette.websockets import WebSocketDisconnect
from .language_support import PROFILES
from .server_security import is_loopback

SIGNER = "https://apps.sarvam.ai/api/app-runtime/"
WS_HOST = "apps.sarvam.ai"
WS_PREFIX = "/api/app-runtime/"
LANGUAGES = dict(zip(("en-IN","hi-IN","kn-IN","bn-IN","gu-IN","mr-IN","pa-IN","ta-IN","te-IN","ml-IN","od-IN"),
                     ("English","Hindi","Kannada","Bengali","Gujarati","Marathi","Punjabi","Tamil","Telugu","Malayalam","Odia")))
FIXTURE_MODE = False
SECONDS = 60
GRANT_TTL = 30
GLOBAL_DAILY = 12
ACTOR_DAILY = 3
MAX_CLIENT_FRAME = 12288
MAX_SERVER_FRAME = 131072
MAX_INPUT_BYTES = 60 * 32000
MAX_OUTPUT_BYTES = 90 * 32000
SAFE_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
_TOKEN = re.compile(r"[a-f0-9]{32}\.[a-f0-9]{64}")
_KEY = secrets.token_bytes(32)
_LOG = logging.getLogger("freq.voice.private")
_LOG.handlers[:] = [logging.NullHandler()]
_LOG.propagate = False
_LOG.setLevel(logging.CRITICAL + 1)


@dataclass(frozen=True, repr=False)
class Profile:
    org: str
    workspace: str
    app: str
    version: int
    key: str
    languages: tuple[str, ...]


def profile():
    if os.getenv("FREQ_VOICE_COACH_ENABLED") != "1":
        return None
    org, workspace, app = (os.getenv(k,"") for k in ("SARVAM_VOICE_ORG_ID","SARVAM_VOICE_WORKSPACE_ID","SARVAM_VOICE_APP_ID"))
    key=os.getenv("SARVAM_VOICE_API_KEY","")
    version=os.getenv("SARVAM_VOICE_VERSION","")
    languages=tuple(dict.fromkeys(os.getenv("FREQ_VOICE_COACH_LANGUAGES","").split(",")))
    if (not all(SAFE_ID.fullmatch(v) for v in (org,workspace,app)) or not 1<=len(key)<=512
            or any(c.isspace() for c in key) or not re.fullmatch(r"[1-9][0-9]{0,8}",version)
            or not languages or not set(languages)<=LANGUAGES.keys() or not set(languages)<=PROFILES.keys()):
        return None
    return Profile(org,workspace,app,int(version),key,languages)


@dataclass(repr=False)
class Permit:
    nonce: str
    actor: str
    station: str
    lang: str
    expires: float
    stage: str = "issued"


class Gate:
    """One reserved or active call per single FREQ API process; no reconnect."""
    def __init__(self):
        self.lock=threading.Lock()
        self.current=None

    def token(self,p,stage):
        payload=f"freq.voice.v1.{stage}.{p.nonce}".encode()
        return p.nonce+"."+hmac.new(_KEY,payload,hashlib.sha256).hexdigest()

    def issue(self,actor,station,lang):
        with self.lock:
            now=time.monotonic()
            if self.current and (self.current.stage=="active" or self.current.expires>now):
                return None
            self.current=Permit(secrets.token_hex(16),actor,station,lang,now+GRANT_TTL)
            return self.current

    def _advance(self,token,stage,next_stage):
        with self.lock:
            p=self.current
            if (not p or p.stage!=stage or time.monotonic()>=p.expires or
                    not isinstance(token,str) or not _TOKEN.fullmatch(token) or
                    not hmac.compare_digest(token,self.token(p,stage))):
                return None
            p.stage=next_stage
            return p

    def exchange(self,token):
        return self._advance(token,"issued","socket")

    def claim(self,token):
        return self._advance(token,"socket","active")

    def release(self,p):
        with self.lock:
            if self.current is p:self.current=None


gate=Gate()


def allowed_origin(host,origin,peer,hosted):
    if hosted:return host==urlsplit(hosted.origin).netloc and origin==hosted.origin
    try:hostname=urlsplit("//"+host).hostname
    except ValueError:return False
    local=(is_loopback(peer) and hostname in ("127.0.0.1","localhost","::1")) or (peer=="testclient" and host=="testserver")
    return local and origin=="http://"+host


def signed_url(value,nonce):
    """Exact fixed Sarvam origin and path family, no redirects/userinfo/proxy.
    Reject undocumented hosts until real authorized contract verification."""
    if not isinstance(value,str) or len(value)>4096 or any(c.isspace() or ord(c)<32 or c=="\\" for c in value):
        return None
    try:p=urlsplit(value)
    except ValueError:return None
    if (p.scheme!="wss" or p.netloc!=WS_HOST or not p.path.startswith(WS_PREFIX) or not p.query
            or p.fragment or p.username or p.password or "%" in p.path or ".." in p.path.split("/")):
        return None
    extra={"user_identifier":"freq-"+nonce,"user_identifier_type":"custom","input_sample_rate":"16000",
           "output_sample_rate":"16000","interaction_type":"call"}
    try:keys=[k for k,v in parse_qsl(p.query,max_num_fields=16)]
    except ValueError:return None
    if set(keys)&extra.keys():return None
    return value+"&"+urlencode(extra)


async def fetch_signed(cfg,nonce):
    path=f"orgs/{cfg.org}/workspaces/{cfg.workspace}/apps/{cfg.app}/url"
    async with httpx.AsyncClient(timeout=8,follow_redirects=False,trust_env=False) as client:
        async with client.stream("GET",SIGNER+path,params={"interaction_type":"call","version":str(cfg.version)},
                                 headers={"X-API-Key":cfg.key}) as response:
            if response.status_code!=200:return None
            raw=bytearray()
            async for chunk in response.aiter_bytes():
                raw.extend(chunk)
                if len(raw)>16384:return None
    try:data=json.loads(raw)
    except (ValueError,TypeError):return None
    if not isinstance(data,dict) or not isinstance(data.get("reference_id"),str) or not 1<=len(data["reference_id"])<=256:return None
    return signed_url(data.get("url"),nonce)


class NoRedirect(connect):
    def process_redirect(self,exc):
        # websockets otherwise follows redirects. Never connect to an
        # alternative signed URL, even when the original host requests it.
        return exc


def upstream(url):
    return NoRedirect(url,proxy=None,open_timeout=7,close_timeout=1,ping_interval=15,ping_timeout=5,
                      max_size=MAX_SERVER_FRAME,max_queue=4,write_limit=16384,compression=None,logger=_LOG)


def parse(raw,limit):
    if not isinstance(raw,str) or len(raw)>limit:return None
    try:message=json.loads(raw)
    except (ValueError,TypeError,RecursionError):return None
    return message if isinstance(message,dict) else None


def pcm(value,maximum):
    if not isinstance(value,str) or len(value)>((maximum+2)//3)*4:return None
    try:decoded=base64.b64decode(value,validate=True)
    except (ValueError,TypeError):return None
    return len(decoded) if len(decoded)<=maximum and len(decoded)%2==0 else None


def start_message(lang):
    # No caller-supplied prompt, variables, user name, email or family content.
    return {"type":"client.action.interaction_start","origin":"client","timestamp":time.time(),
            "initial_language_name":LANGUAGES[lang]}


def client_message(raw):
    msg=parse(raw,MAX_CLIENT_FRAME)
    if not msg or msg.get("origin")!="client":return None
    kind=msg.get("type")
    out={"type":kind,"origin":"client","timestamp":time.time()}
    if kind=="client.media.audio_chunk":
        n=pcm(msg.get("audio_base64"),8192)
        if not n or msg.get("format")!="audio/wav" or msg.get("sample_rate")!=16000:return None
        out.update(audio_base64=msg["audio_base64"],format="audio/wav",sample_rate=16000)
        return out,n
    if kind=="client.system.pong":
        event=msg.get("event_id")
        if not isinstance(event,str) or not SAFE_ID.fullmatch(event):return None
        out["event_id"]=event
        return out,0
    if kind=="client.action.interaction_end":return out,0
    return None


def server_message(raw):
    msg=parse(raw,MAX_SERVER_FRAME)
    if not msg:return None
    kind=msg.get("type")
    out={"type":kind,"origin":"server","timestamp":time.time()}
    if kind=="server.media.audio_chunk":
        value=msg.get("audio_base64","");n=pcm(value,90000)
        if n is None or msg.get("status") not in ("pending","completed","failed") or msg.get("sample_rate",16000)!=16000 or msg.get("format","audio/wav")!="audio/wav":return None
        out.update(audio_base64=value,status=msg["status"],format="audio/wav",sample_rate=16000)
        return out,n
    if kind=="server.action.interaction_connected":
        # SDK needs a connection marker, not the provider's identifiers.
        out.update(reference_id="freq",interaction_id="freq")
    elif kind=="server.event.transcription":
        # Only the assistant's last short prompt is shown; no user transcript.
        if msg.get("role")!="bot":return None
        content=msg.get("content")
        if not isinstance(content,str) or not content:return None
        out.update(role="bot",content=content[:300])
    elif kind=="server.system.ping":
        event=msg.get("event_id")
        if not isinstance(event,str) or not SAFE_ID.fullmatch(event):return None
        out["event_id"]=event
    elif kind not in ("server.event.user_interrupt","server.action.interaction_end","server.event.user_speech_start","server.event.user_speech_end"):
        return None
    return out,0


async def relay(ws,p,cfg,authorize,protocol):
    """One hard-duration, bounded upstream call; membership checked repeatedly."""
    code=1000
    try:
        if not await asyncio.to_thread(authorize,p):return
        await ws.accept(subprotocol=protocol)
        async with asyncio.timeout(SECONDS):
            first=parse(await asyncio.wait_for(ws.receive_text(),5),MAX_CLIENT_FRAME)
            if not first or first.get("type")!="client.action.interaction_start" or first.get("origin")!="client":
                code=1008;return
            url=await fetch_signed(cfg,p.nonce)
            if not url or not await asyncio.to_thread(authorize,p):
                code=1013;return
            async with upstream(url) as provider:
                if not await asyncio.to_thread(authorize,p):
                    code=1008;return
                await provider.send(json.dumps(start_message(p.lang)))
                async def mic():
                    total=0;frames=0
                    while True:
                        raw=await ws.receive_text();parsed=client_message(raw)
                        if parsed is None:raise ValueError("Invalid client frame")
                        msg,n=parsed;total+=n;frames+=1
                        if total>MAX_INPUT_BYTES or frames>4000:raise ValueError("Input limit")
                        if msg["type"]=="client.action.interaction_end":return
                        await provider.send(json.dumps(msg,separators=(",",":")))
                async def speaker():
                    total=0;frames=0
                    while True:
                        raw=await provider.recv();frames+=1
                        if frames>4000:raise ValueError("Output limit")
                        parsed=server_message(raw)
                        if parsed is None:continue
                        msg,n=parsed;total+=n
                        if total>MAX_OUTPUT_BYTES:raise ValueError("Output limit")
                        await ws.send_text(json.dumps(msg,separators=(",",":")))
                        if msg["type"]=="server.action.interaction_end":return
                async def membership():
                    while True:
                        await asyncio.sleep(3)
                        if not await asyncio.to_thread(authorize,p):return
                tasks=[asyncio.create_task(fn()) for fn in (mic,speaker,membership)]
                try:
                    done,_=await asyncio.wait(tasks,return_when=asyncio.FIRST_COMPLETED)
                    for task in done:task.result()
                finally:
                    for task in tasks:task.cancel()
                    await asyncio.gather(*tasks,return_exceptions=True)
    except (TimeoutError,WebSocketDisconnect):
        pass
    except (httpx.HTTPError,WebSocketException,OSError,ValueError,RuntimeError):
        code=1011
    finally:
        # Exceptions are deliberately not logged with provider URL/PCM/text.
        try:await ws.close(code=code)
        except (RuntimeError,WebSocketDisconnect):pass
        gate.release(p)

"""Consent-bound Content Studio preset-voice localization, no voice cloning.

Only exact documented Sarvam API and signed same-origin job paths are accepted.
Callers persist durable stage fences before external mutations. No retries.
"""
import io
import json
import math
import os
import re
import unicodedata
import wave
from urllib.parse import urlsplit

import httpx
from .language_support import PROFILES

BASE = "https://api.sarvam.ai/dubbing"
VOICE = "ishita"
MAX_PCM = 15 * 48000
MAX_WAV = 8_000_000
MAX_VTT = 64_000
MAX_POLLS = 24
TTL = 3600
PENDING = frozenset(("queued", "in_progress", "processing"))
_JOB = re.compile(r"(?:dub_[A-Za-z0-9_-]{8,80}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})")
_TIMECODE = re.compile(r"(?:(\d{2}):)?([0-5]\d):([0-5]\d)\.(\d{3})")


def configured():
    return bool(os.getenv("SARVAM_API_KEY"))


def language(code):
    if code not in PROFILES:
        raise ValueError("Unsupported language")
    # Content Studio uses or-IN, while FREQ STT/TTS uses od-IN.
    return "or-IN" if code == "od-IN" else code


def valid_job(value):
    return isinstance(value,str) and _JOB.fullmatch(value) is not None


def wav_source(pcm):
    if not isinstance(pcm,bytes) or not 48000<=len(pcm)<=MAX_PCM or len(pcm)%2:
        raise ValueError("Choose a single-speaker recording between 1 and 15 seconds")
    with io.BytesIO() as output:
        with wave.open(output,"wb") as wav:
            wav.setparams((1,2,24000,0,"NONE","NONE"))
            wav.writeframes(pcm)
        return output.getvalue()


def valid_signed(value,path):
    if not isinstance(value,str) or len(value)>4096 or any(c.isspace() or ord(c)<32 or ord(c)==127 for c in value):
        return False
    try:p=urlsplit(value)
    except ValueError:return False
    return (p.scheme=="https" and p.netloc=="api.sarvam.ai" and p.path==path
            and bool(p.query) and not p.fragment and not p.username and not p.password)


def _transport(method,url,auth=True,limit=1_000_000,**kw):
    """Explicit per-request auth; signed media never receives the API key."""
    headers=dict(kw.pop("headers",{}))
    if auth:
        key=os.getenv("SARVAM_API_KEY")
        if not key:return 0,b""
        headers["api-subscription-key"]=key
    try:
        with httpx.stream(method,url,headers=headers,timeout=15,
                          follow_redirects=False,trust_env=False,**kw) as response:
            body=bytearray()
            for part in response.iter_bytes(chunk_size=65536):
                body.extend(part)
                if len(body)>limit:return 0,b""
            return response.status_code,bytes(body)
    except (httpx.HTTPError,ValueError,TypeError):
        return 0,b""


def api(method,path,**kw):
    code,raw=_transport(method,BASE+path,True,**kw)
    try:res=json.loads(raw)
    except (ValueError,TypeError):res=None
    data=res.get("data") if isinstance(res,dict) and res.get("status")=="success" else None
    return code,data if isinstance(data,dict) else None


def create(src,target):
    if not configured() or src==target:return {"status":"unavailable"}
    try:source,destination=language(src),language(target)
    except ValueError:return {"status":"unavailable"}
    code,data=api("POST","/jobs",json={"src_lang":source,"target_langs":[destination],
        "export_options":["audio","vtt"],"voice_cloning":False,"voice_id":VOICE,
        "num_speakers":1,"pace_preset":"normal","editor_flow":False,"job_name":"FREQ single voice"})
    if code==200 and data:
        job=data.get("job_id");signed=data.get("upload_url")
        if (valid_job(job) and data.get("voice_cloning") is False and data.get("processing_started") is False
                and valid_signed(signed,"/dubbing/uploads/"+job)):
            return {"status":"created","job_id":job,"upload_url":signed}
    return {"status":"unknown" if code in (0,200) or code>=500 else "unavailable"}


def upload(job,signed,wav):
    if not valid_job(job) or not valid_signed(signed,"/dubbing/uploads/"+job):
        return "unavailable"
    # No auth header and no redirects on a provider-signed media URL.
    code,_=_transport("PUT",signed,False,limit=64_000,
        headers={"Content-Type":"audio/wav","x-ms-blob-type":"BlockBlob"},content=wav)
    return "uploaded" if code in (200,201,202,204) else "unknown" if code==0 or code>=500 else "unavailable"


def start(job):
    if not valid_job(job):return "unavailable"
    code,data=api("POST","/jobs/"+job+"/start")
    if code==200 and data and data.get("job_id")==job and data.get("status") in PENDING:
        return "pending"
    # A lost/ambiguous start may have actually started. Check status, not again.
    return "checking" if code in (0,200) or code>=500 else "unavailable"


def inspect(job,target):
    if not configured() or not valid_job(job):return {"status":"unavailable"}
    try:lang=language(target)
    except ValueError:return {"status":"unavailable"}
    code,data=api("GET","/jobs/"+job+"/live-status")
    if code in (0,429) or code>=500:return {"status":"pending"}
    if code!=200 or not data or data.get("job_id")!=job:return {"status":"unavailable"}
    status=data.get("status")
    if status=="not_started":return {"status":"unknown"}
    if status in PENDING:return {"status":"pending"}
    if status not in ("completed","partial_failure"):return {"status":"unavailable"}
    code,export=api("GET","/jobs/"+job+"/export-status",params={"limit":5})
    if code in (0,429) or code>=500:return {"status":"pending"}
    if code!=200 or not export or not isinstance(export.get("exports"),list) or len(export["exports"])>5:
        return {"status":"unavailable"}
    found={}
    for item in export["exports"]:
        if not isinstance(item,dict):return {"status":"unavailable"}
        if item.get("target_language")!=lang or item.get("export_type") not in ("audio","vtt"):continue
        fmt=item["export_type"]
        if fmt in found:return {"status":"unavailable"}
        if item.get("status") in ("failed","rejected","deleted"):return {"status":"unavailable"}
        if item.get("status")!="completed":continue
        signed=item.get("download_url")
        if item.get("is_stale") is not False or not valid_signed(signed,f"/dubbing/exports/{job}/{lang}/{fmt}"):
            return {"status":"unavailable"}
        found[fmt]=signed
    return {"status":"exports","urls":found} if set(found)=={"audio","vtt"} else {"status":"pending"}


def wav_duration(raw):
    if not isinstance(raw,bytes) or len(raw)>MAX_WAV or not raw.startswith(b"RIFF"):
        return None
    try:
        with wave.open(io.BytesIO(raw),"rb") as wav:
            n=wav.getnframes();rate=wav.getframerate();channels=wav.getnchannels();width=wav.getsampwidth()
            if channels not in (1,2) or width not in (1,2,3,4) or not 8000<=rate<=96000 or wav.getcomptype()!="NONE":
                return None
            if not .1<=n/rate<=45 or len(wav.readframes(n))!=n*channels*width:return None
            return n/rate
    except (wave.Error,EOFError,ValueError,ZeroDivisionError):
        return None


def seconds(value):
    match=_TIMECODE.fullmatch(value)
    if not match:return None
    h,m,s,ms=match.groups()
    return int(h or 0)*3600+int(m)*60+int(s)+int(ms)/1000


def cues(raw,duration):
    """Parse only bounded timed text cues; do not render embedded HTML."""
    try:content=raw.decode("utf-8-sig").replace("\r\n","\n").replace("\r","\n")
    except (UnicodeDecodeError,AttributeError):return None
    if len(raw)>MAX_VTT or not re.match(r"^WEBVTT(?:[ \t][^\n]*)?\n",content):return None
    result=[];total=0;last=0.0
    for block in re.split(r"\n[ \t]*\n",content.strip())[1:]:
        if block.startswith(("NOTE","STYLE","REGION")):continue
        lines=block.splitlines()
        if not lines:continue
        index=0 if "-->" in lines[0] else 1
        if len(lines)<index+2 or "-->" not in lines[index]:return None
        start,end=lines[index].split("-->",1)
        begin=seconds(start.strip());finish=seconds(end.strip().split(" ",1)[0])
        if begin is None or finish is None or not last<=begin<finish<=duration+2:return None
        value=" ".join(line.strip() for line in lines[index+1:]).strip()
        if not value or len(value)>500 or any(unicodedata.category(c) in ("Cc","Cs") for c in value):return None
        # VTT markup is treated as plain text (no DOM insertion or URL loads).
        total+=len(value)
        if len(result)>=100 or total>6000:return None
        result.append({"start":begin,"end":finish,"text":value});last=begin
    return result or None


def retrieve(job,target,urls):
    """Read exact completed audio and VTT only. Signed URLs stay server-side."""
    lang=language(target)
    if not valid_job(job) or set(urls)!={"audio","vtt"}:
        return None
    for fmt in ("audio","vtt"):
        if not valid_signed(urls[fmt],f"/dubbing/exports/{job}/{lang}/{fmt}"):return None
    ac,raw=_transport("GET",urls["audio"],False,limit=MAX_WAV)
    if ac!=200:return None
    duration=wav_duration(raw)
    if duration is None:return None
    vc,vtt=_transport("GET",urls["vtt"],False,limit=MAX_VTT)
    if vc!=200:return None
    captions=cues(vtt,duration)
    if captions is None:return None
    return raw,captions

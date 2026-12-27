"""Bounded, opt-in one-page Document AI Parse. No automatic upload/retry."""
import json
import os
import re
import struct
import subprocess
import threading
import unicodedata

import httpx
from . import memory
from .language_support import PROFILES

BASE = "https://api.sarvam.ai/doc-ai/v1/job"
MODEL = "sarvam-vision-v1"
MAX_IMAGE = 4_000_000
MAX_BODY = 6000
MAX_TITLE = 100
MAX_POLLS = 24
SCAN_TTL = 3600
_job_pattern = re.compile(r"(?:[0-9]{8}_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
_decode_slot = threading.BoundedSemaphore(1)
PENDING = frozenset(("pending", "running"))
TERMINAL = frozenset(("completed", "partially_completed", "failed", "rejected"))


def configured():
    return bool(os.getenv("SARVAM_API_KEY"))


def clean_text(value, limit=MAX_BODY):
    if not isinstance(value, str) or len(value) > limit:
        return None
    if any(unicodedata.category(c) in ("Cc", "Cs") and c not in "\n\t\r" for c in value):
        return None
    return value.strip()


def image_header(data):
    """Validate a bounded JPEG or static PNG before allowing a decode."""
    if not isinstance(data, bytes) or not 24 <= len(data) <= MAX_IMAGE:
        raise ValueError("Choose a JPEG or PNG image under 4 MB")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        if data[8:16] != b"\x00\x00\x00\rIHDR":
            raise ValueError("Invalid PNG")
        w,h = struct.unpack(">II", data[16:24])
        pos=8
        while pos+12 <= len(data):
            n=struct.unpack(">I",data[pos:pos+4])[0]
            tag=data[pos+4:pos+8]
            if n>len(data)-pos-12 or tag in (b"acTL",b"fcTL",b"fdAT"):
                raise ValueError("Choose one still image")
            pos+=n+12
            if tag==b"IEND":
                if n or pos!=len(data):
                    raise ValueError("Invalid PNG ending")
                break
        else:
            raise ValueError("Incomplete PNG")
        fmt="png_pipe"
    elif data.startswith(b"\xff\xd8"):
        pos=2;w=h=0
        while pos+4<=len(data) and data[pos]==255:
            while pos<len(data) and data[pos]==255:
                pos+=1
            if pos>=len(data):break
            marker=data[pos];pos+=1
            if marker in (0xda,0xd9) or pos+2>len(data):break
            size=int.from_bytes(data[pos:pos+2],"big")
            if size<2 or pos+size>len(data):break
            if marker in (0xc0,0xc1,0xc2):
                if size<8:break
                h,w=struct.unpack(">HH",data[pos+3:pos+7])
                break
            pos+=size
        fmt="mjpeg"
    else:
        raise ValueError("Only JPEG or PNG still images are supported")
    if not 1<=w<=4096 or not 1<=h<=4096 or w*h>12_000_000:
        raise ValueError("Photo dimensions must be at most 4096px and 12 megapixels")
    return fmt


def prepare_image(data):
    """Decode only one frame with fixed pipe-only codecs and strip all metadata."""
    fmt=image_header(data)
    if not _decode_slot.acquire(blocking=False):
        raise RuntimeError("Image processing is busy")
    try:
        # A single fresh JPEG goes to Sarvam, not an arbitrary file, original
        # filename, metadata, embedded payload, archive, URL or multi-page scan.
        proc=subprocess.run(["ffmpeg","-hide_banner","-v","error","-nostdin",
            "-max_alloc","67108864","-threads","1","-protocol_whitelist","pipe",
            "-f",fmt,"-i","pipe:0","-map","0:v:0","-frames:v","1",
            "-vf","scale=w='min(iw,2048)':h='min(ih,2048)':force_original_aspect_ratio=decrease",
            "-map_metadata","-1","-map_chapters","-1","-c:v","mjpeg","-q:v","3",
            "-threads","1","-f","image2pipe","pipe:1"],
            input=data,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=8,check=True)
        if not proc.stdout.startswith(b"\xff\xd8") or len(proc.stdout)>MAX_IMAGE:
            raise ValueError("Image could not be prepared")
        return proc.stdout
    except (subprocess.SubprocessError,OSError) as exc:
        raise ValueError("Choose a valid, readable JPEG or PNG photo") from None
    finally:
        _decode_slot.release()


def _transport(method,path,**kw):
    key=os.getenv("SARVAM_API_KEY")
    if not key:return 0,None,None
    headers={"api-subscription-key":key,**kw.pop("headers",{})}
    try:
        with httpx.stream(method,BASE+path,headers=headers,timeout=10,
                          follow_redirects=False,trust_env=False,**kw) as res:
            data=bytearray()
            for chunk in res.iter_bytes():
                data.extend(chunk)
                if len(data)>1_000_000:return 0,None,None
            return res.status_code,json.loads(data),res.headers.get("Retry-After")
    except (httpx.HTTPError,ValueError,TypeError):
        return 0,None,None


def valid_job(job):
    return isinstance(job,str) and _job_pattern.fullmatch(job) is not None


def delay(value):
    try:return max(3,min(30,int(value)))
    except (ValueError,TypeError):return 4


def submit(actor,image,lang,kind,request_id):
    """Reserve one bounded paid submission. Never retry ambiguous transport."""
    if not configured() or lang not in PROFILES or kind not in ("printed","handwritten","mixed"):
        return {"status":"unavailable"}
    if not memory._slots.acquire(blocking=False):return {"status":"unavailable"}
    try:
        if not memory._reserve(actor):return {"status":"unavailable"}
        code,res,_=_transport("POST","/parse",headers={"Idempotency-Key":request_id},
              files={"file":("family-letter.jpg",image,"image/jpeg")},
              data={"language":lang,"content_type":kind,"model":MODEL,"output_format":"json"})
        if code==201 and isinstance(res,dict) and res.get("status") in PENDING and valid_job(res.get("job_id")):
            return {"status":"pending","job_id":res["job_id"],"delay":4}
        # Lost response: cannot know if the provider created/billed a job.
        return {"status":"unknown" if code==0 or code==201 or code>=500 else "unavailable"}
    finally:
        memory._slots.release()


def read_results(job,res):
    # Exact one-page JSON contract. Never follow returned URLs or download ZIPs.
    if not isinstance(res,dict) or res.get("job_id")!=job or res.get("type")!="digitise" or res.get("status") not in ("completed","partially_completed"):
        return None
    docs=res.get("documents")
    if not isinstance(docs,list) or len(docs)!=1 or not isinstance(docs[0],dict):
        return None
    doc=docs[0];pages=doc.get("pages")
    if doc.get("page_count")!=1 or not isinstance(pages,list) or len(pages)!=1 or not isinstance(pages[0],dict) or pages[0].get("page_num")!=1:
        return None
    blocks=pages[0].get("blocks")
    if not isinstance(blocks,list) or len(blocks)>300:return None
    order=set();parts=[];partial=bool(doc.get("partial") or res.get("status")=="partially_completed")
    for b in blocks:
        if not isinstance(b,dict) or type(b.get("reading_order")) is not int or b["reading_order"]<1 or b["reading_order"] in order:
            return None
        order.add(b["reading_order"])
        # Visual descriptions are not the family's words; skip them. Table HTML
        # is kept as literal plain text for review, never rendered or executed.
        if b.get("layout_tag") in {"image","photograph","diagram","chart","advertisement","signature"}:
            partial=True;continue
        value=clean_text(b.get("text"),12000)
        if value is None:return None
        if value:parts.append((b["reading_order"],value))
    result="\n\n".join(value for _,value in sorted(parts))
    if not result:return {"status":"empty","text":""}
    if len(result)>MAX_BODY:result=result[:MAX_BODY];partial=True
    return {"status":"partial" if partial else "review","text":result}


def poll(job):
    """One bounded status read, then at most one JSON results read."""
    if not configured() or not valid_job(job):return {"status":"unavailable"}
    if not memory._slots.acquire(blocking=False):return {"status":"pending","delay":6}
    try:
        code,res,retry=_transport("GET","/"+job+"/status")
        if code in (0,429,503) or code>=500:return {"status":"pending","delay":delay(retry)}
        if code!=200 or not isinstance(res,dict) or res.get("job_id")!=job or res.get("pipeline")!="digitise":
            return {"status":"unavailable"}
        state=res.get("status")
        if state in PENDING:return {"status":"pending","delay":delay(retry)}
        if state not in TERMINAL or state in ("failed","rejected"):return {"status":"unavailable"}
        code,res,retry=_transport("GET","/"+job+"/results",params={"format":"json"})
        if code in (0,409,429,503) or code>=500:return {"status":"pending","delay":delay(retry)}
        result=read_results(job,res) if code==200 else None
        return result or {"status":"unavailable"}
    finally:
        memory._slots.release()

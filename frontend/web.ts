import {VoiceCoach} from "./voice-coach";
import {isReviewerPreview, memoryPreferences, reviewerState, reviewerAudio, SAMPLE_EPISODE} from "./reviewer-demo";
import {GuidedTour,guideScopeKey,parseGuideProgress,serializeGuideProgress,type GuideProgress,type GuideStep} from "./guided-tour";
import {
  Radio,
  CassetteTape,
  BookOpen,
  FileImage,
  PenLine,
  RefreshCw,
  Inbox,
  UserPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Settings,
  Search,
  Reply,
  Subtitles,
  X,
  Plus,
  AudioLines,
  Clock3,
  Trash2,
  Copy,
  Users,
  UserRound,
  Check,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Mic,
  Triangle,
  Volume2,
  VolumeX,
  Square,
  Send,
  createElement,
  type IconNode,
} from "lucide";
import { createClient, type SupabaseClient, type RealtimeChannel } from "@supabase/supabase-js";
import css from "./radio.css" with { type: "text" };
import { clamp, frequency as clampFrequency, dialRotation, wrapIndex, polar, turnDelta, detents } from "./radio-controls";
import { hardware3D, physicalKey } from "./hardware3d";
import { DialFoley } from "./dial-foley";
import { installPressFeedback } from "./interaction-feedback";
import { hostAvailability } from "./host-status";
import {validSlot,timeRemaining,inviteRemaining,type BroadcastSlot} from "./schedule-status";
import {privateTopic,isRefreshSignal,RefreshQueue} from "./private-updates";
import { canonicalTimeZone, detectStationTimeZone, supportedTimeZones } from "./timezones";
type Person = { name: string; id: string; has_pending?:boolean };
type Part = Person & {
  start: number;
  end: number;
  author: string;
  captions: Record<string, string>;
  host?: string;
};
type Episode = {
  day: string;
  id: string;
  edition?:number;
  revision: number;
  status: string;
  parts: Part[];
};
type QueuedVoice={id:string;author:string;name:string;created:number;expires:number};
type BroadcastReceipt={id:string|null;edition?:number|null;replay?:boolean;outcome:"created"|"reused"|"empty"|"retried";status:string|null;day:string;pending:number;next_broadcast:BroadcastSlot};
type Station = Person & {
  owner: string;
  freq: string;
  zone: string;
  alarm: string;
  lang: string;
  members: Person[];
  episodes: Episode[];
  pending: number;
  drops: { id: string; created: number; episode: string|null; lang?:string; consent?: number; memory_enabled?:number; memory_category?:string|null; private_note_version?:string|null;early_listen_expires?:number|null }[];
  early_listens?:QueuedVoice[];
  today_broadcast?:{id:string;day:string;edition?:number;status:string}|null;
  links: { token: string; remaining: number; expires?:number }[];
  next_broadcast?:BroadcastSlot;
};
const memoryTopics:Record<string,string>={uncategorized:"Uncategorized",daily:"Daily life",news:"Family news",memories:"Memories",celebration:"Celebration",advice:"Advice",other:"Other"};
type MemoryHit={segment:string;episode:string;revision:number;day:string;name:string;start:number;end:number;category:string;excerpt:string};
type MemoryResponse={mode:"keyword"|"semantic";reason:string|null;searched:number;limit:number;results:MemoryHit[]};
type FamilyLetter={id:string;title:string;body?:string;created:number;author:string;mine:boolean;shared:boolean;status:string;version?:string;poll_after?:number};
type LocalizedCue={start:number;end:number;text:string};
type Localization={id:string;drop:string;target:string;source:string;author:string;mine:boolean;shared:boolean;status:string;created:number;source_duration:number;audio_ready:boolean;version?:string;poll_after?:number;captions?:LocalizedCue[]};
function topicSelect(selected="",any=false){
  const picker=el("select");
  if(any)picker.add(new Option("Any topic",""));
  for(const [key,label] of Object.entries(memoryTopics))picker.add(new Option(label,key));
  picker.value=selected;return picker;
}
type Letter = {
  id: string;
  sender: string;
  from_name: string;
  to_name: string;
  day: string;
  edition?:number;
  created?:number;
  pos: number;
  episode: string;
  source: string;
  station: string;
};
type PrivateVoice={id:string;station:string;sender:string;recipient:string;from_name:string;to_name:string;created:number;duration:number};
type State = Person & { stations: Station[]; replies: Letter[]; private_voices?:PrivateVoice[]; server_now?:number };
const form = (key: string, value: string) => {
  const f = new FormData();
  f.set(key, value);
  return f;
};
const initial = (n: string) => n.slice(0, 1).toUpperCase();
function date(day: string) {
  return new Date(day + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
const reviewerPreview=isReviewerPreview(location);
if(reviewerPreview)window.addEventListener("hashchange",()=>{
  // A pasted invitation added to an already-open sample may be a same-document
  // hash navigation. Leave the isolated sample before handling any invite/auth.
  if(!location.hash)return;
  const url=new URL(location.href);url.searchParams.delete("demo");
  location.replace(url.pathname+url.search+url.hash);
});
const appStorage:Pick<Storage,"getItem"|"setItem"|"removeItem">=reviewerPreview?memoryPreferences():window.localStorage;
let auth: SupabaseClient | undefined;
let aiConfigured:boolean|undefined;
let realtimeConfigured=false;
let coachLanguages:string[]=[];
let coachFixture=false;
let stopActiveCoach:(()=>void)|undefined;
let stopQueuedPreview:(()=>void)|undefined;
let stopDirectPreviews:(()=>void)|undefined;
let memberVoiceId:string|undefined,privateRecipientId:string|undefined;
const broadcastIntents=new Map<string,string>();
class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function api(
  path: string,
  body?: FormData | object,
  method = body ? "POST" : "GET",
) {
  if(reviewerPreview){
    // Never fall through to the real API; the only network asset is a fixed
    // public fictional recording, fetched without authentication or cookies.
    if(method==="GET"&&path==="state")return reviewerState() as State;
    if(method==="GET"&&path==="audio/"+SAMPLE_EPISODE){
      try{return await reviewerAudio();}catch{throw new ApiError("Sample audio unavailable. Tap Play to retry.",503);}
    }
    if(method==="POST"&&path==="episodes/"+SAMPLE_EPISODE+"/listen")return null;
    throw new ApiError("This sample is read-only. Open your private station to use this feature.",403);
  }
  const token = auth
    ? (await auth.auth.getSession()).data.session?.access_token
    : appStorage.getItem("freqToken");
  if (!token) throw new ApiError("Sign in to continue",401);
  const multipart = body instanceof FormData;
  let r:Response;
  try {
    r=await fetch("/"+path,{
      method,cache:"no-store",
      headers:{"X-Freq":"1",Authorization:"Bearer "+token,...(body&&!multipart?{"Content-Type":"application/json"}:{})},
      body:multipart?body:JSON.stringify(body),
      signal:AbortSignal.timeout(multipart||path.endsWith("/localize")||path.startsWith("localizations/")&&path.endsWith("/poll")?150000:path.startsWith("audio/")||path.endsWith("/private-note/dictate")||path.endsWith("/editorial/fixture")||path.endsWith("/poll")?60000:20000),
    });
  } catch(error) {
    const timedOut=error instanceof DOMException&&(error.name==="TimeoutError"||error.name==="AbortError");
    throw new ApiError(timedOut?"Request timed out. Refresh or retry safely.":"Connection unavailable. Please try again.",503);
  }
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    throw new ApiError(
      typeof d.detail === "string" ? d.detail : "Request failed. Please try again.", r.status,
    );
  }
  const contentType=r.headers.get("content-type")||"";
  if(path.startsWith("audio/")){
    if(!contentType.toLowerCase().startsWith("audio/"))throw new ApiError("Cassette unavailable. Tap Play to retry.",503);
    return r.blob();
  }
  if(!contentType.toLowerCase().includes("json"))throw new ApiError("The radio server may be starting. Retry in a moment.",503);
  try{return await r.json();}catch{throw new ApiError("The radio returned an incomplete response. Please retry.",503);}
}
// The same checked language profiles drive the server's STT/TTS/translation.
import languageProfiles from "../shared/languages.json";
const languages:Record<string,string>=Object.fromEntries(Object.entries(languageProfiles).map(([code,p])=>[code,p.name===p.native?p.name:p.name+" · "+p.native]));
const isLanguage=(code:string)=>Object.hasOwn(languages,code);
const languageName=(code:string)=>isLanguage(code)?languages[code]:code;

function clock(n: number) {
  return Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
}
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  cls = "",
) {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
}
const ui = (id: string) =>
  document.querySelector<HTMLElement>('[data-ui="' + id + '"]')!;
const button = (id: string) => ui(id) as HTMLButtonElement;
const slider = (id: string) => ui(id) as HTMLInputElement;
function icon(node: IconNode, size = 18) {
  return createElement(node, {
    width: String(size),
    height: String(size),
    "stroke-width": "2",
  });
}
function mark(id: string, node: IconNode, size = 18) {
  ui(id).prepend(icon(node, size));
}
const root = ui("root"),
  audio = new Audio(),
  dialog = el("dialog"),
  article = el("article"),
  notice = el("div", "", "toast");
// The sound is separate from speech playback and never competes with a family
// recording. The existing volume control and browser media policy govern it.
const dialFoley = new DialFoley(()=>{
  const level=Number(document.querySelector<HTMLInputElement>('[data-ui=level]')?.value??0)/100;
  const previewPlaying=Array.from(dialog.querySelectorAll('audio')).some(a=>!a.paused);
  if(document.hidden||audio.muted||!audio.paused||previewPlaying||root.dataset.recording==='true'||dialog.querySelector('.recorder-face'))return 0;
  return Number.isFinite(level)?Math.max(0,Math.min(1,level)):0;
});
audio.addEventListener('play',()=>dialFoley.silence());
audio.addEventListener('volumechange',()=>{if(audio.muted||audio.volume===0)dialFoley.silence();});
document.addEventListener('visibilitychange',()=>{if(document.hidden)dialFoley.silence();});
window.addEventListener('pagehide',()=>dialFoley.silence());
window.addEventListener('freq-host-hidden',()=>dialFoley.silence());

document
  .querySelectorAll<HTMLElement>("[data-ui]")
  .forEach((n) => n.classList.add(n.dataset.ui!));
document.head.append(el("style", css));
// Exact currently emits its own empty favicon and permits stylesheet links only.
const favicon=document.querySelector<HTMLLinkElement>('link[rel="icon"]');
if(favicon){favicon.href="/fonts/freq-app-icon.svg";favicon.type="image/svg+xml";}
root.append(dialog);
installPressFeedback(root);
document.body.append(notice);
dialog.setAttribute("aria-labelledby", "panel-title");
dialog.append(article);
notice.role = "status";
let timer = 0, noticeMotion:Animation|undefined;
function message(text: string,kind:"info"|"success"|"error"="info") {
  // A confirmation emitted during sheet closing must stay visible afterward.
  (dialog.open&&dialog.dataset.closing!=="true" ? article : document.body).append(notice);
  notice.setAttribute("role",kind==="error"?"alert":"status");
  notice.dataset.feedbackKind=kind;notice.textContent = text;
  noticeMotion?.cancel();
  if(!reducedMotion())noticeMotion=notice.animate([{opacity:0,translate:"0 5px"},{opacity:1,translate:"0 0"}],{duration:180,easing:"cubic-bezier(.2,.78,.26,1)"});
  clearTimeout(timer);
  timer = window.setTimeout(() => notice.remove(), 4200);
}
type Run = () => unknown;
async function run(fn: Run) {
  try {
    await fn();
  } catch (e) {
    message(e instanceof Error ? e.message : "Try again","error");
  }
}
const pendingActions=new WeakSet<HTMLButtonElement>();
function perform(b:HTMLButtonElement,fn:Run){
  if(pendingActions.has(b)||b.disabled)return;
  return run(async()=>{
    const result=fn();
    if(result&&typeof (result as PromiseLike<unknown>).then==="function"){
      pendingActions.add(b);b.setAttribute("aria-busy","true");
      try{await result;}finally{pendingActions.delete(b);b.removeAttribute("aria-busy");}
    }
  });
}
function action(label: string, fn: Run, node?: IconNode, cls = "") {
  const b = el("button", label, cls);
  b.type = "button";
  if (node) b.prepend(icon(node, 16));
  b.onclick = () => {void perform(b,fn);};
  return b;
}
function field(label: string, input: HTMLElement) {
  const n = el("label", label);
  n.append(input);
  return n;
}
function input(value = "", type = "text") {
  const n = el("input");
  n.type = type;
  n.value = value;
  n.required = true;
  return n;
}
function timeZoneControl(saved?:string){
  const detected=detectStationTimeZone();
  const recognized=saved===undefined?detected.value:canonicalTimeZone(saved);
  const zone=el("select");zone.required=true;zone.autocomplete="off";zone.name="timezone";zone.setAttribute("aria-label","Time zone");
  if(!recognized){
    const option=new Option("Choose a time zone","",true,true);option.disabled=true;zone.add(option);
  }
  zone.add(new Option("UTC","UTC"));
  const groups=new Map<string,HTMLOptGroupElement>();
  for(const value of supportedTimeZones){
    if(value==="UTC")continue;
    const area=value.split("/")[0];
    let group=groups.get(area);
    if(!group){group=el("optgroup");group.label=area;zone.append(group);groups.set(area,group);}
    group.append(new Option(value.replaceAll("_"," "),value));
  }
  zone.value=recognized||"";
  const note=el("p","","language-help");note.setAttribute("aria-live","polite");
  note.id="freq-zone-help-"+crypto.randomUUID();zone.setAttribute("aria-describedby",note.id);
  const text=saved!==undefined&&!recognized
    ?"Saved time zone unavailable. Choose a supported time zone before saving."
    :saved===undefined&&!detected.automatic
    ?"Device time zone unavailable. UTC is selected; you can change it."
    :"The daily broadcast follows the selected time zone.";
  note.textContent=text;
  const describeZone=()=>{zone.title=zone.value==="UTC"?"UTC (Coordinated Universal Time)":zone.selectedOptions[0]?.text||"";};describeZone();
  zone.addEventListener("change",()=>{note.textContent="The daily broadcast follows the selected time zone.";describeZone();});
  return {zone,note};
}
function language(value = "en-IN") {
  const n = el("select");
  for (const [id, label] of Object.entries(languages))
    n.add(new Option(label, id));
  n.value = value;
  return n;
}
let preferredCaption=appStorage.getItem("freqCaptionLanguage")||"";
if(!isLanguage(preferredCaption))preferredCaption="";
let captionLanguage=preferredCaption||"en-IN";
const langTabs=el("div","","language-tabs");
const captionSelect=language(captionLanguage);captionSelect.setAttribute("aria-label","Caption language");
const captionAvailability=el("small","","caption-availability");captionAvailability.setAttribute("aria-live","polite");
captionSelect.addEventListener("change",()=>{captionLanguage=preferredCaption=captionSelect.value;appStorage.setItem("freqCaptionLanguage",preferredCaption);update();});
langTabs.append(field("Caption language",captionSelect),captionAvailability);
ui("transcript").prepend(langTabs);
let captionOptionSignature="";
let data: State = {id:"",name:"",stations:[],replies:[]},
  s: Station | undefined,
  ep: Episode | undefined,
  sid = appStorage.getItem("station") || "",
  eid = "",
  key = "",
  loaded = false,
  pendingSeek: number | undefined,
  owner = false;
let mediaLoadGeneration=0;
let playRequested:{generation:number;interruption:number;episode:string}|undefined;
let mediaStatus:"idle"|"loading"|"ready"|"failed"="idle";
let clockAnchor:{at:number;monotonic:number}|undefined;
function recordServerClock(result:State){
  clockAnchor=Number.isFinite(result.server_now)?{at:result.server_now!,monotonic:performance.now()}:undefined;
}
function serverTime(){return clockAnchor?clockAnchor.at+(performance.now()-clockAnchor.monotonic)/1000:Date.now()/1000;}
let stopActiveRecording: (() => void) | undefined;
let mediaInterruptionEpoch=0;
function pauseActiveRecording() { stopActiveRecording?.(); }
let cleanup: Run = () => {},
  revision = 0;
let panelStateRefresh:((invalidated?:boolean)=>void)|undefined;
let privateNoteId:string|undefined;
let familyLetterId:string|undefined;
let localizationId:string|undefined,localizationDropId:string|undefined;
let familyLetterMode:"scan"|"manual"="manual";
const base = () => "stations/" + s!.id;
const episodes = () => s?.episodes.filter((e) => e.status === "ready") || [];
const current = () =>
  ep?.parts.find((p) => p.end > audio.currentTime + 0.0001) || ep?.parts.at(-1);
const duration = () => ep?.parts.at(-1)?.end || 0;
const latestStatus=()=>s?.episodes[0]?.status;
const busy = () => !!s?.episodes.some(e=>e.status==="working"||e.status==="queued");
let panelMotion:Animation|undefined, panelMotionSeq=0, closing=false;
let panelTrail:string[]=[];
let lockedSignIn = false;
let setupDone=false, sessionEpoch=0, accountIdentity="", loadingAccount:Promise<void>|undefined;
let authSubscription: {unsubscribe():void}|undefined;
let shuttingDown=false;
let opener: HTMLElement | undefined;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function setView(view: "radio" | "replies" | "archive" | "settings" | "profile") {
  root.dataset.freqscreen = view;
  const ids = ["radio", "inbox", "archive", "profile"];
  const selected = view === "profile" ? 3 : view === "archive" ? 2 : view === "replies" ? 1 : view === "settings" ? -1 : 0;
  ids.forEach((id, i) => {
    if (i === selected) button(id).setAttribute("aria-current", "page");
    else button(id).removeAttribute("aria-current");
  });
}
function resetPanelMotion(){
  ++panelMotionSeq;panelMotion?.cancel();panelMotion=undefined;closing=false;
  dialog.style.removeProperty("transform");dialog.style.removeProperty("opacity");dialog.style.removeProperty("--sheet-dim");
  delete dialog.dataset.closing;delete dialog.dataset.dragging;
}
function finishClose(restoreFocus = true) {
  resetPanelMotion();
  cleanup();cleanup=()=>{};panelStateRefresh=undefined;
  if(dialog.open)dialog.close();
  article.replaceChildren();panelTrail=[];delete dialog.dataset.sheet;
  setView("radio");
  if(restoreFocus&&opener?.isConnected&&root.dataset.session==="ready")opener.focus({preventScroll:true});
}
function animatePanel(from:Keyframe,to:Keyframe,ms:number,done?:()=>void){
  const seq=++panelMotionSeq;
  panelMotion?.cancel();
  if(reducedMotion()){done?.();return;}
  panelMotion=dialog.animate([from,to],{duration:ms,easing:"cubic-bezier(.2,.78,.26,1)",fill:"none"});
  panelMotion.finished.then(()=>{if(seq!==panelMotionSeq)return;panelMotion=undefined;done?.();}).catch(()=>{});
}
function close(immediate=false){
  if(lockedSignIn)return;
  stopActiveCoach?.();stopQueuedPreview?.();stopDirectPreviews?.();
  if(immediate||!dialog.open||reducedMotion()){finishClose(!immediate);return;}
  if(closing)return;
  const c=getComputedStyle(dialog),from={transform:c.transform,opacity:c.opacity};
  const y=c.transform==="none"?0:new DOMMatrixReadOnly(c.transform).m42;
  closing=true;dialog.dataset.closing="true";
  // The content and recorder remain alive until a close actually completes.
  // Reopening/canceling starts at the presentation value, not a stale timer.
  dialog.style.removeProperty("transform");dialog.style.removeProperty("opacity");
  const down=Math.max(28,y+Math.min(130,Math.max(35,dialog.offsetHeight*.22)));
  animatePanel(from,{transform:dialog.dataset.variant==="page"?"translateY(5px)":"translateY("+down+"px) scale(.992)",opacity:0},200,()=>finishClose());
}
function attachSheetGrip(handle:HTMLElement){
  let id:number|undefined,y=0,base=0,distance=0,prevY=0,prevT=0,velocity=0;
  handle.onpointerdown=e=>{
    if(e.button!==0||id!==undefined)return;
    const displayed=getComputedStyle(dialog).transform;
    base=displayed==="none"?0:new DOMMatrixReadOnly(displayed).m42;
    resetPanelMotion();id=e.pointerId;y=prevY=e.clientY;prevT=performance.now();velocity=0;distance=Math.max(0,base);
    handle.setPointerCapture(id);dialog.dataset.dragging="true";dialog.style.transform="translateY("+distance+"px)";
  };
  handle.onpointermove=e=>{
    if(id!==e.pointerId)return;
    const now=performance.now(),dt=now-prevT;
    if(dt>0)velocity=(e.clientY-prevY)/dt;
    prevT=now;prevY=e.clientY;
    distance=Math.max(0,base+e.clientY-y);
    dialog.style.transform="translateY("+distance+"px)";
    dialog.style.setProperty("--sheet-dim",String(Math.max(.12,.72*(1-distance/Math.max(dialog.offsetHeight,1)))));
  };
  const end=(e:PointerEvent,cancel=false)=>{
    if(id!==e.pointerId)return;
    id=undefined;delete dialog.dataset.dragging;
    if(!cancel&&(distance>Math.min(150,dialog.offsetHeight*.35)||distance>22&&velocity>.65)){close();return;}
    const from={transform:getComputedStyle(dialog).transform,opacity:1};
    dialog.style.removeProperty("transform");dialog.style.removeProperty("--sheet-dim");
    animatePanel(from,{transform:"translateY(0)",opacity:1},215);
  };
  handle.onpointerup=e=>end(e);handle.onpointercancel=e=>end(e,true);handle.onlostpointercapture=e=>end(e,true);
}
function select(id: string, e = "", t = 0) {
  cancelPendingPlayback();
  persistResume(true);
  appStorage.setItem("station",sid=id);
  eid = e;
  root.dataset.mode = e ? "broadcast" : "home";
  close(true);
  render(t);
  persistResume();
  window.scrollTo({ top: 0, behavior: "auto" });
}
function selectPanel(title: string, primary = false) {
  if (!title) {
    close();
    root.dataset.mode = "home";
    window.scrollTo({ top: 0, behavior: "auto" });
    return;
  }
  if (root.dataset.session!=="ready" || !data.id) return;
  if (!s && !["Profile", "New station", "Stations", "Inbox","Join a station","Quick guide","Sign out"].includes(title))
    title = "Stations";
  if (!owner && title === "Station settings") title = "Station details";
  if (!owner && title === "Invite family") title = "Members";
  panel(title,primary);
}
root.addEventListener("click", (event) => {
  const trigger = (event.target as Element).closest<HTMLElement>("[data-ui][data-panel]");
  if (trigger) {
    // Primary navigation starts a fresh path; nested sheet actions have a back stack.
    panelTrail=[];
    opener = trigger;
    selectPanel(trigger.dataset.panel || "",true);
  }
});
button("cc").onclick = () => {
  const visible = root.dataset.captions !== "true";
  root.dataset.captions = String(visible);
  button("cc").setAttribute("aria-pressed", String(visible));
  if(reviewerPreview&&visible)requestAnimationFrame(()=>ui("transcript").scrollIntoView({block:"nearest",behavior:reducedMotion()?"auto":"smooth"}));
};
// Non-modal pages keep the dock available; Escape must work there too.
dialog.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&dialog.dataset.variant==="page"&&!e.defaultPrevented){
    e.preventDefault();close();
  }
});
dialog.oncancel = (e) => {
  e.preventDefault();
  close();
};
dialog.onclick = (e) => {
  if (e.target === dialog) close();
};
dialog.onclose = () => {
  // Switching page/dialog variants can queue a close event after reopening.
  if (!dialog.open && article.childElementCount && !lockedSignIn) finishClose(false);
};
function installRange(id: string, label: string) {
  const input = el("input", "", id);
  input.type = "range";
  input.min = "0"; input.max = "100";
  input.dataset.ui = id;
  input.setAttribute("aria-label", label);
  ui(id+"-slot").replaceWith(input);
}
type RotaryMotion = {start:()=>void;turn:(degrees:number)=>void;end:()=>void};
function rotary(node: HTMLButtonElement, change: (delta: number) => void, click: () => void, step: number, motion?:RotaryMotion) {
  let pointer: number | undefined, last: number | undefined, remainder=0, moved=false;
  let downX=0, downY=0;
  const angle=(ev: PointerEvent) => {
    const r=node.getBoundingClientRect();
    return polar(ev.clientX,ev.clientY,r.x+r.width/2,r.y+r.height/2,Math.min(r.width,r.height)/2);
  };
  // Touchstart primes Web Audio directly for mobile WebKit. No sound until a
  // trusted pointer has actually traveled through a detent.
  node.addEventListener('touchstart',ev=>{if(ev.isTrusted)dialFoley.prime();},{passive:true});
  node.onpointerdown=ev=>{
    if (pointer!==undefined || ev.button!==0) return;
    pointer=ev.pointerId; node.setPointerCapture(pointer);
    last=angle(ev); remainder=0; moved=false; downX=ev.clientX; downY=ev.clientY;
    node.dataset.turning="true"; motion?.start(); if(ev.isTrusted)dialFoley.begin();
  };
  node.onpointermove=ev=>{
    if(pointer!==ev.pointerId) return;
    if(Math.hypot(ev.clientX-downX,ev.clientY-downY)>6) moved=true;
    const next=angle(ev);
    if(next===undefined) { last=undefined; return; }
    if(last!==undefined){
      const delta=turnDelta(last,next);motion?.turn(delta);
      const result=detents(remainder,delta,step);
      remainder=result.remainder;
      if(result.steps){moved=true;if(ev.isTrusted)dialFoley.step();change(result.steps);}
    }
    last=next;
  };
  const finish=(ev: PointerEvent)=>{
    if(pointer!==ev.pointerId) return;
    pointer=undefined;last=undefined;remainder=0;delete node.dataset.turning;motion?.end();dialFoley.end();
  };
  node.onpointerup=finish;
  node.onlostpointercapture=finish;
  node.onpointercancel=ev=>{moved=true;finish(ev);};
  node.onclick=ev=>{
    if(!moved || ev.detail===0) click();
    moved=false;
  };
  const rotaryKeys=["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End"];
  let keyboardTurning=false;
  node.onkeydown=ev=>{
    if(!rotaryKeys.includes(ev.key)) return;
    ev.preventDefault();
    if(ev.isTrusted&&!keyboardTurning){keyboardTurning=true;dialFoley.begin();}
    if(ev.isTrusted)dialFoley.step();
    change(ev.key==="Home" ? -10000 : ev.key==="End" ? 10000 :
      ["ArrowUp","ArrowRight"].includes(ev.key)?1:-1);
  };
  const finishKeyboard=()=>{if(keyboardTurning){keyboardTurning=false;dialFoley.end();}};
  node.addEventListener("keyup",ev=>{if(rotaryKeys.includes(ev.key))finishKeyboard();});
  node.addEventListener("blur",finishKeyboard);
}
/** Original inline illustrations for the three fictional demo voices only. */
function demoPortraitVector(variant:number) {
  const palette=[{bg:"#cf773d",hair:"#292621",skin:"#e9bb91",shirt:"#dbc49e"},{bg:"#8b9c66",hair:"#332822",skin:"#e3b68f",shirt:"#505c37"},{bg:"#8865ad",hair:"#241f24",skin:"#d7a77e",shirt:"#cc9999"}][variant-1];
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 64 64");svg.setAttribute("aria-hidden","true");
  const shape=(tag:string,attrs:Record<string,string|number>)=>{const e=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));svg.append(e);};
  shape("circle",{cx:32,cy:32,r:32,fill:palette.bg});
  if(variant===1)shape("ellipse",{cx:32,cy:29,rx:21,ry:25,fill:palette.hair});
  shape("path",{d:"M7 64 Q10 49 25 47 L39 47 Q54 49 57 64",fill:palette.shirt});
  shape("rect",{x:27,y:40,width:10,height:12,rx:4,fill:palette.skin});
  shape("ellipse",{cx:32,cy:29,rx:16,ry:20,fill:palette.skin});
  shape("path",{d:variant===1?"M14 29 Q9 10 28 7 Q49 7 49 27 Q37 22 27 15 Q24 28 14 29":"M15 25 Q10 4 32 6 Q53 7 49 27 Q34 24 29 14 Q25 23 15 25",fill:palette.hair});
  for(const x of [26,38])shape("ellipse",{cx:x,cy:30,rx:1.6,ry:2,fill:"#271e1c"});
  shape("path",{d:"M28 39 Q32 42 36 39",fill:"none",stroke:"#895841","stroke-width":1.4,"stroke-linecap":"round"});
  if(variant===2)shape("path",{d:"M25 36 Q32 33 39 36",fill:"none",stroke:palette.hair,"stroke-width":3,"stroke-linecap":"round"});
  return svg;
}
// Three separate reference illustrations for the fictional sample voices.
// Real members still use initials and actual names. No device UI imagery.
function demoPortrait(variant:number){
  const names=["demo-mother.png","demo-father.png","demo-listener.png"];
  const art=el("img");art.src="/fonts/avatars/"+names[variant-1];art.alt="";art.setAttribute("aria-hidden","true");
  art.addEventListener("error",()=>art.replaceWith(demoPortraitVector(variant)),{once:true});return art;
}
function memberGlyph(){
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
  for(const d of ["M9.2 3.8a4.1 4.1 0 1 1 0 8.2 4.1 4.1 0 0 1 0-8.2Z","M1.6 20.3v-2.4a4.8 4.8 0 0 1 4.8-4.8h5.6a4.8 4.8 0 0 1 4.8 4.8v2.4H1.6Z","M17.7 5.1a3.5 3.5 0 0 1 0 7h-1.2a5.1 5.1 0 0 0 .1-7Z","M18.1 13.4h.7c2.2 0 3.9 1.7 3.9 3.9v3h-4.3v-2.5a6.3 6.3 0 0 0-1.7-4.4Z"]){const path=document.createElementNS("http://www.w3.org/2000/svg","path");path.setAttribute("d",d);path.setAttribute("fill","currentColor");svg.append(path);}return svg;
}
function brandMark() {
  const wordmark=document.createElementNS("http://www.w3.org/2000/svg","svg");
  wordmark.setAttribute("class","freq-wordmark");wordmark.setAttribute("viewBox","2.4 4.5 272.4 67.9");wordmark.setAttribute("aria-hidden","true");wordmark.setAttribute("focusable","false");
  const letterforms=document.createElementNS("http://www.w3.org/2000/svg","path");
  letterforms.setAttribute("fill","currentColor");letterforms.setAttribute("fill-rule","evenodd");
  letterforms.setAttribute("d","M228.00 4.92 L220.00 6.79 L214.00 9.66 L209.31 13.00 L204.67 18.00 L202.59 21.00 L198.64 29.00 L194.49 40.00 L193.22 46.00 L193.16 50.00 L193.68 53.00 L194.96 56.00 L196.48 58.00 L199.00 60.22 L202.35 62.00 L210.00 64.08 L222.00 64.51 L227.00 72.08 L243.00 72.17 L244.16 71.00 L239.50 63.00 L239.33 62.00 L248.00 56.53 L252.31 52.00 L254.46 49.00 L257.43 43.00 L263.37 28.00 L264.32 24.00 L264.27 18.00 L263.49 15.00 L261.00 11.00 L257.43 8.00 L254.00 6.31 L248.00 4.90 L244.00 4.61Z M38.00 5.89 L33.00 7.36 L27.00 10.73 L24.00 13.44 L20.62 18.00 L2.49 62.00 L2.44 63.00 L3.00 63.45 L19.00 63.43 L21.10 60.00 L27.93 43.00 L29.00 42.21 L61.00 42.17 L62.48 40.00 L64.46 35.00 L65.90 31.00 L65.68 30.00 L65.00 29.68 L35.00 29.66 L33.83 29.00 L35.76 24.00 L36.97 22.00 L39.00 20.08 L43.00 18.52 L73.00 18.24 L74.34 17.00 L78.94 6.00 L78.00 5.15 L44.00 5.24Z M84.00 5.93 L78.81 17.00 L59.63 63.00 L61.00 63.43 L76.00 63.45 L78.11 60.00 L84.00 45.79 L85.00 44.88 L86.00 44.77 L93.00 44.80 L96.00 44.89 L97.44 46.00 L102.87 60.00 L105.00 63.36 L122.00 63.49 L122.58 63.00 L122.40 62.00 L114.82 45.00 L115.00 44.29 L116.00 43.57 L121.70 42.00 L127.00 39.06 L130.16 36.00 L133.30 32.00 L135.42 28.00 L137.43 21.00 L137.34 16.00 L136.00 12.29 L134.00 9.75 L131.47 8.00 L129.00 6.80 L125.00 5.75 L86.00 5.32Z M162.00 5.95 L158.00 7.15 L153.00 9.74 L149.06 13.00 L145.83 17.00 L143.17 22.00 L133.83 45.00 L132.57 51.00 L133.31 56.00 L136.08 60.00 L139.34 62.00 L143.00 63.21 L149.00 63.64 L181.00 63.56 L182.00 62.85 L183.24 60.00 L186.39 52.00 L186.00 51.21 L158.00 50.89 L153.00 50.15 L151.82 49.00 L151.28 47.00 L153.30 41.00 L154.00 40.28 L155.00 40.17 L187.07 40.00 L188.14 39.00 L191.97 30.00 L192.00 28.74 L191.00 28.31 L160.00 28.28 L159.45 28.00 L159.14 27.00 L160.71 23.00 L162.16 21.00 L164.00 19.54 L168.00 18.37 L199.00 17.89 L200.22 16.00 L204.21 6.00 L203.00 5.25 L197.00 5.24 L169.00 5.23Z M229.00 17.87 L226.00 18.67 L222.00 20.70 L219.62 23.00 L216.66 28.00 L212.54 38.00 L211.02 44.00 L211.59 48.00 L214.00 50.29 L217.00 51.17 L226.00 51.22 L229.00 51.11 L232.00 50.25 L234.79 49.00 L237.00 47.30 L240.47 42.00 L246.13 27.00 L246.22 22.00 L244.00 19.20 L241.00 18.10 L237.00 17.60Z M96.00 18.42 L93.88 22.00 L90.00 32.07 L102.00 32.51 L110.00 32.47 L112.00 32.04 L114.31 31.00 L117.00 28.79 L118.24 27.00 L119.26 24.00 L119.35 22.00 L118.55 20.00 L116.00 18.49Z M263.00 49.84 L261.00 50.60 L258.61 53.00 L256.79 59.00 L256.71 60.00 L257.60 62.00 L259.00 63.33 L261.00 63.96 L267.00 64.08 L270.00 63.33 L272.47 61.00 L274.29 57.00 L274.71 54.00 L274.16 52.00 L273.00 50.70 L271.00 49.77Z");wordmark.append(letterforms);return wordmark;
}
function setup() {
  installRange("seek","Seek");
  installRange("level","Volume");
  // The supplied FREQ. wordmark is five editable, exactly traced vector shapes
  // (including the R and Q counters), not a substituted typeface or header image.
  ui("logo").replaceChildren(brandMark());
  ui("mark").replaceChildren("FREQ", el("b", "."));
  mark("radio", Radio);
  mark("archive", CassetteTape);
  mark("inbox", Reply);
  for(const [id,label] of [["radio","Radio"],["inbox","Replies"],["archive","Archive"]])button(id).setAttribute("aria-label",label);
  const nav=ui("nav"),profile=button("profile");
  // The generated shell originally placed the profile initial under the deck.
  // Use the same action as a visible, labeled top-level destination.
  profile.replaceChildren(icon(UserRound,20),el("div","Profile"));nav.append(profile);
  nav.setAttribute("role","navigation");nav.setAttribute("aria-label","Main navigation");
  const dock=el("div","","navigation-dock");nav.before(dock);
  const quick=el("button","","quick-record");quick.type="button";quick.dataset.ui="quick-record";quick.dataset.panel="Record";
  quick.setAttribute("aria-label","Record a voice drop");quick.title="Record a voice drop";quick.append(icon(Mic,22));
  dock.append(nav,quick);
  ui("archive-link").append(icon(ChevronDown, 13));
  const cassetteGlyph = el("span", "", "home-archive-glyph");
  cassetteGlyph.setAttribute("aria-hidden", "true");
  cassetteGlyph.append(icon(CassetteTape, 18));
  ui("tape").append(cassetteGlyph);
  mark("invite", UserPlus, 16);
  for (const [id, node] of Object.entries({
    settings: Settings,
    cc: Subtitles,
    mute: Volume2,
    art: AudioLines,
  })) {
    ui(id).replaceChildren(icon(node, id === "mute" ? 17 : 21));
  }
  mark("reply", Reply, 17);
  for (const [id, node] of Object.entries({
    record: Mic,
    previous: SkipBack,
    next: SkipForward,
    eject: Triangle,
  }))
    mark(id, node, 19);
  ui("dial").replaceChildren(el("i", "", "rotor"));
  ui("record").replaceChildren(el("span","","record-led"),el("span","RECORD","record-label"));
  button("record").setAttribute("aria-pressed","false");
  button("play").setAttribute("aria-pressed","false");
  for (const c of ["tl", "tr", "bl", "br"])
    ui("case").append(el("i", "", "screw " + c));
  ui("signal").prepend(el("i"));
  hardware3D.attach(ui("case"), "radio");
  hardware3D.attach(ui("door"), "cassette");
  physicalKey(ui("case"), button("record"), "record");
  physicalKey(ui("case"), button("play"), "play");
  audio.preload = "metadata";
  button("play").onclick = () =>
    perform(button("play"),async () => {
      if (!ep) return button("record").click();
      // iOS may wait for a user gesture before loading even metadata. If
      // the protected Blob is already attached, play from this exact gesture.
      if(playRequested){cancelPendingPlayback();message("Pending playback canceled.");return;}
      if(mediaStatus==="failed"){
        key="";render(pendingSeek);message("Retrying cassette…");return;
      }
      if(!audio.getAttribute("src")){
        // Only an explicit Play tap may queue this single load completion.
        // A retry of failed media, reload or background never auto-plays.
        if(mediaStatus==="loading"){
          playRequested={generation:mediaLoadGeneration,interruption:mediaInterruptionEpoch,episode:ep.id};
          update();message("Loading cassette… Tap Play again to cancel.");
        }
        return;
      }
      if (!audio.paused) return audio.pause();
      await startPlayback();
    });
  button("previous").onclick = () => skip(-1);
  button("next").onclick = () => skip(1);
  const gain = slider("level"),
    seek = slider("seek");
  gain.value = "75";
  audio.volume = 0.75;
  let lastAudibleVolume=75;
  gain.style.setProperty("--progress", "75%");
  gain.oninput = () => {
    gain.style.setProperty("--progress", gain.value + "%");
    audio.volume = +gain.value / 100;
    audio.muted = +gain.value === 0;
    if(+gain.value>0)lastAudibleVolume=+gain.value;
    gain.setAttribute("aria-valuetext",gain.value+" percent");
    ui("mute").setAttribute("aria-label",audio.muted?"Unmute":"Mute");
    ui("mute").setAttribute("aria-pressed",String(audio.muted));
    ui("mute").replaceChildren(icon(audio.muted ? VolumeX : Volume2, 17));
  };
  button("mute").onclick = () => {
    gain.value = +gain.value ? "0" : String(lastAudibleVolume);
    gain.dispatchEvent(new Event("input"));
  };
  gain.dispatchEvent(new Event("input"));
  seek.step = "0.01";
  seek.oninput = () => {
    if (loaded) audio.currentTime = +seek.value;
    update();
  };
  audio.ontimeupdate = audio.onseeked = update;
  audio.onplay = audio.onpause = audio.onended = transport;
  transport();
  const dial = button("dial");
  function tune(delta: number) {
    if (!s || data.stations.length < 2) return;
    const list=data.stations, index=list.findIndex(item=>item.id===s?.id);
    const next=delta===-10000 ? 0 : delta===10000 ? list.length-1 : wrapIndex(index+delta,list.length);
    if(list[next].id!==s.id) select(list[next].id);
  }
  rotary(dial,tune,()=>button("station").click(),34,{
    start:()=>{radioDragAngle=s?dialRotation(+s.freq):0;},
    turn:degrees=>{if(radioDragAngle!==undefined){radioDragAngle+=degrees;paintRadioAngle(radioDragAngle);}},
    end:()=>{radioDragAngle=undefined;paintRadioAngle(s?dialRotation(+s.freq):0);},
  });
  button("broadcast").onclick = () =>
    perform(button("broadcast"),async () => {
      if(!s)return;
      const station=s.id,epoch=sessionEpoch,zone=s.zone;
      const failed=!s.pending&&s.episodes[0]?.status==="failed"?s.episodes[0].id:undefined;
      const nonce=broadcastIntents.get(station)||crypto.randomUUID();broadcastIntents.set(station,nonce);
      let result:any;
      try{result=await api(failed?"episodes/"+failed+"/retry":base()+"/episodes?receipt=true",failed?{}:{request_id:nonce});}
      catch(error){if(error instanceof ApiError&&error.status<500)broadcastIntents.delete(station);throw error;}
      broadcastIntents.delete(station);
      if(epoch!==sessionEpoch||s?.id!==station)return;
      const receipt:BroadcastReceipt|undefined=result&&typeof result==="object"&&"outcome" in result?result:undefined;
      const describe=()=>{
        if(failed)return "Broadcast retry requested. The existing cassette will be updated when ready.";
        if(!receipt)return result?"Broadcast requested. Check the cassette status.":"Record an update first.";
        if(receipt.outcome==="empty")return "Record an update first.";
        if(receipt.outcome==="created"&&!receipt.id&&receipt.replay)return "That earlier request is already recorded; its cassette is no longer available.";
        if(receipt.outcome==="created"||receipt.outcome==="retried")return "Preparing broadcast"+(receipt.edition&&receipt.edition>1?" " +receipt.edition:"" )+"…"+(receipt.pending?" More voices remain queued for another batch.":"");
        if(receipt.status!=="ready")return "A broadcast is already being prepared. New voices can air when it finishes.";
        return "Today's cassette is ready."+(receipt.pending?" "+receipt.pending+" queued. Tap Broadcast now for another batch.":"");
      };
      // A receipt confirms the request even if the independent state read fails.
      message(describe(),"success");
      try{await refresh();}
      catch{if(epoch===sessionEpoch&&s?.id===station){connection(true);message(describe()+" Reconnecting…","success");}return;}
      if(epoch!==sessionEpoch||s?.id!==station)return;
      if(receipt&&["created","retried"].includes(receipt.outcome)&&s?.episodes.some(e=>e.id===receipt.id&&e.status==="ready")){message("Your cassette is ready to play.","success");}
      if(receipt?.outcome==="reused"&&receipt.status==="ready"&&receipt.id&&ep?.id!==receipt.id){
        // The explicit Today's cassette action selects it; unrelated ready
        // events instead leave deliberate older listening untouched.
        select(station,receipt.id);
      }
    });
}
function cancelPendingPlayback(){
  if(!playRequested)return;
  playRequested=undefined;update();
}
async function startPlayback(){
  if(!ep||document.hidden||hostBackground)return;
  const starting=audio.currentTime===0||audio.ended;
  const playingEpisode=ep.id,interruption=mediaInterruptionEpoch,generation=mediaLoadGeneration;
  try{await audio.play();}catch{
    if(generation===mediaLoadGeneration&&interruption===mediaInterruptionEpoch&&!document.hidden)
      message("Cassette is ready. Tap Play to start.","error");
    return;
  }
  if(generation!==mediaLoadGeneration||ep?.id!==playingEpisode)return;
  if(document.hidden||hostBackground||interruption!==mediaInterruptionEpoch){audio.pause();return;}
  if(starting)api("episodes/"+playingEpisode+"/listen",{}).catch(()=>{});
  root.dataset.mode="broadcast";
}
function transport() {
  const paused = audio.paused;
  root.classList.toggle("playing", !paused);
  hardware3D.playing(ui("case"), !paused);
  hardware3D.playing(ui("door"), !paused, () => audio.currentTime);
  button("play").replaceChildren(
    icon(paused ? Play : Pause, 20),
    paused ? "PLAY" : "PAUSE",
  );
  button("play").ariaLabel = paused ? "Play" : "Pause";
  button("play").setAttribute("aria-pressed",String(!paused));
  update();
}
function skip(delta: number) {
  if (!ep || !loaded) return;
  const index = Math.max(0, ep.parts.indexOf(current()!));
  const target = Math.max(0, Math.min(ep.parts.length - 1, index + delta));
  if(delta>0&&target===index){message("You’re at the last voice in this cassette.");return;}
  audio.currentTime = ep.parts[target]?.start || 0;
  update();
}
// The audio timeupdate event is frequent; only replace spoken/readable copy
// when it actually changes. The live scrubber still follows every tick.
function setPlaybackText(node:HTMLElement,value:string){if(node.textContent!==value)node.textContent=value;}
function update() {
  const p = current(),
    total = duration(),
    t = Math.min(audio.currentTime, total),
    seek = slider("seek"),
    elapsedText=clock(t),durationText=clock(total),
    partIndex=ep&&p?ep.parts.indexOf(p):-1;
  setPlaybackText(ui("speaker"),p?.name || "Ready to record");
  const art = ui("art");
  const avatar = p?.author ? initial(p.name) : "";
  if (art.dataset.avatar !== avatar) {
    art.dataset.avatar = avatar;
    art.replaceChildren(avatar || icon(AudioLines, 20));
    art.setAttribute("aria-hidden", "true");
  }
  const playbackState=!ep?"empty":mediaStatus==="failed"?"failed":mediaStatus==="loading"?"loading":!audio.paused?"playing":t>0?"paused":"ready";
  const player=ui("player");
  if(player.dataset.playbackState!==playbackState)player.dataset.playbackState=playbackState;
  const hostPart=!!p&&p.author===""&&p.name==="FREQ."&&Number.isFinite(p.start)&&Number.isFinite(p.end)&&p.end>p.start;
  const stateWord=playbackState==="playing"?"Now playing":playbackState==="paused"?"Paused":"Ready to play";
  const detail=ep&&p
      ? mediaStatus==="failed" ? "Audio unavailable · tap Play"
      : mediaStatus==="loading" ? playRequested?"Loading · tap Play to cancel":"Loading cassette…"
      : stateWord + (hostPart?" · Host":"") + " · " + (partIndex+1) + " of " + ep.parts.length
      : s?.pending ? s.pending + " queued" : "Share your first update";
  const detailNode=ui("details");
  setPlaybackText(detailNode,detail);
  if(detailNode.getAttribute("aria-live")!=="polite")detailNode.setAttribute("aria-live","polite");
  const play=button("play"),playLabel=playRequested?"Cancel pending playback":audio.paused?"Play":"Pause";
  if(play.ariaLabel!==playLabel)play.ariaLabel=playLabel;
  const unavailable=!ep||!loaded,previous=button("previous"),nextButton=button("next");
  const terminal=unavailable||!!(ep&&p&&partIndex===ep.parts.length-1);
  if(previous.disabled!==unavailable)previous.disabled=unavailable;
  if(nextButton.disabled!==terminal)nextButton.disabled=terminal;
  setPlaybackText(ui("elapsed"),elapsedText);setPlaybackText(ui("duration"),durationText);
  if(seek.max!==String(total))seek.max=String(total);
  if(seek.value!==String(t))seek.value=String(t);
  const valueText=elapsedText+" of "+durationText;
  if(seek.getAttribute("aria-valuetext")!==valueText)seek.setAttribute("aria-valuetext",valueText);
  if(seek.disabled!==unavailable)seek.disabled=unavailable;
  const progress=(100*t)/(total||1)+"%";
  if(seek.style.getPropertyValue("--progress")!==progress)seek.style.setProperty("--progress",progress);
  const reply=button("reply"),replyDisabled=!p?.author||p.author===data?.id;
  if(reply.disabled!==replyDisabled)reply.disabled=replyDisabled;
  // Never display another language as though it were the selected one.
  const cap=p?.captions||{},available=Object.keys(cap).filter(code=>isLanguage(code)&&!!cap[code]);
  captionLanguage=preferredCaption||s?.lang||"en-IN";
  if(!isLanguage(captionLanguage))captionLanguage="en-IN";
  const signature=available.join(",")+"|"+captionLanguage;
  if(signature!==captionOptionSignature){
    captionOptionSignature=signature;
    for(const option of captionSelect.options){const exists=available.includes(option.value);option.disabled=!exists&&option.value!==captionLanguage;option.textContent=languageName(option.value)+(exists?"":" · not available");}
    captionSelect.value=captionLanguage;
    captionAvailability.textContent=available.length?"Available in this segment: "+available.map(languageName).join(", "):"No captions for this segment.";
  }
  let text=cap[captionLanguage];
  if(!text&&available.length){const alt=available[0];text=languageName(captionLanguage)+" captions were not generated. "+languageName(alt)+" caption: "+cap[alt];}
  setPlaybackText(ui("words"),text||"Captions unavailable");
}
// Preview mechanical movement while a hand is turning the knob, even when
// only one station exists; the rotor settles to the real selected frequency.
let radioDragAngle:number|undefined;
function paintRadioAngle(angle:number){
  hardware3D.angle(ui("case"),angle);
  ui("dial").firstElementChild?.setAttribute("style","transform:rotate("+angle+"deg)");
}
function digits(f: string) {
  const n = ui("digits");
  n.replaceChildren();
  n.ariaLabel = f || "No station tuned";
  if (!f) {
    button("dial").ariaLabel = "Choose station";
    n.textContent = "—";
    ui("scale").style.removeProperty("--freq");
    paintRadioAngle(radioDragAngle??0);
    return;
  }
  for (const c of f) {
    if (c === ".") {
      n.append(el("b"));
      continue;
    }
    const d = el("span");
    for (const a of [
      "abcdef",
      "bc",
      "abdeg",
      "abcdg",
      "bcfg",
      "acdfg",
      "acdefg",
      "abc",
      "abcdefg",
      "abcdfg",
    ][+c])
      d.append(el("i", "", a));
    n.append(d);
  }
  button("dial").ariaLabel = "Tune station · " + f + " FM";
  ui("scale").style.setProperty("--freq", (+f - 88) * 5 + "%");
  paintRadioAngle(radioDragAngle??dialRotation(+f));
}
function slotText(slot:BroadcastSlot|undefined,zone:string){
  return validSlot(slot)?date(slot.day)+" · "+slot.local_time+" ("+zone+")":"the next scheduled slot";
}
function editionLabel(e:{day:string;edition?:number}){return date(e.day)+(e.edition?" · Show "+e.edition:"");}
function renderSchedule(){
  const alarm=ui("alarm"),slot=s?.next_broadcast;
  const description=reviewerPreview?"Sample cassette · no scheduled broadcast":!s?"No station selected":busy()?"Preparing broadcast…":latestStatus()==="failed"?"Broadcast needs a retry":
    validSlot(slot)?"Next slot · "+(s.pending?new Date(slot.day+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"})+" · ":"")+slot.local_time+" · "+s.zone:"Daily broadcast at "+s.alarm+" · "+s.zone;
  const remaining=s&&!busy()&&latestStatus()!=="failed"&&validSlot(slot)?timeRemaining(slot.at,serverTime()):"";
  const signature=description+"|"+remaining;
  if(alarm.dataset.scheduleText===signature)return;
  alarm.dataset.scheduleText=signature;
  alarm.replaceChildren(icon(Clock3,15),el("span",description,"schedule-clock-label"));
  if(remaining)alarm.append(el("small",remaining,"schedule-countdown"));
}
window.setInterval(()=>{if(!document.hidden&&root.dataset.session==="ready")renderSchedule();},15000);
// Background state refreshes often change unrelated cassette or clock data.
// Keep the same member buttons for the same roster, preserving focus and scroll.
let renderedRosterSignature:string|undefined,renderedRosterStation:string|undefined,renderedRosterAccount:string|undefined;
function renderMemberStrip(){
  const members=ui("members"),strip=ui("schedule-members");
  // Concept portraits are illustrative and only for the fictional local demo.
  const fictional=!!s&&!auth&&s.name==="Family Chaos FM"&&
    s.members.some(x=>x.name==="Mum")&&s.members.some(x=>x.name==="Dad");
  const cast=s?(fictional?[...s.members].sort((a,b)=>{
    const rank=(x:Person)=>x.name==="Mum"?0:x.name==="Dad"?1:x.id===data.id?2:3;
    return rank(a)-rank(b);
  }):s.members):[];
  const signature=JSON.stringify([data.id,s?.id,fictional,cast.map(person=>[person.id,person.name,person.has_pending===true])]);
  if(signature===renderedRosterSignature)return;
  const sameRoster=renderedRosterStation===s?.id&&renderedRosterAccount===data.id;
  const offset=sameRoster?strip.scrollLeft:0;
  const active=document.activeElement;
  const focusedId=sameRoster&&active instanceof HTMLElement&&strip.contains(active)?
    active.closest<HTMLElement>("[data-member-id]")?.dataset.memberId:undefined;
  renderedRosterSignature=signature;renderedRosterStation=s?.id;renderedRosterAccount=data.id;
  members.replaceChildren(memberGlyph());strip.replaceChildren();
  if(s){
    const count=s.members.length+" member"+(s.members.length===1?"":"s");
    members.append(el("span",count,"sr-only"));strip.setAttribute("aria-label",count+" in this station");
    strip.dataset.many=String(cast.length>3);
    for(const person of cast){
      const face=action("",()=>{memberVoiceId=person.id;panel("Member contributions");},undefined,"member-face");
      face.dataset.memberId=person.id;
      const image=el("i",initial(person.name),"member-avatar");
      const art=fictional?person.name==="Mum"?1:person.name==="Dad"?2:person.id===data.id?3:0:0;
      if(art){image.replaceChildren(demoPortrait(art));image.classList.add("portrait-"+art);image.title="Illustrative demo character";}
      image.setAttribute("aria-hidden","true");
      const label=person.id===data.id?"You":person.name;
      face.append(image,el("span",label,"member-label"));
      const queued=person.has_pending===true;
      if(queued){face.append(el("small","Queued","member-queued"));face.dataset.pending="true";}
      face.title=label+(queued?" · Shared voice drop queued":"")+(art?" · illustrative demo avatar":"");
      face.setAttribute("aria-label","Open "+label+" contributions"+(queued?", voice drop queued":""));strip.append(face);
    }
  }else{strip.removeAttribute("aria-label");delete strip.dataset.many;}
  if(focusedId){
    const replacement=Array.from(strip.querySelectorAll<HTMLButtonElement>(".member-face")).find(face=>face.dataset.memberId===focusedId);
    (replacement||members).focus({preventScroll:true});
  }
  strip.scrollLeft=offset;
}
function render(jump?: number) {
  const priorStation=s?.id,priorEpisode=ep;
  s = data.stations.find((x) => x.id === sid) || data.stations[0];
  owner = s?.owner === data.id;
  const ready=episodes(),latest=ready[0];
  if(jump===undefined&&priorEpisode&&s?.id===priorStation&&!eid&&latest?.id!==priorEpisode.id&&ready.some(e=>e.id===priorEpisode.id)&&(!audio.paused||!!playRequested))eid=priorEpisode.id;
  ep = ready.find((e) => e.id === eid) || latest;
  button("settings").ariaLabel=owner?"Station settings":"Station details";
  button("settings").title=owner?"Station settings":"Station details";
  ui("station").textContent = reviewerPreview ? "SAMPLE STATION" : s ? "PRIVATE STATION" : "CHOOSE STATION";
  ui("station").ariaLabel = s ? "Choose station · " + s.name : "Choose or create a station";
  ui("station").title = s ? s.name + " · choose station" : "Choose a station";
  renderMemberStrip();
  ui("invite").hidden = !owner;
  renderSchedule();
  button("broadcast").hidden = !owner;
  button("broadcast").disabled = busy();
  button("broadcast").textContent =
    s?.pending?"Broadcast now":s?.episodes[0]?.status === "failed" ? "Retry broadcast" : s?.today_broadcast?.status==="ready"?"Today's cassette":"Broadcast now";
  digits(s?.freq || "");
  ui("lcd-station").textContent = s?.name || "Choose a station";
  ui("schedule-title").replaceChildren(el("span",reviewerPreview?"Sample broadcast":busy() ? "Broadcast in progress" : "Tonight’s broadcast","schedule-title-text"));
  root.dataset.broadcastBusy = String(busy());
  const meta=ui("schedule-meta");
  meta.setAttribute("aria-live","polite");
  const status=reviewerPreview?"Two fictional voices · sample playback":s?latestStatus()==="queued"?"Waiting for the broadcast worker":
    latestStatus()==="working"?"Preparing voice drops and available narration":
    latestStatus()==="failed"?"Couldn’t finish this cassette. Retry when ready.":
    s.pending?s.pending+" recording"+(s.pending===1?"":"s")+" queued":
    "No new recordings queued":"Create a station to begin";
  const available=(s?.early_listens||[]).filter(v=>v.expires>serverTime()).length;
  const queueSignature=JSON.stringify([status,s?.id,s?.pending,available,s?.next_broadcast?.at]);
  if(meta.dataset.queueSignature!==queueSignature){
    meta.dataset.queueSignature=queueSignature;meta.replaceChildren(el("span",status));
    if(s?.pending){
      const queueLink=el("button","Queued voices","queue-link");queueLink.type="button";queueLink.dataset.ui="queued-voices";queueLink.dataset.panel="Queued voice drops";
      queueLink.setAttribute("aria-label","View queued voice drops"+ (available?", "+available+" available early":""));queueLink.append(icon(ChevronRight,14));
      meta.append(queueLink);
    }
  }
  ui("tape-name").textContent = ep ? s!.name : "Blank tape";
  ui("tapefoot").textContent = ep ? clock(duration()) : "—";
  ui("cassette-date").textContent = ep ? editionLabel(ep) : "No cassette loaded";
  const cassetteLength=ui("cassette-length");
  cassetteLength.textContent=ep?clock(duration())+" • "+ep.parts.length+(ep.parts.length===1?" segment":" segments"):"—";
  if(ep){
    const status=hostAvailability(ep.parts,aiConfigured);
    const badge=el("small",status.label,"host-status");
    badge.dataset.hostIncluded=String(status.included);badge.title=status.detail;badge.setAttribute("aria-label",status.detail);
    cassetteLength.append(badge);
  }
  let newer=ui("cassette-meta").parentElement!.querySelector<HTMLElement>(".new-cassette-notice");
  if(!newer){newer=el("div","","new-cassette-notice");newer.setAttribute("aria-live","polite");ui("cassette-meta").after(newer);}
  newer.hidden=!ep||!latest||ep.id===latest.id;
  if(!newer.hidden&&latest&&s){
    if(newer.dataset.episode!==latest.id){
      newer.dataset.episode=latest.id;const go=action("Open",()=>{if(s&&episodes()[0])select(s.id,episodes()[0].id);},ChevronRight,"new-cassette-open");go.setAttribute("aria-label","Open newest cassette");
      newer.replaceChildren(el("span","New cassette ready · "+editionLabel(latest)),go);
    }
  }else{delete newer.dataset.episode;newer.replaceChildren();}
  button("record").disabled = !s;
  button("quick-record").disabled = !s;
  button("eject").disabled = !s;
  button("archive-link").disabled = !s;
  button("door").disabled = !s;
  button("door").ariaLabel=ep?"Browse cassettes · "+s!.name+" · "+editionLabel(ep):"Browse cassettes";
  ui("members").ariaLabel = s ? s.members.length + " station members" : "Station members";
  const next = ep ? ep.id + ep.revision : "";
  if (next !== key) {
    const generation=++mediaLoadGeneration,epoch=sessionEpoch;
    key=next;loaded=false;mediaStatus=ep?"loading":"idle";pendingSeek=jump;playRequested=undefined;
    audio.onloadedmetadata=audio.onerror=null;
    audio.pause();URL.revokeObjectURL(audio.src);audio.removeAttribute("src");audio.load();
    if(ep){
      const id=ep.id;
      const currentLoad=()=>epoch===sessionEpoch&&generation===mediaLoadGeneration&&key===next;
      const fail=()=>{
        if(!currentLoad())return;
        loaded=false;mediaStatus="failed";playRequested=undefined;
        audio.onloadedmetadata=audio.onerror=null;audio.pause();
        URL.revokeObjectURL(audio.src);audio.removeAttribute("src");audio.load();
        update();message("Cassette unavailable. Tap Play to retry.","error");
      };
      void(async()=>{
        try{
          const blob=await api("audio/"+id);
          if(!currentLoad())return;
          const url=URL.createObjectURL(blob);
          audio.onloadedmetadata=()=>{
            if(!currentLoad()||audio.src!==url)return;
            loaded=true;mediaStatus="ready";
            if(pendingSeek!==undefined&&Number.isFinite(audio.duration))
              audio.currentTime=clamp(pendingSeek,0,audio.duration);
            pendingSeek=undefined;
            const wanted=playRequested;playRequested=undefined;update();
            if(wanted&&wanted.generation===generation&&wanted.interruption===mediaInterruptionEpoch&&wanted.episode===ep?.id&&!document.hidden&&!hostBackground)
              void startPlayback();
          };
          audio.onerror=()=>{if(currentLoad()&&audio.src===url)fail();};
          audio.src=url;audio.load();
        }catch{fail();}
      })();
    }
  } else if(jump!==undefined){
    if(loaded) audio.currentTime=jump;
    else pendingSeek=jump;
  }
  update();
}
async function refresh(invalidated=false,foregroundOnly=false) {
  const n = ++revision, epoch=sessionEpoch;
  const result = await api("state") as State;
  if (n === revision && epoch===sessionEpoch && (!foregroundOnly||canUpdate())) {
    if(auth&&result.id!==accountIdentity)throw new ApiError("Your sign-in changed. Please sign in again.",401);
    const previous = s?.id;
    const seen=new Set([...(data.private_voices||[]).map(v=>v.id),...data.replies.map(v=>v.id)]);
    const newest=[...(result.private_voices||[]).filter(v=>v.recipient===result.id),...result.replies.filter(v=>v.sender!==result.id)].filter(v=>!seen.has(v.id))[0];
    data = result;recordServerClock(result);
    if(setupDone) render();
    if (previous && previous !== s?.id && dialog.open) close(true);
    else if(dialog.open)panelStateRefresh?.(invalidated);
    if(newest&&root.dataset.session==="ready"&&!document.hidden&&root.dataset.recording!=="true")message("New private voice from "+newest.from_name,"info");
  }
}
async function remove(path: string, question: string, title: string) {
  if (!confirm(question)) return;
  await api(path, undefined, "DELETE");
  await refresh();
  panel(title);
}
function panel(title: string, back=false) {
  // All recording, permissions, provider and account mutations are blocked
  // before the normal panel dispatcher can open their controls.
  const sampleBlocked=reviewerPreview&&!["Stations","Members","Member contributions","Cassettes","Inbox","Quick guide","Profile"].includes(title);
  if(sampleBlocked)title="Sample preview";
  if(activeGuide)stopGuide();
  cancelPendingPlayback();
  const previous=dialog.open?dialog.dataset.sheet||"":"";
  const currentVariant=dialog.dataset.variant;
  const wasClosing=closing;
  const live=getComputedStyle(dialog);
  const from={transform:live.transform,opacity:live.opacity};
  cleanup();cleanup=()=>{};panelStateRefresh=undefined;resetPanelMotion();
  const view = title === "Inbox" ? "replies" : title === "Cassettes" || title === "Memory Finder" || title === "Family letters" || title === "Letter editor" || title === "Localized recordings" || title === "Editorial review" ? "archive" :
    title === "Profile" || title === "Edit profile" ? "profile" : title === "Station settings" || title === "Station details" || title === "New station" ? "settings" : "radio";
  const variant = view === "radio" || title === "Letter editor" ? "sheet" : "page";
  if(previous&&previous!==title&&!back)panelTrail.push(previous);
  if(dialog.open&&currentVariant!==variant)dialog.close();
  dialog.dataset.variant=variant;dialog.dataset.sheet=title;
  setView(view);
  const head=el("div","","row sheet-heading");
  const heading=el("h2",title==="Inbox"?"Private replies":title==="Cassettes"?"Cassette archive":title==="Station settings"?"Your station":title==="Letter editor"?"Family letter":title);
  heading.id="panel-title";heading.tabIndex=-1;
  const hgroup=el("div","","sheet-title-group");
  if(panelTrail.length){
    const backBtn=action("",()=>{const prior=panelTrail.pop();if(prior)panel(prior,true);},ChevronLeft,"back-sheet");
    backBtn.ariaLabel="Back";hgroup.append(backBtn);
  }
  hgroup.append(heading);head.append(hgroup);
  if(!lockedSignIn){const exit=action("",()=>close(),X,"close-sheet");exit.ariaLabel="Close";head.append(exit);}
  article.replaceChildren();
  if(variant==="sheet"){
    const grip=el("div","","sheet-grip");grip.setAttribute("aria-hidden","true");
    attachSheetGrip(grip);article.append(grip);
  }
  article.append(head);
  if(!dialog.open){if(variant==="page")dialog.show();else dialog.showModal();}
  if(variant==="page")window.scrollTo({top:0,behavior:"auto"});
  else dialog.scrollTop=0;
  // No automatic text-input focus (which opens a mobile keyboard); announce
  // the new title and let the user choose the field.
  heading.focus({preventScroll:true});
  if(!reducedMotion()){
    if(wasClosing&&currentVariant===variant)
      animatePanel(from,{opacity:1,transform:"translateY(0) scale(1)"},255);
    else if(!previous||currentVariant!==variant)
      animatePanel({opacity:0,transform:variant==="sheet"?"translateY(18px) scale(.992)":"translateY(5px)"},{opacity:1,transform:"translateY(0) scale(1)"},285);
    else if(previous!==title)
      article.animate([{opacity:.72,transform:"translateY(5px)"},{opacity:1,transform:"translateY(0)"}],{duration:205,easing:"cubic-bezier(.2,.78,.26,1)",fill:"none"});
  }
  const append = (...nodes: Node[]) => article.append(...nodes);
  const say = (t: string) => append(el("p", t));
  const item = (name: string, fn: Run, node?: IconNode) =>
    append(action(name, fn, node, "item"));
  const primary = (name: string, fn: Run, node?: IconNode) =>
    append(action(name, fn, node, "primary"));
  const row = (t: string, label: string, fn: Run) => {
    const r = el("div", "", "row item");
    r.append(el("span", t), action(label, fn));
    append(r);
  };
  const group=(label:string,...nodes:HTMLElement[])=>{
    const group=el("section","","settings-section");
    group.append(el("h3",label,"settings-section-label"));
    const body=el("div","","settings-group");body.append(...nodes);group.append(body);
    return group;
  };
  if(reviewerPreview){
    append(el("p","SAMPLE STATION · fictional recordings. No account, uploads, or live Sarvam calls.","reviewer-panel-note"));
    if(sampleBlocked){
      say("To record a voice drop, send a private reply, invite family, or try AI features, open your own private station. Nothing is uploaded from this sample.");
      const go=el("a","Open full FREQ.","primary reviewer-link");go.href="/";append(go);
      item("Back to sample radio",()=>close(),Radio);return;
    }
  }
  if (title === "Stations") {
    say("Choose the private family frequency you want to listen to.");
    const stations=data.stations.map(st=>{
      const chosen=st===s, btn=action("",()=>select(st.id),undefined,"settings-row station-choice");
      btn.ariaLabel=st.freq+" FM · "+st.name;if(chosen)btn.setAttribute("aria-current","true");
      const frequency=el("span","","station-number");frequency.append(el("strong",st.freq),el("small","FM"));
      const copy=el("span","","station-choice-copy");copy.append(el("strong",st.name),el("small",chosen?"Currently tuned":"Private station"));
      const end=el("span","","station-choice-end");end.append(icon(chosen?Check:ChevronRight,20));btn.append(frequency,copy,end);return btn;
    });
    if(stations.length)append(group("Your stations",...stations));
    primary("New station",()=>panel("New station"),Plus);
    item("Join a station",()=>panel("Join a station"),UserPlus);
  }
  if (title === "Join a station") {
    say("Paste a link or code from your family. Joining gives you access to that station; it does not share any recordings.");
    const invite=input();invite.placeholder="Invitation link or code";invite.autocomplete="off";invite.spellcheck=false;invite.enterKeyHint="go";
    const error=el("p","","inline-form-feedback");error.setAttribute("role","alert");error.hidden=true;
    const errorId="invite-help-"+crypto.randomUUID();error.id=errorId;invite.setAttribute("aria-describedby",errorId);
    const setError=(text:string)=>{error.textContent=text;error.hidden=!text;invite.setAttribute("aria-invalid",String(!!text));};
    invite.addEventListener("input",()=>setError(""));
    append(field("Invitation",invite),error);
    const join=action("Join station",async()=>{
      if(!invite.reportValidity())return;
      const token=inviteCode(invite.value);
      if(!token){setError("Use a valid FREQ. invitation link or code.");invite.focus();return;}
      setError("");join.disabled=true;join.replaceChildren(icon(UserPlus,16),"Joining…");
      try{const id=await api("invites/redeem",form("token",token));await refresh();select(id);message("Station joined","success");}
      catch(error){
        setError(error instanceof ApiError&&error.status===403?error.message+". Ask the station owner for a new link.":error instanceof Error?error.message:"Could not join. Try again.");
        invite.focus();
      }finally{join.disabled=false;join.replaceChildren(icon(UserPlus,16),"Join station");}
    },UserPlus,"primary");
    invite.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();join.click();}});
    append(join);
  }
  if(title==="Profile"){
    const badge=el("section","","listener-card"),identity=el("div","","listener-identity");
    const role=reviewerPreview?"Sample listener":auth?"Private account":"Local demo account";
    identity.append(el("small","FREQ. / LISTENER ID"),el("strong",data.name),el("span",role));
    const avatar=el("span",initial(data.name),"listener-avatar");avatar.setAttribute("aria-hidden","true");
    badge.append(avatar,identity);append(badge);
    const linkRow=(label:string,detail:string,fn:Run,node:IconNode)=>{
      const b=action("",fn,undefined,"profile-link");b.setAttribute("aria-label",label);
      const copy=el("span","","profile-link-copy");copy.append(el("strong",label),el("small",detail));
      b.append(icon(node,20),copy,icon(ChevronRight,16));return b;
    };
    if(!reviewerPreview)append(group("Account",linkRow("Edit display name","The name your family sees",()=>panel("Edit profile"),PenLine)));
    if(s){
      const rows=[linkRow("Switch station",s.name+" · "+s.freq+" FM",()=>panel("Stations"),Radio),
                  linkRow("Station members",s.members.length+" "+(s.members.length===1?"member":"members")+" · "+(owner?"You’re the owner":"You’re a member"),()=>panel("Members"),Users)];
      if(!reviewerPreview)rows.push(linkRow("My recordings","Manage voice drops shared with this station",()=>panel("My recordings"),Mic));
      append(group("Current station",...rows));
    }
    if(reviewerPreview){
      say("You’re exploring a fictional listener. Open your own station to set a name or record a voice drop.");
      const go=el("a","Open full FREQ.","primary reviewer-link");go.href="/";append(go);
    }else{
      append(group("Help and account",linkRow("Quick guide","How to record, listen and reply",()=>showAccountTour(),BookOpen),
        linkRow("Sign out","Leave this account on this device",()=>panel("Sign out"),UserRound)));
    }
  }
  if(title==="Edit profile"){
    const name=input(data.name);name.maxLength=32;name.setAttribute("autocomplete","nickname");
    const error=el("p","","inline-form-feedback");error.setAttribute("role","alert");error.hidden=true;
    const feedback=(text:string)=>{error.textContent=text;error.hidden=!text;};
    const save=action("Save profile",async()=>{
      const value=name.value.trim(),epoch=sessionEpoch;
      if(!value){feedback("Enter a display name.");name.focus();return;}
      if(value===data.name)return;
      name.disabled=true;save.disabled=true;feedback("");
      try{
        await api("profile",form("name",value));
        if(epoch!==sessionEpoch)return;
        // The confirmed write is authoritative; a later refresh failure must
        // not turn a saved edit into a second submission or lose its feedback.
        data.name=value;
        for(const st of data.stations){const me=st.members.find(m=>m.id===data.id);if(me)me.name=value;}
        render();
        if(name.isConnected&&dialog.dataset.sheet==="Edit profile"){
          if(panelTrail.at(-1)==="Profile")panelTrail.pop();panel("Profile",true);message("Profile saved","success");
        }
      }catch{if(epoch===sessionEpoch&&name.isConnected){feedback("Your name wasn’t saved. Check your connection and try again.");}}
      finally{if(name.isConnected){name.disabled=false;save.disabled=name.value.trim()===data.name;}}
    },Check,"primary");
    save.disabled=true;
    name.addEventListener("input",()=>{feedback("");save.disabled=name.value.trim()===data.name;});
    name.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();save.click();}});
    append(group("Account",field("Display name",name)),el("p","Your family sees this name on your station. Up to 32 characters.","privacy-note"),error,save);
  }
  if(title==="Station details"&&s){
    append(group("Current station",el("p",s.name+" · "+s.freq+" FM","station-detail"),
      el("p","Daily broadcast: "+s.alarm+" · "+s.zone,"station-detail")));
    say("Only the station owner can change its schedule and invite settings.");
    item("Station members",()=>panel("Members"),Users);
    item("My recordings",()=>panel("My recordings"),Mic);
  }
  if (title === "Quick guide") {
    showAccountTour();return;
  }
  if (title === "Sign out") {
    say(auth ? "Sign out of this device? Your family's station and recordings remain in the account." :
      "This is a local demo. Signing out removes this browser's demo access key, so the existing demo account cannot be restored here.");
    const signout = action("Sign out", async () => {
      signout.disabled=true;signout.textContent="Signing out…";
      try { await signOutAccount(); }
      catch(e){signout.disabled=false;signout.textContent="Sign out";throw e;}
    },undefined,"destructive-action");
    append(signout);
    item("Cancel", () => {if(panelTrail.at(-1)==="Profile")panelTrail.pop();panel("Profile",true);});
  }
  if (title === "New station" || title === "Station settings") {
    const edit = title === "Station settings" ? s : undefined;
    const name = input(edit?.name || ""),
      freq = input(edit?.freq || "98.3", "number"),
      timeZone = timeZoneControl(edit?.zone),
      zone = timeZone.zone,
      alarm = input(edit?.alarm || "20:00", "time"),
      lang = language(edit?.lang);
    name.maxLength = 36;name.placeholder="e.g. Our Family FM";
    freq.min = "88";
    freq.max = "108";
    freq.step = ".1";
    const frequency = el("div", "", "frequency-panel");
    const hardware = el("div", "", "frequency-hardware");
    const screen = el("div", "", "frequency-screen");
    const reads = el("div", "", "frequency-readout");
    const dialFace = el("i");
    const knob = action("", () => range.focus(), undefined, "settings-knob");
    knob.setAttribute("aria-label", "Tune station frequency with arrows or drag");
    knob.append(dialFace);
    const range = el("input", "", "frequency-slider");
    range.type = "range"; range.min = "88"; range.max = "108"; range.step = "0.1";
    range.value = freq.value;
    range.setAttribute("aria-label", "FM frequency dial");
    const updateDial = () => {
      hardware3D.angle(hardware, dialRotation(Number(range.value)));
      dialFace.style.transform = "rotate(" + dialRotation(Number(range.value)) + "deg)";
    };
    const tune = (value: number) => {
      const n = clampFrequency(value);
      freq.value = n.toFixed(1); range.value = freq.value; updateDial();
    };
    const prev = action("", () => tune(Number(range.value) - .1), ChevronLeft, "freq-arrow");
    prev.ariaLabel = "Lower frequency";
    const next = action("", () => tune(Number(range.value) + .1), ChevronRight, "freq-arrow");
    next.ariaLabel = "Raise frequency";
    const freqField = el("label", "", "frequency-field");
    freqField.append(el("span", "FM frequency", "sr-only"), freq);
    reads.append(prev, freqField, next);
    const stationName = el("span", name.value || "Station name", "frequency-name");
    name.oninput = () => { stationName.textContent = name.value || "Station name"; };
    range.oninput = () => tune(Number(range.value));
    freq.oninput = () => { if (freq.validity.valid) { range.value = freq.value; updateDial(); } };
    rotary(knob, delta => tune(Number(range.value)+delta*.1),()=>range.focus(),3);
    screen.append(reads, stationName);
    hardware.append(screen, knob);
    hardware3D.attach(hardware, "settings");
    updateDial();
    const labels = el("div", "", "row scale-caption");
    labels.append(el("span", "88 MHz"), el("span", "108 MHz"));
    frequency.append(hardware, range, labels);
    const zoneField=field("Time zone",zone);zoneField.classList.add("station-zone-field");
    append(frequency,group("Station details",field("Station name",name)),
      group("Schedule & language",field("Daily broadcast",alarm),zoneField,field("Broadcast language",lang)),
      timeZone.note,
      el("p","Host narration and translated captions use this language. Original and English captions are also available when consented and processed.","language-help"));
    if(edit)append(group("Family & recordings",
      action("Members",()=>panel("Members"),Users,"settings-row"),
      action("Private invite link",()=>panel("Invite family"),UserPlus,"settings-row"),
      action("My recordings ("+edit.drops.length+")",()=>panel("My recordings"),Mic,"settings-row"),
      action("My profile",()=>panel("Profile"),Users,"settings-row"),
      action("Quick guide",()=>showAccountTour(),Radio,"settings-row")));
    const creationRequest=crypto.randomUUID();
    const save=action(edit?"Save settings":"Create station",async()=>{
      if(![name,freq,zone,alarm].every(n=>n.reportValidity()))return;
      if(!name.value.trim()){name.setCustomValidity("Enter a station name.");name.reportValidity();name.setCustomValidity("");return;}
      save.disabled=true;
      try{
        const id=await api(edit?base()+"/settings":"stations",{name:name.value.trim(),freq:+freq.value,zone:zone.value,alarm:alarm.value,lang:lang.value,...(!edit?{request_id:creationRequest}:{})});
        await refresh();select(id);message(edit?"Station settings saved":"Station created","success");
      }catch(error){
        if(error instanceof ApiError&&error.status===422&&/time zone/i.test(error.message)){
          timeZone.note.textContent=error.message;zone.focus();return;
        }
        throw error;
      }finally{save.disabled=false;}
    },Check,"primary");
    save.className="settings-save";save.replaceChildren(edit?"Save":"Create");save.ariaLabel=edit?"Save settings":"Create station";
    head.insertBefore(save,head.lastElementChild);
  }
  if (title === "Inbox") {
    audio.pause();
    const list=el("div","","reply-live-list");
    type Entry={id:string;station:string;sender:string;from_name:string;to_name:string;created?:number;day?:string;edition?:number;pos?:number;source?:string;episode?:string;duration?:number;direct:boolean};
    const cards=new Map<string,{card:HTMLElement;player:HTMLAudioElement;url?:string;signature:string;direct:boolean;generation:number;load?:HTMLButtonElement}>();
    let active=true;
    const clearMedia=(record:typeof cards extends Map<string,infer V>?V:never)=>{++record.generation;record.player.pause();record.player.removeAttribute("src");record.player.load();if(record.url)URL.revokeObjectURL(record.url);record.url=undefined;if(record.direct){record.player.hidden=true;if(record.load)record.load.hidden=false;}};
    const dispose=(id:string)=>{const existing=cards.get(id);if(!existing)return;cards.delete(id);clearMedia(existing);existing.card.remove();};
    stopDirectPreviews=()=>{for(const c of cards.values())if(c.direct)clearMedia(c);};
    cleanup=()=>{active=false;for(const id of Array.from(cards.keys()))dispose(id);stopDirectPreviews=undefined;};
    say("Private voice notes and replies are available only to their sender and recipient.");
    if(s&&s.members.some(m=>m.id!==data.id))append(action("New private voice note",()=>{privateRecipientId=undefined;panel("Private voice note");},Mic,"primary"));
    append(list);
    const empty=el("div","","editorial-empty"),emblem=el("span","","empty-emblem");emblem.append(icon(Reply,31));
    empty.append(emblem,el("strong","No private replies yet."),el("p","Send a private voice note or reply to a family recording."),action("Back to radio",()=>close(),Radio,"secondary"));
    const renderReplies=()=>{
      if(!active||!list.isConnected)return;
      const entries:Entry[]=[...data.replies.map(v=>({...v,direct:false})),...(data.private_voices||[]).map(v=>({...v,direct:true}))].sort((a:Entry,b:Entry)=>(b.created||Date.parse(b.day||"")/1000||0)-(a.created||Date.parse(a.day||"")/1000||0)||b.id.localeCompare(a.id));
      const incoming=new Set(entries.map(r=>r.id));for(const id of Array.from(cards.keys()))if(!incoming.has(id))dispose(id);
      if(!entries.length){if(!empty.isConnected)list.append(empty);return;}empty.remove();
      for(const [index,r] of entries.entries()){
        const signature=JSON.stringify(r);let existing=cards.get(r.id);if(existing&&existing.signature!==signature){dispose(r.id);existing=undefined;}
        if(!existing){
          const player=el("audio");player.controls=true;player.preload="metadata";player.hidden=r.direct;
          const card=el("div","","reply-card"),head=el("div","","reply-head"),person=r.sender===data.id?r.to_name:r.from_name,copy=el("div","","reply-copy");
          const when=r.direct&&r.created?new Date(r.created*1000).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:data.stations.find(x=>x.id===r.station)?.zone||"UTC"}):r.day?editionLabel({day:r.day,edition:r.edition}):"";
          copy.append(el("strong",(r.sender===data.id?"To ":"From ")+person),el("small",when+" · "+(r.direct?"Private voice note · "+clock(r.duration||0):"Private voice reply")));head.append(el("i",initial(person),"avatar"),copy);card.append(head);
          const stored={card,player,signature,url:undefined as string|undefined,direct:r.direct,generation:0,load:undefined as HTMLButtonElement|undefined};cards.set(r.id,stored);existing=stored;
          const load=async(explicit=false)=>{const generation=++stored.generation;try{const blob=await api("audio/"+r.id);if(active&&cards.get(r.id)===stored&&stored.generation===generation&&(!explicit||(!document.hidden&&!hostBackground))){stored.url=URL.createObjectURL(blob);player.src=stored.url;player.hidden=false;if(stored.load)stored.load.hidden=true;if(explicit)try{await player.play();}catch{message("Tap Play to listen.");}}}catch(error){if(active&&cards.get(r.id)===stored)message(error instanceof Error?error.message:"Private audio unavailable","error");}};
          player.onplay=()=>{audio.pause();for(const c of cards.values())if(c!==stored)c.player.pause();};
          if(r.direct){const listen=action("Listen privately",()=>load(true),Play,"secondary");listen.setAttribute("aria-label","Listen privately to "+person);stored.load=listen;card.append(listen,player);}
          else {card.append(player,action("Original moment · "+clock(r.pos||0),()=>{const part=data.stations.find(x=>x.id===r.station)?.episodes.find(x=>x.id===r.episode)?.parts.find(x=>x.id===r.source);if(part)select(r.station,r.episode,part.start+(r.pos||0));else message("Source unavailable");},Reply,"reply-link"));void load();}
          if(r.sender===data.id)card.append(action(r.direct?"Delete sent voice":"Delete sent reply",()=>remove((r.direct?"private-voices/":"replies/")+r.id,"Delete this private message for both listeners? Downloaded copies cannot be recalled.","Inbox"),Trash2,"reply-link"));
        }
        if(list.children[index]!==existing.card)list.insertBefore(existing.card,list.children[index]||null);
      }
    };
    renderReplies();panelStateRefresh=renderReplies;
  }
  if (!s) return;
  if(title==="Member contributions"){
    const person=s.members.find(m=>m.id===memberVoiceId);if(!person){say("This member is no longer in the station.");return;}
    const stationId=s.id,who=person.id;const name=who===data.id?"Your voice drops":person.name+"’s voice drops";
    heading.textContent=name;say("Listen to the recorded moments this member has shared in your station’s cassettes.");
    const list=el("div","","member-contributions");let n=0;
    for(const e of episodes())for(const part of e.parts.filter(p=>p.author===who)){
      const card=action("",()=>select(stationId,e.id,part.start),undefined,"contribution-row");
      const text=el("span","","contribution-copy");text.append(el("strong",editionLabel(e)),el("small",clock(part.start)+" in cassette · "+clock(part.end-part.start)+" voice drop"));
      card.append(icon(CassetteTape,22),text,icon(ChevronRight,18));card.setAttribute("aria-label","Open "+person.name+" voice · "+editionLabel(e)+" · "+clock(part.start));list.append(card);n++;
    }
    if(!n)say("No shared cassette contributions yet.");else append(list);
    const grants=(s.early_listens||[]).filter(v=>v.author===who&&v.expires>serverTime());
    if(person.has_pending){say(grants.length?grants.length+" queued voice drop"+(grants.length===1?" is":"s are")+" available for early listening.":who===data.id?"Your newly shared voices are queued.":"This member has a queued recording; early listening depends on their choice.");
      if(grants.length||who===data.id)item("View queued voices",()=>panel("Queued voice drops"),AudioLines);}
    if(who!==data.id)primary("Send private voice note",()=>{privateRecipientId=who;panel("Private voice note");},Mic);
    const signature=()=>JSON.stringify([s?.id,s?.members.find(m=>m.id===who),s?.episodes.map(e=>[e.id,e.revision,e.status]),s?.early_listens?.filter(v=>v.author===who)]);const before=signature();
    panelStateRefresh=()=>{if(signature()!==before&&dialog.dataset.sheet===title&&!closing)panel(title,true);};return;
  }
  if(title==="Private voice note"){
    say("Choose one family member. Only you and that recipient can hear this note; it is never part of a broadcast or sent to AI.");
    const picks=el("div","","recipient-pills"),people=s.members.filter(m=>m.id!==data.id);
    if(!people.some(m=>m.id===privateRecipientId))privateRecipientId=undefined;
    const go=action("Continue to record",()=>{if(s?.members.some(m=>m.id===privateRecipientId&&m.id!==data.id))panel("Record private voice");},Mic,"primary");
    const choose=(id:string)=>{privateRecipientId=id;for(const b of picks.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.recipient===id));go.disabled=false;};
    for(const person of people){const pill=action("",()=>choose(person.id),undefined,"recipient-pill");pill.dataset.recipient=person.id;pill.setAttribute("aria-pressed",String(person.id===privateRecipientId));pill.setAttribute("aria-label","Recipient "+person.name);pill.append(el("i",initial(person.name),"avatar"),el("span",person.name));picks.append(pill);}
    go.disabled=!privateRecipientId;if(!people.length)say("Invite another family member before sending a private voice note.");append(picks,go);return;
  }
  if(title==="Record private voice"){
    const person=s.members.find(m=>m.id===privateRecipientId&&m.id!==data.id);if(!person){say("Choose a current station member first.");item("Choose recipient",()=>panel("Private voice note"),Users);return;}
    audio.pause();recorder(undefined,0,person);return;
  }
  if (title === "Members") {
    const memberSignature=()=>JSON.stringify([s?.id,s?.members.map(m=>[m.id,m.name,m.has_pending]),owner]);
    const before=memberSignature();panelStateRefresh=()=>{if(dialog.dataset.sheet===title&&memberSignature()!==before&&!closing){const y=dialog.scrollTop;panel(title,true);dialog.scrollTop=y;}};
    for (const p of s.members) {
      const entry=el("div","","row item member-directory-row"),open=action(p.name+(p.id===s.owner?" · Host":"")+(p.has_pending?" · Queued":""),()=>{memberVoiceId=p.id;panel("Member contributions");},undefined,"member-directory-link");entry.append(open);
      if(owner&&p.id!==data.id)entry.append(action("Remove",()=>remove(base()+"/members/"+p.id,"Remove this member, their recordings and private voice notes involving them?",title)));
      append(entry);
    }
    if (owner) primary("Invite family", () => panel("Invite family"), UserPlus);
    else if(!reviewerPreview)item("Leave station",async()=>{
      if(!s||owner||!confirm("Leave this station? Your recordings and private voice notes involving you in this station will be removed, affected shows rebuilt, and older invite links revoked."))return;
      const id=s.id;await api("stations/"+id+"/membership",undefined,"DELETE");await refresh();close(true);
      if(s)revealRadio();else showStationStart();
      message("You left the station");
    },Users);
    item("My profile", () => panel("Profile"), Users);
  }
  if (title === "Invite family") {
    const inviteCard=el("div","","invite-editorial-card");
    const stamp=el("div","","invite-stamp");stamp.append(icon(UserPlus,23),el("span","PRIVATE INVITE"));
    const numbers=el("div","","invite-numbers"),time=el("div"),members=el("div");
    time.append(el("strong","24h"),el("small","Link validity"));members.append(el("strong","05"),el("small","Maximum joins"));
    numbers.append(time,members);inviteCard.append(stamp,el("strong","Bring your people.","invite-editorial-heading"),numbers);append(inviteCard);
    say("Each link works for 24 hours and up to five new members. Share it only with the people you intend to invite.");
    const linkResult=el("div","","invite-link-result"),activeLinks=el("div","","invite-active-list");
    const stationId=s.id,invitesPath="stations/"+stationId+"/invites";
    const currentPanel=()=>dialog.open&&dialog.dataset.sheet===title&&s?.id===stationId&&linkResult.isConnected;
    let inviteListSignature="";
    const renderLinks=()=>{
      if(!currentPanel())return;
      const links=(s?.links||[]).filter(l=>l.expires===undefined||l.expires>serverTime());
      const signature=JSON.stringify(links.map(l=>[l.token,l.remaining,inviteRemaining(l.expires,serverTime())]));
      if(signature===inviteListSignature)return;
      inviteListSignature=signature;
      activeLinks.replaceChildren(el("h3","Active links","settings-section-label"));
      if(!links.length){activeLinks.append(el("p","No active links. Create one when you’re ready to invite someone."));return;}
      for(const [i,l] of links.entries()){
        const entry=el("div","","invite-active-row"),copy=el("div","","invite-active-copy");
        copy.append(el("strong","Link "+(i+1)+" · "+l.remaining+" "+(l.remaining===1?"use":"uses")+" left"),el("small",inviteRemaining(l.expires,serverTime())));
        entry.append(copy,action("Revoke",()=>remove(invitesPath+"/"+l.token,"Revoke invite?",title),undefined,"secondary"));
        activeLinks.append(entry);
      }
    };
    const create=action("Create invite link",async()=>{
      create.disabled=true;create.replaceChildren(icon(UserPlus,16),"Creating link…");
      const epoch=sessionEpoch;
      try{
        const token=await api(invitesPath,{});
        if(epoch!==sessionEpoch||!currentPanel())return;
        // The raw secret is returned once. Show it immediately even when
        // following state refresh fails, without creating another link.
        const link=input(location.origin+"/#invite="+token);link.readOnly=true;link.onfocus=()=>link.select();
        const copy=action("Copy link",async()=>{
          try{await navigator.clipboard.writeText(link.value);message("Link copied","success");}
          catch{link.focus();link.select();message("Select and copy this invitation link.");}
        },Copy,"secondary");
        const options=el("div","","invite-share-actions");options.append(copy);
        if(typeof navigator.share==="function")options.append(action("Share link",async()=>{
          try{await navigator.share({title:"Join my FREQ. station",url:link.value});}
          catch(error){if(!(error instanceof DOMException&&error.name==="AbortError")){link.focus();link.select();message("Share unavailable. Copy the invitation link instead.");}}
        },undefined,"primary"));
        linkResult.replaceChildren(el("strong","Private link ready"),field("Private invite link",link),options);
        message("Private link created","success");
        try{await refresh();if(currentPanel())renderLinks();}
        catch{if(epoch===sessionEpoch&&currentPanel()){connection(true);message("Link created. The invite list will refresh when connected.","success");}}
      }finally{create.disabled=false;create.replaceChildren(icon(UserPlus,16),"Create invite link");}
    },UserPlus,"primary");
    append(create,linkResult,activeLinks);renderLinks();panelStateRefresh=renderLinks;
  }
  if(title==="Queued voice drops"){
    const stationId=s.id,epoch=sessionEpoch;let active=true,generation=0,mediaUrl="",selected="",loading=false;
    const current=()=>active&&epoch===sessionEpoch&&s?.id===stationId&&dialog.dataset.sheet===title&&!closing;
    say("Your station has a daily scheduled cassette. The owner can broadcast another batch today. Authors can separately allow early listening.");
    const nextSlot=el("p","","queued-slot"),summary=el("p","","memory-status"),contributors=el("p","","queued-contributors"),list=el("div","","queued-list");summary.setAttribute("role","status");
    const player=el("audio");player.controls=true;player.preload="metadata";player.hidden=true;player.dataset.ui="queued-player";
    const nowPlaying=el("p","","queued-playing");nowPlaying.setAttribute("role","status");
    const access=(id:string)=>{
      if(!current()||!s)return undefined;
      const own=s.drops.find(d=>d.id===id&&!d.episode);
      if(own)return {id,name:"Your recording",created:own.created,mine:true,expires:own.early_listen_expires&&own.early_listen_expires>serverTime()?own.early_listen_expires:null};
      const grant=(s.early_listens||[]).find(v=>v.id===id&&v.expires>serverTime());
      return grant?{id,name:grant.name,created:grant.created,mine:false,expires:grant.expires}:undefined;
    };
    const releasePreview=(text="")=>{
      ++generation;loading=false;selected="";player.pause();player.removeAttribute("src");player.load();if(mediaUrl)URL.revokeObjectURL(mediaUrl);mediaUrl="";player.hidden=true;nowPlaying.textContent=text;
    };
    stopQueuedPreview=()=>releasePreview("Preview closed. Tap Listen to load it again.");
    const expiryText=(at:number)=>{
      try{return new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:s!.zone}).format(new Date(at*1000))+" ("+s!.zone+")";}catch{return new Date(at*1000).toISOString().slice(0,16)+" UTC";}
    };
    const listen=async(id:string)=>{
      const row=access(id);if(!row||loading)return;
      releasePreview();audio.pause();const nonce=++generation;loading=true;selected=id;nowPlaying.textContent="Loading original voice…";
      try{
        const blob=await api("audio/drop/"+id) as Blob;
        if(nonce!==generation||!current()||!access(id)||document.hidden||hostBackground||!navigator.onLine)return;
        mediaUrl=URL.createObjectURL(blob);player.src=mediaUrl;player.hidden=false;loading=false;nowPlaying.textContent=row.name+" · Original voice";
        // One explicit Listen gesture can start the single preview. Safari
        // may require the native player control after the async media fetch.
        try{await player.play();}catch{if(nonce===generation&&current())nowPlaying.textContent=row.name+" · Tap Play";}
      }catch(error){if(nonce===generation&&current())releasePreview(error instanceof Error?error.message:"Recording unavailable. Try again.");}
      finally{if(nonce===generation)loading=false;}
    };
    player.onplay=()=>{if(!selected||!access(selected)||document.hidden||hostBackground||!navigator.onLine){releasePreview("Early listening is no longer available.");return;}audio.pause();};
    let signature="";
    const show=()=>{
      if(!current()||!s)return;
      if(selected&&!access(selected))releasePreview("This recording is no longer available for early listening.");
      const own=s.drops.filter(d=>!d.episode).map(d=>access(d.id)!).filter(Boolean);
      const others=(s.early_listens||[]).filter(v=>v.author!==data.id&&v.expires>serverTime()).map(v=>access(v.id)!).filter(Boolean);
      const rows=[...own,...others].sort((a,b)=>a.created-b.created||a.id.localeCompare(b.id));
      const visibleOther=others.length,hidden=Math.max(0,s.pending-own.length-visibleOther);
      nextSlot.textContent="Next scheduled broadcast · "+slotText(s.next_broadcast,s.zone);
      summary.textContent=s.pending?s.pending+" queued · "+rows.length+" available to you" : "No recordings queued";
      const names=s.members.filter(m=>m.has_pending).map(m=>m.id===data.id?"You":m.name);contributors.hidden=!names.length;contributors.textContent=names.length?"Queued from: "+names.slice(0,10).join(", ")+(names.length>10?" +"+(names.length-10)+" more":""):"";
      const sig=JSON.stringify([rows,hidden,s.pending]);if(sig===signature)return;signature=sig;list.replaceChildren();
      for(const row of rows){
        const entry=el("div","","queued-row"),copy=el("div","","queued-copy");
        copy.append(el("strong",row.name),el("small",row.mine?(row.expires&&row.expires>serverTime()?"Early listening enabled":"Private preview until broadcast"):"Shared until "+expiryText(row.expires!)));
        const play=action("Listen",()=>listen(row.id),Play,"secondary queued-listen");play.setAttribute("aria-label","Listen to "+row.name);entry.append(copy,play);list.append(entry);
      }
      if(hidden)list.append(el("p",hidden+" more recording"+(hidden===1?" is":"s are")+" queued for the scheduled broadcast. Their authors haven’t enabled early listening.","privacy-note"));
      if(!rows.length&&!hidden)list.append(el("p","Share a voice drop to add it to the next show.","privacy-note"));
    };
    append(nextSlot,summary,contributors,list,nowPlaying,player,action("My recordings",()=>panel("My recordings"),AudioLines,"secondary"));
    const timer=window.setInterval(()=>{if(current())show();},1000);panelStateRefresh=show;
    cleanup=()=>{active=false;clearInterval(timer);releasePreview();stopQueuedPreview=undefined;};show();return;
  }
  if (title === "Cassettes") {
    say("Every broadcast from " + s.name + " becomes a cassette.");
    if(!episodes().length){
      const empty=el("div","","archive-empty"),emblem=el("span","","empty-emblem");emblem.append(icon(CassetteTape,27));
      const explanation=busy()?"Your broadcast is being prepared. Return here when the cassette is ready.":
        latestStatus()==="failed"?"A broadcast could not finish. The station owner can retry it.":
        s.pending?"Voice drops are queued for the next available broadcast slot.":"Record a voice drop to begin your family’s first broadcast.";
      empty.append(emblem,el("strong","Your first broadcast will appear here."),el("p",explanation),
        action(busy()?"Back to radio":"Record a voice drop",()=>busy()?close():panel("Record"),busy()?Radio:Mic,"secondary"));
      append(empty);
    }
    const grid = el("div", "", "archive-grid");
    for (const e of episodes()) {
      const tile = action("", () => select(s!.id, e.id), undefined, "archive-tile");
      tile.setAttribute("aria-label", "Open cassette " + editionLabel(e) + " · " + s.name);
      tile.classList.toggle("archive-current", e === ep);
      const printed = el("span", "", "archive-print");
      printed.append(
        el("strong", new Date(e.day + "T12:00:00").toLocaleDateString("en-GB", {day:"numeric",month:"short"}).toUpperCase(), "archive-date"),
        el("span", s.name+(e.edition?" · Show "+e.edition:""), "archive-label")
      );
      const duration = el("span", clock(e.parts.at(-1)?.end || 0), "archive-duration");
      const play = el("span", "", "archive-play");
      play.setAttribute("aria-hidden", "true");
      play.append(icon(e === ep ? Check : Play, 18));
      tile.append(printed, duration, play);
      // Keep the complete actual metadata available to assistive technology.
      tile.setAttribute("aria-label", "Open cassette " + editionLabel(e) + " · " + s.name + " · " + clock(e.parts.at(-1)?.end || 0) + " · " + e.parts.length + " segments" + (e === ep ? " · loaded" : ""));
      grid.append(tile);
      hardware3D.attach(tile, "archive");
    }
    if (grid.childElementCount) append(grid);
    if(ep)append(el("p",hostAvailability(ep.parts,aiConfigured).detail,"host-explanation"));
    // A failed older cassette can otherwise be hidden by a newer ready show.
    // Expose only real failed dates and let the owner retry that exact ID.
    const archiveSignature=()=>JSON.stringify([s?.id,s?.name,s?.pending,s?.episodes.map(e=>[e.id,e.revision,e.status,e.day,e.edition])]);
    const before=archiveSignature();
    panelStateRefresh=()=>{if(dialog.dataset.sheet===title&&archiveSignature()!==before&&!closing){const y=window.scrollY;panel(title,true);window.scrollTo({top:y,behavior:"auto"});}};
    const failed=s.episodes.filter(e=>e.status==="failed");
    if(failed.length){
      say("Unfinished broadcasts");
      for(const e of failed){
        if(owner)row(editionLabel(e)+" · Couldn’t finish","Retry "+editionLabel(e),async()=>{
          const epoch=sessionEpoch,station=s?.id;
          await api("episodes/"+e.id+"/retry",{});
          if(epoch!==sessionEpoch||s?.id!==station)return;
          await refresh();
          if(epoch===sessionEpoch&&s?.id===station&&dialog.open&&dialog.dataset.sheet==="Cassettes"&&!closing)
            panel("Cassettes");
          if(epoch===sessionEpoch)message("Broadcast retry requested","success");
        });
        else say(editionLabel(e)+" · Awaiting station owner retry.");
      }
    }
    const tools=el("section","","archive-secondary"),actions=el("div","","archive-secondary-actions");
    tools.append(el("h3","More from your archive"),actions);
    actions.append(action("Memory Finder",()=>panel("Memory Finder"),Search,"item"),
      action("Family letters",()=>panel("Family letters"),BookOpen,"item"),
      action("Localized recordings",()=>panel("Localized recordings"),AudioLines,"item"));
    if(owner)actions.append(action("Editorial review",()=>panel("Editorial review"),BookOpen,"item"));
    append(tools);
  }
  if(title==="Localized recordings"){
    const stationId=s.id,epoch=sessionEpoch;
    let active=true,busy=false;
    const current=()=>active&&epoch===sessionEpoch&&s?.id===stationId&&dialog.dataset.sheet===title&&!closing;
    say("Listen to a separately translated voice drop. The original recording and family radio broadcast are never replaced.");
    const status=el("p","Loading localized recordings…","memory-status");status.setAttribute("role","status");
    const list=el("div","","memory-results");
    async function load(){
      if(!current()||busy)return;busy=true;reload.disabled=true;status.textContent="Loading localized recordings…";list.replaceChildren();
      try{
        const rows=await api("stations/"+stationId+"/localizations") as Localization[];
        if(!current())return;
        status.textContent=rows.length?rows.length+" localized recording"+(rows.length===1?"":"s"):"No localized recordings yet";
        if(!rows.length)list.append(el("p","Open My recordings to request a translated copy of your own short voice drop. Nothing is shared without your review.","privacy-note"));
        for(const row of rows){
          const button=action("",()=>{localizationId=row.id;localizationDropId=undefined;panel("Localized voice");},undefined,"memory-result");
          const top=el("span","","memory-result-top");top.append(el("strong",languageName(row.target)),el("small",row.shared?"Shared with family":row.status==="ready"?"Private copy":"Private request"));
          button.append(top,el("span",(row.mine?"By you":"By "+row.author)+" · synthetic preset voice","memory-excerpt"));list.append(button);
        }
      }catch(error){if(current())status.textContent=error instanceof Error?error.message:"Localized recordings unavailable.";}
      finally{busy=false;if(current())reload.disabled=false;}
    }
    const reload=action("Reload recordings",()=>load(),RefreshCw,"secondary");
    append(status,list,reload,action("My recordings",()=>panel("My recordings"),AudioLines,"secondary"));
    cleanup=()=>{active=false;list.replaceChildren();};void load();return;
  }
  if(title==="Localized voice"){
    const stationId=s.id,epoch=sessionEpoch,drop=localizationDropId;
    let active=true,busy=false,loaded=false,entry:Localization|undefined,source=s.drops.find(d=>d.id===drop)?.lang||"";
    let timer:number|undefined,requestId=crypto.randomUUID(),mediaUrl="",lastRead=0,loadingMedia=false;
    const current=()=>active&&epoch===sessionEpoch&&s?.id===stationId&&dialog.dataset.sheet===title&&!closing;
    const status=el("p","Loading localized voice…","memory-status");status.setAttribute("role","status");
    const createForm=el("div","","letter-form"),target=language("hi-IN");
    const self=el("input"),consent=el("input");self.type=consent.type="checkbox";
    const selfField=field("This recording contains only my own voice.",self);selfField.className="opt";
    const consentField=field("I permit Sarvam Content Studio to process this recording into one translated copy.",consent);consentField.className="opt";
    const sourceLabel=el("p","","privacy-note");
    const description=el("p","Use a preset synthetic narrator (Ishita), not a clone of your voice. Only a single 1–15 second recording and one different language are allowed. The current listed rate is ₹40/minute per target, up to about ₹10 before GST for 15 seconds; this uses server credits. Sarvam may retain submitted audio according to its workspace/product policy. FREQ cannot recall a submitted copy.","privacy-note");
    const clearTimer=()=>{if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}};
    const awaiting=()=>entry&&["creating","uploading","starting","checking","pending"].includes(entry.status);
    function schedule(){
      clearTimer();if(!current()||busy||document.hidden||!entry?.mine||!awaiting())return;
      const wait=Math.max(3000,Math.min(15000,((entry.poll_after??0)*1000-Date.now())+250));
      timer=window.setTimeout(()=>{void poll();},wait);
    }
    const player=el("audio");player.controls=true;player.preload="metadata";player.hidden=true;
    const currentCue=el("p","","localized-cue");currentCue.hidden=true;currentCue.setAttribute("aria-live","off");
    const transcript=el("details","","private-note-transcript");transcript.hidden=true;
    const cueList=el("div","","localized-transcript");
    transcript.append(el("summary","Review translated captions"),cueList);
    const reviewed=el("input");reviewed.type="checkbox";
    const reviewedField=field("I have listened to and reviewed this translated copy.",reviewed);reviewedField.className="opt";
    const disposeAudio=()=>{
      player.pause();player.removeAttribute("src");player.load();URL.revokeObjectURL(mediaUrl);mediaUrl="";player.hidden=true;currentCue.hidden=true;currentCue.textContent="";transcript.hidden=true;cueList.replaceChildren();
    };
    function update(){
      const create=loaded&&!entry&&!!drop;
      createForm.hidden=!create;
      createButton.disabled=!create||busy||aiConfigured===false||!self.checked||!consent.checked||!target.value;
      self.disabled=consent.disabled=target.disabled=busy||aiConfigured===false;
      const ready=entry?.status==="ready"&&entry.audio_ready===true;
      loadAudio.hidden=!ready||!!mediaUrl;loadAudio.disabled=busy||loadingMedia;
      reviewedField.hidden=!ready||!entry?.mine||entry.shared;
      share.hidden=!ready||!entry?.mine;share.disabled=busy||(!entry?.shared&&!reviewed.checked);
      share.textContent=entry?.shared?"Make private":"Share localized copy";
      deleteButton.hidden=!entry?.mine;deleteButton.disabled=busy;
      checkStatus.hidden=!entry?.mine||!awaiting();checkStatus.disabled=busy;
      retryRead.hidden=loaded;
      schedule();
    }
    function show(result:Localization){
      if(entry&&entry.id!==result.id)disposeAudio();
      if(!result.audio_ready||result.status!=="ready")disposeAudio();
      entry=result;loaded=true;source=result.source;localizationId=result.id;
      sourceLabel.textContent="Original: "+languageName(source)+" · localized: "+languageName(result.target);
      const messages:Record<string,string>={
        creating:"Preparing a single preset-voice job. It will not be submitted twice.",
        uploading:"Uploading your selected recording after consent.",
        starting:"Starting the translated copy.",
        checking:"Start outcome not confirmed. Checking the existing job, without starting it again.",
        pending:"Translation is being prepared. Leave and return to check the same request.",
        ready:result.shared?"Localized copy shared with this private family station.":"Private localized copy ready. Listen and review before sharing.",
        unknown:"Request outcome unknown. FREQ will not create or start another job automatically.",
        unavailable:"Localized copy unavailable. Your original voice remains unchanged."
      };
      status.textContent=messages[result.status]||"Localized copy unavailable.";
      if(!result.mine)status.textContent="Shared by "+result.author+" · translated preset voice, not their original voice.";
      if(result.status==="ready"){
        cueList.replaceChildren();
        for(const cue of result.captions||[]){const line=el("p");line.append(el("small",clock(cue.start)+"  "),el("span",cue.text));cueList.append(line);}
        transcript.hidden=!cueList.childElementCount;
      }
      update();
    }
    async function read(){
      if(!current()||busy)return;busy=true;lastRead=Date.now();update();
      try{
        if(localizationId){
          const result=await api("localizations/"+localizationId) as Localization;
          if(current())show(result);
        }else if(drop){
          const result=await api("drops/"+drop+"/localization");
          if(!current())return;source=result.source;loaded=true;
          if(result.localization){show(result.localization);return;}
          entry=undefined;sourceLabel.textContent="Original language: "+languageName(source);
          target.replaceChildren(new Option("Choose a different language",""));
          for(const [code,label] of Object.entries(languages))if(code!==source)target.add(new Option(label,code));
          target.value="";status.textContent=aiConfigured===false?"Content Studio is unavailable. Your original remains unchanged.":"Choose one language and review the permission before requesting a copy.";
        }
      }catch(error){if(current()){loaded=false;disposeAudio();entry=undefined;status.textContent=error instanceof Error?error.message:"Localized recording is no longer available.";}}
      finally{busy=false;if(current())update();}
    }
    const createButton=action("Create localized copy",async()=>{
      if(!current()||busy||!drop||!self.checked||!consent.checked||!target.value)return;
      busy=true;status.textContent="Creating the authorized localized copy…";update();
      try{
        const result=await api("drops/"+drop+"/localize",{request_id:requestId,target:target.value,consent:true,single_speaker:true}) as Localization;
        if(!current())return;self.checked=consent.checked=false;show(result);
      }catch(error){if(current())status.textContent=(error instanceof Error?error.message:"Localization unavailable.")+" Retry the same request to recover it; do not create a duplicate.";}
      finally{busy=false;if(current())update();}
    },AudioLines,"primary");
    async function poll(){
      if(!current()||busy||!entry?.mine||!awaiting()||document.hidden)return;
      busy=true;update();
      try{const result=await api("localizations/"+entry.id+"/poll",{}) as Localization;if(current())show(result);}
      catch(error){if(current())status.textContent=error instanceof Error?error.message:"Status temporarily unavailable. Check again later.";}
      finally{busy=false;if(current())update();}
    }
    const loadAudio=action("Load localized audio",async()=>{
      if(!entry?.audio_ready||loadingMedia||!current())return;loadingMedia=true;const id=entry.id;
      try{
        const blob=await api("audio/"+id) as Blob;
        if(!current()||entry?.id!==id)return;
        disposeAudio();mediaUrl=URL.createObjectURL(blob);player.src=mediaUrl;player.hidden=false;currentCue.hidden=false;
        cueList.replaceChildren();for(const cue of entry.captions||[]){const line=el("p");line.append(el("small",clock(cue.start)+"  "),el("span",cue.text));cueList.append(line);}transcript.hidden=!cueList.childElementCount;
        status.textContent="Ready to listen. This is a separate synthetic translation, not the original voice.";
      }catch(error){if(current())status.textContent=error instanceof Error?error.message:"Audio unavailable.";}
      finally{loadingMedia=false;if(current())update();}
    },Play,"primary");
    player.addEventListener("play",()=>audio.pause());
    player.addEventListener("timeupdate",()=>{const cue=entry?.captions?.find(c=>c.start<=player.currentTime&&c.end>=player.currentTime);currentCue.textContent=cue?.text||"";});
    const share=action("Share localized copy",async()=>{
      if(!entry?.mine||busy||!entry.audio_ready)return;
      const next=!entry.shared;if(next&&!reviewed.checked)return;
      if(!confirm(next?"Share this reviewed synthetic translation, clearly labelled as a localized copy, with current family members?":"Make this copy private again? Already heard or copied audio cannot be recalled."))return;
      busy=true;update();
      try{const result=await api("localizations/"+entry.id+"/share",{version:entry.version,shared:next,reviewed:next&&reviewed.checked}) as Localization;if(current()){reviewed.checked=false;show(result);message(next?"Localized copy shared":"Localized copy made private","success");}}
      catch(error){if(current())status.textContent=error instanceof Error?error.message:"Could not update sharing.";}
      finally{busy=false;if(current())update();}
    },Send,"secondary");
    const checkStatus=action("Check status",()=>poll(),RefreshCw,"secondary");
    const retryRead=action("Reload status",()=>read(),RefreshCw,"secondary");
    const deleteButton=action("Delete localized copy",async()=>{
      if(!entry?.mine||busy||!confirm("Delete this localized copy and stop future FREQ polling? Your original stays. Previously submitted provider data or already heard copies cannot be recalled."))return;
      busy=true;update();
      try{await api("localizations/"+entry.id,{version:entry.version},"DELETE");if(current()){disposeAudio();entry=undefined;localizationId=undefined;message("Localized copy deleted","success");if(drop)panel(title,true);else panel("Localized recordings",true);}}
      catch(error){if(current())status.textContent=error instanceof Error?error.message:"Could not delete the copy.";}
      finally{busy=false;if(current())update();}
    },Trash2,"secondary");
    createForm.append(field("Target language",target),description,selfField,consentField,createButton);
    const controls=el("div","","memory-actions");controls.append(checkStatus,retryRead,deleteButton);
    append(el("p","Separate localized voice · the original recording and broadcast stay unchanged.","privacy-note"),sourceLabel,createForm,status,loadAudio,player,currentCue,transcript,reviewedField,share,controls);
    target.addEventListener("change",()=>{requestId=crypto.randomUUID();self.checked=consent.checked=false;update();});
    self.addEventListener("change",update);consent.addEventListener("change",update);reviewed.addEventListener("change",update);
    const visible=()=>{if(document.hidden){clearTimer();player.pause();}else if(current()){if(entry&&!entry.mine)void read();else schedule();}};
    document.addEventListener("visibilitychange",visible);
    cleanup=()=>{active=false;clearTimer();disposeAudio();document.removeEventListener("visibilitychange",visible);entry=undefined;};
    panelStateRefresh=()=>{
      if(!current()||busy)return;
      if(drop&&!s?.drops.some(d=>d.id===drop)){disposeAudio();close(true);message("Original recording no longer available");return;}
      if(entry&&!entry.mine&&Date.now()-lastRead>15000)void read();
    };
    update();void read();return;
  }
  if(title==="Editorial review"){
    if(!owner){say("Only the station owner can prepare an editorial review.");return;}
    const stationId=s.id,epoch=sessionEpoch;
    let active=true,busy=false,revision=0,prepared="";
    const current=()=>active&&epoch===sessionEpoch&&s?.id===stationId&&owner&&dialog.dataset.sheet===title&&!closing;
    type Draft={source:string;proposal:string;source_language:string;target_language:string;consent:boolean;redacted:boolean};
    type Report={summary:string;issues:{category:string;severity:string;evidence:string;note:string}[]};
    type Options={sample:Omit<Draft,"consent"|"redacted">;cowork_configured:boolean;offline:boolean};
    let cfg:Options|undefined;
    say("Check an unpublished caption or transcript in Indus Cowork before sharing. A review is advisory, never approval to publish.");
    const notice=el("p","Nothing is read from your station, recordings or private replies. Paste only words each author explicitly approved for this review, with names, contact details and locations removed. Cowork is a separate service: retention may be indefinite and entitlement or charges may apply. FREQ never sends your pasted draft automatically.","privacy-note");
    const source=el("textarea"),proposal=el("textarea");
    source.rows=3;source.maxLength=1200;source.placeholder="Paste the approved source words";proposal.rows=3;proposal.maxLength=1200;proposal.placeholder="Paste the proposed caption";
    const from=el("select"),to=el("select");for(const [code,label] of Object.entries(languages)){from.add(new Option(label,code));to.add(new Option(label,code));}from.value=isLanguage(s.lang)?s.lang:"en-IN";to.value="en-IN";
    const consent=input("","checkbox"),redacted=input("","checkbox");
    const consentLabel=field("Every author explicitly approved these exact words for this external review.",consent);consentLabel.className="opt";
    const redactLabel=field("I removed names, locations, contact details and other identifying information.",redacted);redactLabel.className="opt";
    const status=el("p","Paste a redacted draft, or use the fictional example.","memory-status");status.setAttribute("role","status");
    const handoff=el("div","","letter-form");handoff.hidden=true;
    const prompt=el("textarea");prompt.readOnly=true;prompt.rows=7;
    const report=el("textarea");report.rows=5;report.maxLength=12000;report.placeholder="Paste the exact plain JSON returned by Cowork";
    const output=el("div","","memory-results");output.setAttribute("aria-live","polite");
    const draft=():Draft=>({source:source.value,proposal:proposal.value,source_language:from.value,target_language:to.value,consent:consent.checked,redacted:redacted.checked});
    const update=()=>{
      prepare.disabled=busy||!source.value.trim()||!proposal.value.trim()||!consent.checked||!redacted.checked;
      sampleButton.disabled=busy||!cfg;
      importReport.disabled=busy||!prepared||!report.value.trim();
      report.disabled=busy;copy.disabled=busy||!prepared;
      fixtureRun.disabled=busy||!cfg?.cowork_configured||!fixtureConsent.checked;
      for(const c of [source,proposal,from,to,consent,redacted,fixtureConsent])c.disabled=busy;
    };
    const reset=()=>{++revision;prepared="";prompt.value=report.value="";handoff.hidden=true;output.replaceChildren();status.textContent="Prepare a new packet after reviewing permissions.";update();};
    const render=(r:Report,sourceLabel="Imported advisory review")=>{
      output.replaceChildren();
      output.append(el("strong","Advisory review"),el("p",sourceLabel,"privacy-note"),el("p",r.summary,"memory-excerpt"));
      for(const issue of r.issues){
        const card=el("div","","memory-result letter-card");
        card.append(el("strong",issue.category.replaceAll("_"," ")+" · "+issue.severity));
        if(issue.evidence)card.append(el("p",issue.evidence,"memory-excerpt"));
        card.append(el("p",issue.note));output.append(card);
      }
      if(!r.issues.length)output.append(el("p","No obvious flags reported. This is not proof of accuracy or consent.","privacy-note"));
      output.append(el("p","Nothing was edited, saved or published. Verify every flag yourself.","privacy-note"));
      output.scrollIntoView({block:"start",behavior:reducedMotion()?"auto":"smooth"});
    };
    const sampleButton=action("Use fictional example",()=>{
      if(!cfg||!current())return;
      source.value=cfg.sample.source;proposal.value=cfg.sample.proposal;from.value=cfg.sample.source_language;to.value=cfg.sample.target_language;consent.checked=redacted.checked=false;reset();
    },BookOpen,"secondary");
    const prepare=action("Prepare review packet",async()=>{
      const rev=revision;busy=true;update();status.textContent="Preparing locally on FREQ…";
      try{
        const p=await api("stations/"+stationId+"/editorial/packet",draft());
        if(!current()||rev!==revision)return;
        prepared=p.packet_id;prompt.value=p.prompt;handoff.hidden=false;report.value="";output.replaceChildren();
        status.textContent="Packet ready. Copy it yourself into Cowork; nothing has been sent.";
      }catch(e){if(current())status.textContent=e instanceof Error?e.message:"Packet unavailable.";}
      finally{busy=false;if(current())update();}
    },Check,"primary");
    const copy=action("Copy review packet",async()=>{
      if(!prepared)return;
      try{await navigator.clipboard.writeText(prompt.value);message("Review packet copied","success");}
      catch{details.open=true;prompt.focus();prompt.select();message("Select and copy the review packet.");}
    },Copy,"secondary");
    const link=el("a","Open Indus Cowork ↗","item");link.href="https://indus.sarvam.ai/indus";link.target="_blank";link.rel="noopener noreferrer";
    const importReport=action("Validate pasted review",async()=>{
      const rev=revision;busy=true;update();status.textContent="Checking the packet and report…";output.replaceChildren();
      try{
        const r=await api("stations/"+stationId+"/editorial/review",{draft:draft(),report:report.value}) as Report;
        if(current()&&rev===revision){render(r);status.textContent="Review matches this packet. Read all suggestions before sharing.";}
      }catch(e){if(current())status.textContent=e instanceof Error?e.message:"Report unavailable.";}
      finally{busy=false;if(current())update();}
    },Check,"primary");
    const details=el("details");details.append(el("summary","Inspect review packet"),field("Review packet",prompt));
    handoff.append(details,copy,link,el("p","Use your own reviewed Cowork workspace. Copy its JSON response back here. Pasted reports are unverified external suggestions, not a verified API call.","privacy-note"),field("Cowork JSON report",report),importReport);
    const fixtureConsent=input("","checkbox"),fixtureLabel=field("I authorize this separate fictional Cowork turn, subject to the configured workspace’s charges and retention.",fixtureConsent);fixtureLabel.className="opt";
    const fixtureStatus=el("p","Checking optional Cowork connection…","memory-status");fixtureStatus.setAttribute("role","status");
    const fixtureRun=action("Run fictional Cowork review",async()=>{
      if(!fixtureConsent.checked||!cfg?.cowork_configured||!current())return;
      busy=true;fixtureConsent.checked=false;update();output.replaceChildren();fixtureStatus.textContent="Checking the dedicated Cowork agent, then requesting one fictional turn…";
      try{
        const r=await api("stations/"+stationId+"/editorial/fixture",{request_id:crypto.randomUUID(),consent:true});
        if(!current())return;
        if(r.status==="review"){render(r.review,r.offline?"Offline synthetic Cowork transport fixture":"Fictional Cowork turn · advisory only");fixtureStatus.textContent=r.offline?"Offline synthetic Cowork transport fixture: report verified.":"Fictional Cowork turn returned a matching advisory report.";}
        else fixtureStatus.textContent=r.detail;
      }catch(e){if(current())fixtureStatus.textContent=(e instanceof Error?e.message:"Request unavailable.")+" Do not repeat a turn with an uncertain outcome.";}
      finally{busy=false;if(current())update();}
    },BookOpen,"secondary");
    const fixtureArea=el("div","","letter-form");fixtureArea.append(el("strong","Optional fictional integration test"),el("p","Only the built-in fictional garden text can enter this separate, operator-configured CLI route. Your pasted words are never sent by FREQ.","privacy-note"),fixtureStatus,fixtureLabel,fixtureRun);
    for(const c of [source,proposal,from,to])c.addEventListener("input",()=>{consent.checked=redacted.checked=false;reset();});
    for(const c of [consent,redacted])c.addEventListener("change",reset);
    report.addEventListener("input",()=>{output.replaceChildren();update();});fixtureConsent.addEventListener("change",update);
    const form=el("div","","letter-form");form.append(sampleButton,field("Approved source text",source),field("Source language",from),field("Proposed caption",proposal),field("Caption language",to),consentLabel,redactLabel,prepare);
    append(notice,form,status,output,handoff,fixtureArea);update();
    cleanup=()=>{active=false;++revision;source.value=proposal.value=prompt.value=report.value="";output.replaceChildren();};
    panelStateRefresh=()=>{if(!owner){close(true);message("Owner access no longer available.");}};
    void (async()=>{try{
      const options=await api("stations/"+stationId+"/editorial") as Options;
      if(!current())return;cfg=options;
      fixtureStatus.textContent=cfg.offline?"Offline synthetic test fixture only.":cfg.cowork_configured?"Configured external Cowork · fictional sample only. Live entitlement and policy remain operator-gated.":"Not configured here. Manual packet and report validation remain available.";
      fixtureLabel.hidden=fixtureRun.hidden=!cfg.cowork_configured;update();
    }catch(e){if(current()){fixtureStatus.textContent="Cowork connection unavailable. You can still prepare a manual packet.";fixtureLabel.hidden=fixtureRun.hidden=true;}}})();
    return;
  }
  if(title==="Family letters"){
    const stationId=s.id,epoch=sessionEpoch;
    let active=true,loading=false,sequence=0;
    const current=()=>active&&epoch===sessionEpoch&&s?.id===stationId&&dialog.dataset.sheet===title&&!closing;
    say("Save the family recipes, little letters and handwritten memories you want to keep.");
    const status=el("p","Loading family letters…","memory-status");status.setAttribute("role","status");
    const results=el("div","","memory-results");
    const actions=el("div","","memory-actions");
    const newLetter=(mode:"scan"|"manual")=>{familyLetterId=undefined;familyLetterMode=mode;panel("Letter editor");};
    actions.append(action("Scan a photo",()=>newLetter("scan"),FileImage,"primary"),action("Write a letter",()=>newLetter("manual"),PenLine,"secondary"));
    const load=async()=>{
      if(!current()||loading)return;loading=true;const n=++sequence;reload.disabled=true;status.textContent="Loading family letters…";results.replaceChildren();
      try{
        const letters=await api("stations/"+stationId+"/letters") as FamilyLetter[];
        if(!current()||n!==sequence)return;
        status.textContent=letters.length?letters.length+" letter"+(letters.length===1?"":"s"):"No letters yet";
        if(!letters.length)results.append(el("p","Add a handwritten recipe or family letter. It stays private until you explicitly share its reviewed text.","privacy-note"));
        for(const entry of letters){
          const tile=action("",()=>{familyLetterId=entry.id;familyLetterMode="manual";panel("Letter editor");},undefined,"memory-result letter-card");
          const top=el("span","","memory-result-top");top.append(el("strong",entry.title),el("small",entry.shared?"Shared with family":entry.status==="pending"||entry.status==="submitting"?"Scan pending":"Private draft"));
          tile.append(top,el("span",entry.mine?"By you":"By "+entry.author,"memory-excerpt"));
          results.append(tile);
        }
      }catch(error){if(current())status.textContent=error instanceof Error?error.message:"Letters unavailable. Retry.";}
      finally{loading=false;if(current())reload.disabled=false;}
    };
    const reload=action("Reload letters",()=>load(),RefreshCw,"secondary");
    append(actions,status,results,reload);
    cleanup=()=>{active=false;++sequence;results.replaceChildren();};
    void load();return;
  }
  if(title==="Letter editor"){
    const stationId=s.id,epoch=sessionEpoch,id=familyLetterId;
    let active=true;
    const current=()=>active&&epoch===sessionEpoch&&s?.id===stationId&&dialog.dataset.sheet===title&&!closing;
    if(!id&&familyLetterMode==="scan"){
      say("Photograph one page of a handwritten letter or recipe. Review the extracted words privately before deciding whether to share.");
      const form=el("div","","letter-form"),photo=el("input");photo.type="file";photo.accept="image/jpeg,image/png";
      const language=el("select");for(const [code,label] of Object.entries(languages))language.add(new Option(label,code));language.value=isLanguage(s.lang)?s.lang:"en-IN";
      const kind=el("select");for(const [k,label] of [["mixed","Mixed / not sure"],["handwritten","Handwritten"],["printed","Printed"]])kind.add(new Option(label,k));
      const consent=el("input");consent.type="checkbox";
      const consentLabel=field("I have permission to send this selected photo to Sarvam Document AI for this scan.",consent);consentLabel.className="opt";
      const status=el("p","","memory-status");status.setAttribute("role","status");
      let busy=false,requestId=crypto.randomUUID();
      const setState=()=>{
        const selected=photo.files?.[0];
        scan.disabled=busy||!selected||selected.size>4_000_000||!consent.checked||aiConfigured===false;
        photo.disabled=language.disabled=kind.disabled=consent.disabled=busy;
      };
      const scan=action("Scan privately",async()=>{
        const selected=photo.files?.[0];if(!selected||!consent.checked||busy)return;
        busy=true;status.textContent="Sending this one photo for private OCR…";setState();
        const data=new FormData();data.append("photo",selected);data.append("request_id",requestId);data.append("language",language.value);data.append("content_type",kind.value);data.append("consent","true");
        try{
          const result=await api("stations/"+stationId+"/letters/scan",data) as FamilyLetter;
          if(!current())return;
          familyLetterId=result.id;familyLetterMode="manual";panel(title,true);
        }catch(error){if(current())status.textContent=(error instanceof Error?error.message:"Scan unavailable.")+" Retry the same selected photo to recover its request, or write manually."; }
        finally{busy=false;if(current())setState();}
      },FileImage,"primary");
      const manual=action("Write manually instead",()=>{familyLetterMode="manual";panel(title,true);},PenLine,"secondary");
      photo.addEventListener("change",()=>{requestId=crypto.randomUUID();consent.checked=false;const f=photo.files?.[0];status.textContent=f&&f.size>4_000_000?"Choose a photo under 4 MB.":f?"Photo selected. Review the permission before scanning.":"";setState();});
      for(const control of [language,kind])control.addEventListener("change",()=>{requestId=crypto.randomUUID();consent.checked=false;setState();});
      consent.addEventListener("change",setState);
      if(aiConfigured===false)status.textContent="Document AI is unavailable here. You can still write a letter manually.";
      form.append(field("Photo (JPEG or PNG, up to 4 MB)",photo),field("Document language",language),field("Type of writing",kind),
        el("p","FREQ. strips photo metadata and sends only one normalized page after consent. The original photo is not saved by FREQ. Sarvam’s API docs report an 8-day retention window; its general retention guide lists 45 days by default and actual policy may vary. Do not upload someone else’s private papers without permission.","privacy-note"),
        consentLabel,status,scan,manual);
      append(form);cleanup=()=>{active=false;photo.value="";consent.checked=false;};setState();return;
    }
    const form=el("div","","letter-form"),name=input();name.maxLength=100;name.placeholder="A recipe or family memory";
    const body=el("textarea","","private-note-editor");body.rows=6;body.maxLength=6000;body.placeholder="Write or review the words here.";
    const status=el("p",id?"Loading your letter…":"Write a letter. It is private unless you choose Share.","memory-status");status.setAttribute("role","status");
    let existing:FamilyLetter|undefined,loaded=!id,busy=false,dirty=false,timer:number|undefined,requestId=crypto.randomUUID();
    let lastRead=0;
    const clearTimer=()=>{if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}};
    const awaiting=()=>existing?.status==="pending"||existing?.status==="submitting";
    function schedule(){
      clearTimer();if(!current()||document.hidden||busy||dirty||!awaiting())return;
      const wait=Math.max(3000,Math.min(15000,((existing?.poll_after??0)*1000-Date.now())+250));
      timer=window.setTimeout(()=>{void poll();},wait);
    }
    const update=()=>{
      const own=loaded&&(!existing||existing.mine);
      name.readOnly=body.readOnly=!own||busy;name.disabled=body.disabled=busy&&!loaded;
      save.disabled=share.disabled=!own||busy||!name.value.trim()||!body.value.trim();
      save.hidden=share.hidden=!own;erase.hidden=!existing?.mine;erase.disabled=busy;
      checkScan.hidden=!awaiting()||!existing?.mine;checkScan.disabled=busy;
      if(existing?.shared){save.textContent="Make private";share.textContent="Save shared letter";}
      else{save.textContent="Save privately";share.textContent="Share with family";}
      schedule();
    };
    function show(entry:FamilyLetter){
      existing=entry;loaded=true;dirty=false;name.value=entry.title;body.value=entry.body||"";
      const messages:Record<string,string>={
        submitting:"Scan submission pending. FREQ. will not submit the same request twice.",
        pending:"Your photo is being read. You can leave and return to this private draft.",
        review:"Scan ready. Review the words carefully; nothing is shared yet.",
        partial:"Some content may be missing or shortened. Review and correct it before saving.",
        empty:"No readable text found. You can write the letter manually.",
        unknown:"Scan outcome unknown. It will not be submitted again automatically. Write manually or start a new scan if needed.",
        unavailable:"Scan unavailable. You can write the letter manually.",
        saved:entry.shared?"Shared text is visible to current members of this station.":"Private draft saved.",
        shared:"Shared by "+entry.author+" with this private station."
      };
      status.textContent=messages[entry.status]||"Review this private letter.";if(!entry.mine)status.textContent=messages.shared;
      update();
    }
    async function read(){
      const target=existing?.id||id;if(!target||busy||!current())return;
      busy=true;update();lastRead=Date.now();
      try{const entry=await api("letters/"+target) as FamilyLetter;if(current())show(entry);}
      catch(error){if(current()){loaded=false;name.value=body.value="";status.textContent=error instanceof Error&&error.message!=="Access denied"?error.message:"This letter is no longer available.";}}
      finally{busy=false;if(current())update();}
    }
    async function poll(){
      if(!current()||busy||!awaiting()||!existing?.mine||document.hidden)return;
      if(dirty&&!confirm("Check the OCR result? This may replace your unsaved edits."))return;
      busy=true;update();
      try{const entry=await api("letters/"+existing.id+"/poll",{}) as FamilyLetter;if(current())show(entry);}
      catch(error){if(current())status.textContent=error instanceof Error?error.message:"Scan temporarily unavailable. Check again later.";}
      finally{busy=false;if(current())update();}
    }
    async function persist(shared:boolean){
      if(!current()||busy||!loaded||!name.value.trim()||!body.value.trim())return;
      if(shared&&!confirm("Share only the reviewed title and text with current members of "+s!.name+"? The original photo is not shared."))return;
      if(!shared&&existing?.shared&&!confirm("Make this letter private again? Members may already have read or copied it."))return;
      busy=true;update();
      try{
        const payload={title:name.value.trim(),body:body.value.trim(),shared};
        const entry=await api(existing?"letters/"+existing.id+"/save":"stations/"+stationId+"/letters/manual",
          existing?{...payload,version:existing.version}:{...payload,request_id:requestId}) as FamilyLetter;
        if(!current())return;
        familyLetterId=entry.id;show(entry);message(shared?"Letter shared":"Private letter saved","success");
      }catch(error){if(current())status.textContent=error instanceof Error?error.message:"Couldn't save this letter.";}
      finally{busy=false;if(current())update();}
    }
    const save=action("Save privately",()=>persist(false),Check,"secondary");
    const share=action("Share with family",()=>persist(true),Send,"primary");
    const checkScan=action("Check scan",()=>poll(),RefreshCw,"secondary");
    const erase=action("Delete letter",async()=>{
      if(!existing||busy||!confirm("Delete this letter and stop any pending scan? Previously submitted photos and viewed text cannot be recalled."))return;
      busy=true;update();
      try{await api("letters/"+existing.id,{version:existing.version},"DELETE");if(current()){familyLetterId=undefined;panel("Family letters",true);message("Letter deleted","success");}}
      catch(error){if(current())status.textContent=error instanceof Error?error.message:"Couldn't delete this letter.";}
      finally{busy=false;if(current())update();}
    },Trash2,"secondary");
    const controls=el("div","","memory-actions");controls.append(save,share);
    const secondary=el("div","","memory-actions");secondary.append(checkScan,erase);
    form.append(field("Letter title",name),field("Letter text",body),
      el("p","Only the reviewed text may be shared. Private drafts and shared letters are never added to Memory Finder or broadcasts. Scanned originals are not stored in FREQ.","privacy-note"),status,controls,secondary);
    append(form);
    for(const control of [name,body])control.addEventListener("input",()=>{dirty=true;update();});
    const visible=()=>{if(document.hidden)clearTimer();else if(current()){if(existing&&!existing.mine)void read();else schedule();}};
    document.addEventListener("visibilitychange",visible);
    cleanup=()=>{active=false;clearTimer();document.removeEventListener("visibilitychange",visible);name.value=body.value="";existing=undefined;};
    panelStateRefresh=()=>{if(current()&&existing&&!existing.mine&&!busy&&Date.now()-lastRead>15000)void read();};
    update();if(id)void read();return;
  }
  if(title==="Memory Finder"){
    const currentStation=s.id,epoch=sessionEpoch;
    const search=el("div","","memory-search");
    const query=input();query.required=false;query.maxLength=180;query.placeholder="E.g. the bicycle story";query.autocomplete="off";
    const topics=topicSelect("",true),status=el("p","Choose a memory or a topic to find a shared moment.","memory-status"),results=el("div","","memory-results");
    status.setAttribute("role","status");status.setAttribute("aria-live","polite");
    let sequence=0;
    const current=()=>epoch===sessionEpoch&&s?.id===currentStation&&dialog.open&&dialog.dataset.sheet===title&&search.isConnected&&!closing;
    const doSearch=async(semantic:boolean)=>{
      if(!query.value.trim()&&!topics.value){status.textContent="Enter a memory or choose a topic.";query.focus();return;}
      const n=++sequence;words.disabled=meaning.disabled=true;
      status.textContent=semantic?"Searching by meaning…":"Finding matching words…";results.replaceChildren();
      try{
        const response=await api("stations/"+currentStation+"/memory/search",{query:query.value.trim(),semantic,category:topics.value||null}) as MemoryResponse;
        if(!current()||n!==sequence)return;
        status.textContent=(response.mode==="semantic"?"Meaning and keyword matches":"Keyword matches")+" · "+response.results.length+" found · "+response.searched+" eligible stories searched (up to "+response.limit+").";
        if(response.reason)status.textContent+=" "+response.reason;
        if(!response.results.length){results.append(el("p","No matching shared memories. Try another word or topic. Only ready recordings whose authors opted in are searchable.","privacy-note"));return;}
        for(const hit of response.results){
          const tile=action("",async()=>{
            await refresh();if(!current())return;
            const e=s?.episodes.find(v=>v.id===hit.episode&&v.revision===hit.revision&&v.status==="ready");
            const part=e?.parts.find(v=>v.id===hit.segment&&v.author&&Math.abs(v.start-hit.start)<.01);
            // Revalidate this exact result on the private API, avoiding a new
            // query, provider call or a stale permission/revision.
            let checked:MemoryHit|undefined;
            try{checked=await api("stations/"+currentStation+"/memory/"+hit.segment) as MemoryHit;}catch(error){if(!(error instanceof ApiError&&[403,404].includes(error.status)))throw error;}
            if(!current())return;
            if(!part||!checked||checked.episode!==hit.episode||checked.revision!==hit.revision){
              results.replaceChildren();status.textContent="This memory changed or is no longer shared. Search again.";return;
            }
            select(currentStation,hit.episode,hit.start);
          },undefined,"memory-result");
          const line=el("div","","memory-result-top");line.append(el("strong",hit.name),el("small",date(hit.day)+" · "+clock(hit.start)));
          tile.append(line,el("span",hit.excerpt,"memory-excerpt"),el("small",memoryTopics[hit.category]||"Uncategorized","memory-topic"));
          tile.setAttribute("aria-label","Open memory from "+hit.name+" on "+date(hit.day)+" at "+clock(hit.start));results.append(tile);
        }
      }catch(error){if(current()&&n===sequence)status.textContent=error instanceof Error?error.message:"Search unavailable. Try again.";}
      finally{if(current()&&n===sequence)words.disabled=meaning.disabled=false;}
    };
    const words=action("Search by words",()=>doSearch(false),Search,"secondary"),meaning=action("Search by meaning",()=>doSearch(true),Search,"primary");
    query.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();void perform(words,()=>doSearch(false));}});
    const actions=el("div","","memory-actions");actions.append(words,meaning);
    search.append(field("Find a memory",query),field("Topic",topics),actions,
      el("p","Only opted-in ready station captions are searched. Search by words stays on FREQ's server; Search by meaning sends your search text and permitted captions to Sarvam. Private replies are never included.","privacy-note"),status,results);
    append(search);item("Manage my recordings",()=>panel("My recordings"),Mic);
    const memorySignature=()=>JSON.stringify([s?.members.map(m=>m.id),s?.episodes.map(e=>[e.id,e.revision,e.status]),s?.drops.map(d=>[d.id,d.memory_enabled,d.memory_category])]);
    let memoryBefore=memorySignature();
    panelStateRefresh=(invalidated)=>{
      const next=memorySignature();
      if((invalidated||next!==memoryBefore)&&current()&&(results.childElementCount||words.disabled)){
        ++sequence;words.disabled=meaning.disabled=false;results.replaceChildren();status.textContent="Station updated. Search again for current shared memories.";
      }
      memoryBefore=next;
    };
  }
  if (title === "Private note") {
    const drop=s.drops.find(d=>d.id===privateNoteId);
    if(!drop){say("This recording is no longer available.");item("Back to my recordings",()=>panel("My recordings"));return;}
    const path="drops/"+drop.id+"/private-note",epoch=sessionEpoch,stationId=s.id;
    let active=true,busy=false,loadedNote=false,version:string|null=null,savedText="",sourceConsent=drop.consent,observed=drop.private_note_version??null;
    const current=()=>active&&epoch===sessionEpoch&&s?.id===stationId&&dialog.dataset.sheet===title&&!closing;
    say("Only you can read this personal text note. It is never shared with your family or included in Memory Finder.");
    if(s.members.some(m=>m.id!==data.id))item("Record a private voice note to someone",()=>{privateRecipientId=undefined;panel("Private voice note");},Mic);
    const draft=el("textarea","","private-note-editor");draft.rows=6;draft.maxLength=4000;draft.placeholder="Write a little memory, or make an editable draft from this recording.";draft.spellcheck=true;
    const permission=el("input");permission.type="checkbox";
    const permissionField=field("Allow Sarvam Dictate to process this recording (up to 30 seconds) for this request only.",permission);permissionField.className="opt";
    const status=el("p","Loading your private note…","memory-status");status.setAttribute("role","status");
    const transcript=el("details","","private-note-transcript");transcript.hidden=true;
    const raw=el("p");transcript.append(el("summary","Review raw transcript"),raw);
    append(field("Your private note",draft),el("p","Dictate sends only this recording to Sarvam, not your note or private replies. Drafts are not saved automatically. Deleting the recording or withdrawing recording AI consent also clears its private note.","privacy-note"),permissionField,status,transcript);
    const clearDraft=()=>{draft.value="";raw.textContent="";transcript.open=false;transcript.hidden=true;permission.checked=false;};
    const setState=()=>{
      draft.disabled=!loadedNote||busy;permission.disabled=!loadedNote||busy||aiConfigured===false;
      generate.disabled=!loadedNote||busy||!permission.checked||aiConfigured===false;
      save.disabled=!loadedNote||busy||!draft.value.trim()||draft.value.trim()===savedText;
      erase.disabled=!loadedNote||busy||(version===null&&!draft.value);reload.disabled=busy;
    };
    const load=async()=>{
      if(!current())return;busy=true;loadedNote=false;clearDraft();status.textContent="Loading your private note…";setState();
      try{const result=await api(path);if(!current())return;
        version=typeof result.version==="string"?result.version:null;observed=version;
        savedText=typeof result.text==="string"?result.text:"";draft.value=savedText;loadedNote=true;
        status.textContent=aiConfigured===false?"Dictate unavailable here. You can write and save a private note manually.":savedText?"Private note saved on your account.":"Write a note, or choose to create a Dictate draft.";
      }catch(error){if(current())status.textContent=error instanceof Error?error.message:"Private note unavailable. Reload to retry.";}
      finally{busy=false;if(current())setState();}
    };
    const generate=action("Draft with Dictate",async()=>{
      if(!permission.checked||!loadedNote||busy)return;
      if(draft.value.trim()!==savedText&&!confirm("Replace your unsaved draft with Dictate output? Your saved note will not change until you select Save."))return;
      busy=true;permission.checked=false;status.textContent="Preparing your private Dictate draft…";setState();
      try{const result=await api(path+"/dictate",{consent:true,version});if(!current())return;
        version=typeof result.version==="string"?result.version:null;observed=version;
        if((result.status==="ready"||result.status==="degraded")&&typeof result.text==="string"&&result.text.length<=4000){
          draft.value=result.text;raw.textContent=typeof result.transcript==="string"?result.transcript:"";transcript.hidden=!raw.textContent;transcript.open=false;
          status.textContent=result.status==="degraded"?"Dictate could not finish the text. Review and edit the raw transcript before saving.":"Draft ready. Review and edit it before saving; nothing has been saved yet.";
        }else status.textContent=result.status==="empty"?"No speech found. You can write a note manually.":"Dictate unavailable. Your note is unchanged; write it manually or try again later.";
        await refresh();
      }catch(error){if(current())status.textContent=error instanceof Error?error.message:"Dictate unavailable. Your note is unchanged.";}
      finally{busy=false;if(current())setState();}
    },AudioLines,"secondary");
    const save=action("Save private note",async()=>{
      if(!current()||busy)return;busy=true;setState();
      try{const result=await api(path,{version,text:draft.value.trim()});if(!current())return;
        version=result.version;observed=version;savedText=result.text;draft.value=savedText;raw.textContent="";transcript.hidden=true;status.textContent="Private note saved. Only you can read it.";await refresh();message("Private note saved","success");
      }catch(error){if(current())status.textContent=error instanceof Error?error.message:"Couldn't save the note.";}
      finally{busy=false;if(current())setState();}
    },Check,"primary");
    const erase=action("Delete private note",async()=>{
      if(!current()||busy||!confirm("Delete this private note and discard the draft? Earlier provider requests cannot be recalled."))return;busy=true;setState();
      try{await api(path,{version},"DELETE");if(!current())return;version=observed=null;savedText="";clearDraft();status.textContent="Private note deleted.";await refresh();}
      catch(error){if(current())status.textContent=error instanceof Error?error.message:"Couldn't delete the note.";}
      finally{busy=false;if(current())setState();}
    },Trash2,"secondary");
    const reload=action("Reload private note",()=>load(),undefined,"secondary");
    const controls=el("div","","memory-actions");controls.append(generate,save);const secondary=el("div","","memory-actions");secondary.append(erase,reload);append(controls,secondary);
    permission.addEventListener("change",setState);draft.addEventListener("input",setState);
    cleanup=()=>{active=false;clearDraft();savedText="";};
    panelStateRefresh=()=>{
      if(!current())return;const latest=s?.drops.find(d=>d.id===drop.id);
      if(!latest){clearDraft();close(true);message("Recording no longer available");return;}
      if(!busy&&loadedNote&&(latest.consent!==sourceConsent||(latest.private_note_version??null)!==observed)){
        sourceConsent=latest.consent;clearDraft();savedText="";loadedNote=false;setState();status.textContent="The recording or note changed. Reload to continue.";
      }
    };
    setState();void load();return;
  }
  if (title === "My recordings") {
    item("My profile",()=>panel("Profile"),Users);
    if (!s.drops.length) say("No recordings yet.");
    for(const d of s.drops){
      const label=new Date(d.created*1000).toLocaleDateString()+" · "+(d.episode?"On tape":"Queued");
      row(label,"Delete",()=>remove("drops/"+d.id,"Delete this recording, its private note, localized copy and related replies? Downloaded copies cannot be recalled.",title));
      if(!d.episode){
        const enabled=!!d.early_listen_expires&&d.early_listen_expires>serverTime(),card=el("div","","queued-own-actions");
        card.append(el("small",enabled?"Station members can listen early until the cutoff.":"Only you can preview this voice before it airs."));
        const toggle=action(enabled?"Stop early listening":"Allow early listening",async()=>{
          if(!enabled&&!confirm("Let everyone who belongs to this private station listen to your original voice before the next scheduled broadcast? You can stop early listening, but downloaded copies cannot be recalled. This does not enable AI."))return;
          const epoch=sessionEpoch,station=s?.id;
          const result=await api("drops/"+d.id+"/early-listen",{enabled:!enabled});
          if(epoch!==sessionEpoch||s?.id!==station)return;
          const saved=result.enabled?"Early listening enabled":"Early listening stopped";message(saved,"success");
          try{await refresh();}catch{if(epoch===sessionEpoch&&s?.id===station){connection(true);message(saved+". Reconnecting…","success");}return;}
          if(epoch===sessionEpoch&&s?.id===station&&card.isConnected&&dialog.dataset.sheet===title){panel(title);message(saved,"success");}
        },undefined,"secondary");card.append(toggle,action("Preview queued voices",()=>panel("Queued voice drops"),AudioLines,"secondary"));append(card);
      }
      append(action("Private note",()=>{privateNoteId=d.id;panel("Private note");},AudioLines,"secondary private-note-open"));
      append(action("Localize recording",()=>{localizationDropId=d.id;localizationId=undefined;panel("Localized voice");},AudioLines,"secondary private-note-open"));
      if(d.consent===1){
        const card=el("div","","memory-preference");
        card.append(el("strong",d.memory_enabled?"Shared in Memory Finder":"Not shared in Memory Finder"),el("p","Separate author permission for searchable captions and suggested topics. No private replies; you can stop sharing at any time.","privacy-note"));
        card.append(action(d.memory_enabled?"Remove from Memory Finder":"Include in Memory Finder",async()=>{
          if(!d.memory_enabled&&!confirm("Allow Sarvam to process this recording's ready captions for Memory Finder and optional topic suggestions? Family members can search them; you can withdraw this permission later."))return;
          const epoch=sessionEpoch,currentStation=s?.id;
          await api("drops/"+d.id+"/memory",{enabled:!d.memory_enabled});
          await refresh();if(epoch===sessionEpoch&&s?.id===currentStation&&card.isConnected&&dialog.dataset.sheet===title){panel(title);message(d.memory_enabled?"Removed from Memory Finder":"Included in Memory Finder","success");}
        },undefined,"secondary"));
        if(d.memory_enabled){
          const topic=topicSelect(d.memory_category||"uncategorized"),hint=el("p","Your topic is only saved when you select Save topic.","privacy-note");hint.setAttribute("role","status");
          const save=action("Save topic",async()=>{
            const epoch=sessionEpoch,currentStation=s?.id;
            await api("drops/"+d.id+"/memory/topic",{category:topic.value});
            await refresh();if(epoch===sessionEpoch&&s?.id===currentStation&&card.isConnected&&dialog.dataset.sheet===title){panel(title);message("Topic saved","success");}
          },undefined,"secondary");
          const suggest=action("Suggest topic",async()=>{
            const epoch=sessionEpoch,currentStation=s?.id;suggest.disabled=true;hint.textContent="Asking Sarvam Prism…";
            try{const response=await api("drops/"+d.id+"/memory/suggest",{});
              if(epoch!==sessionEpoch||s?.id!==currentStation||!card.isConnected||dialog.dataset.sheet!==title)return;
              if(response.category&&Object.hasOwn(memoryTopics,response.category))topic.value=response.category;
              hint.textContent=response.status==="suggested"?"Suggested: "+(memoryTopics[response.category]||"Uncategorized")+". Review and save when ready.":response.status==="uncertain"?"Not certain. Choose a topic or leave Uncategorized.":"Suggestion unavailable. You can choose your own topic.";
            }catch(error){if(card.isConnected)hint.textContent=error instanceof Error?error.message:"Suggestion unavailable.";}
            finally{suggest.disabled=false;}
          },undefined,"secondary");
          card.append(field("Story topic",topic),hint);const actions=el("div","","memory-actions");actions.append(suggest,save);card.append(actions);
        }
        append(card);
      }
      if(d.consent===1)row(label+" · AI consent given","Withdraw AI consent",async()=>{
        if(!confirm("Withdraw AI consent? Future AI processing stops. Generated captions, host narration, Memory Finder data, the linked private note and any localized copy are removed; the original voice stays. Earlier provider requests cannot be recalled."))return;
        await api("drops/"+d.id+"/withdraw-consent",{}, "POST");await refresh();panel(title);message("AI consent withdrawn","success");
      });
    }
  }
  if(title==="Story coach"){
    const station=s?.id,epoch=sessionEpoch;
    if(!station){panel("Stations");return;}
    let active=true,session:VoiceCoach|undefined,timer:number|undefined;
    const current=()=>active&&epoch===sessionEpoch&&s?.id===station&&dialog.dataset.sheet===title&&!closing;
    audio.pause();dialFoley.silence();
    say("Find the words for your next family voice drop. Talk with a voice coach first, then record your own story separately.");
    if(coachFixture)append(el("p","Offline synthetic test fixture · no live Sarvam conversation.","privacy-note"));
    const available=coachLanguages.filter(isLanguage);
    if(!available.length){append(el("p","The optional Sarvam Story coach isn't configured here. Your normal recorder is always available.","memory-status"),action("Record normally",()=>panel("Record",true),Mic,"primary"));return;}
    const form=el("div","","letter-form"),setup=el("div","","coach-setup"),lang=el("select"),consent=el("input");
    consent.type="checkbox";for(const code of available)lang.add(new Option(languageName(code),code));
    if(s?.lang&&available.includes(s.lang))lang.value=s.lang;
    const consentField=field("I agree to send my live microphone audio to Sarvam Voice Agents for this session.",consent);consentField.className="opt";
    const indicator=el("div","","coach-indicator");indicator.dataset.coachState="idle";
    const symbol=el("span","", "coach-signal");symbol.append(icon(Mic,27));const countdown=el("strong","1:00");
    indicator.append(symbol,countdown);
    const status=el("p","Ready when you are.","memory-status");status.setAttribute("role","status");
    const prompt=el("p","","coach-prompt");prompt.hidden=true;
    const activeLanguage=el("p","","privacy-note");activeLanguage.hidden=true;
    const update=()=>{start.disabled=!current()||!!session||!consent.checked;start.hidden=!!session;setup.hidden=!!session;activeLanguage.hidden=!session;lang.disabled=consent.disabled=!!session;stop.hidden=!session;normal.hidden=!!session;};
    const clear=()=>{if(timer!==undefined)window.clearInterval(timer);timer=undefined;};
    function end(note="Session ended. Record your story whenever you're ready."){
      clear();const existing=session;session=undefined;
      if(stopActiveCoach===interrupt)stopActiveCoach=undefined;
      existing?.stop();if(!current())return;
      consent.checked=false;indicator.dataset.coachState="idle";countdown.textContent="1:00";prompt.hidden=true;prompt.textContent="";status.textContent=note;update();
    }
    function interrupt(){end("Session ended. Microphone is off. Start again explicitly or record normally.");}
    const start=action("Start story coach",async()=>{
      if(!current()||session||!consent.checked||document.hidden)return;
      const selected=lang.value,id=crypto.randomUUID();let begin:number|undefined;
      activeLanguage.textContent=languageName(selected)+" · FREQ does not save this practice session.";countdown.textContent="—:—";
      const running=new VoiceCoach(state=>{
        if(!current()||session!==running)return;
        if(state==="error"||state==="ended"){end(state==="error"?"Live coach unavailable or interrupted. No automatic retry; record normally or start again.":"Session ended. Microphone is off. Record your story whenever you're ready.");return;}
        status.textContent=state==="listening"?"Listening · microphone on":state==="speaking"?"Coach speaking · microphone on":"Connecting to Sarvam…";
        indicator.dataset.coachState=state;
      },text=>{if(current()&&session===running){prompt.textContent=text;prompt.hidden=!text;}});
      session=running;stopActiveCoach=interrupt;status.textContent="Waiting for microphone permission…";indicator.dataset.coachState="connecting";
      timer=window.setInterval(()=>{if(begin!==undefined)countdown.textContent=clock(Math.max(0,60-(performance.now()-begin)/1000));},250);update();
      await running.start(async()=>{
        if(!current()||session!==running)throw new Error("Session ended");
        status.textContent="Connecting to Sarvam…";begin=performance.now();
        return api("voice-coach/session",{station,language:selected,consent:true,request_id:id});
      });
    },Mic,"primary");
    const stop=action("End session",()=>end(),undefined,"primary");
    const normal=action("Record normally",()=>panel("Record",true),Mic,"secondary");
    consent.addEventListener("change",update);
    setup.append(field("Coaching language",lang),el("p","Up to one minute. Sarvam may store call audio and transcripts under its workspace retention policy; FREQ does not save or share this practice conversation. Do not include passwords or other people's private information. Current listed price ₹3.50/minute excluding GST, using server credits. Microphone only after Start.","privacy-note"),consentField);
    form.append(setup,activeLanguage,indicator,status,prompt,start,stop,normal);
    append(form);update();
    const offline=()=>interrupt();window.addEventListener("offline",offline);
    cleanup=()=>{active=false;clear();session?.stop();session=undefined;if(stopActiveCoach===interrupt)stopActiveCoach=undefined;window.removeEventListener("offline",offline);};
    return;
  }
  if (title === "Record" || title === "Reply") {
    audio.pause();
    const p = title === "Reply" ? current() : undefined;
    if (title === "Reply" && !p) return close();
    recorder(
      p,
      Math.max(0, Math.min(audio.currentTime, p?.end || 0) - (p?.start || 0)),
    );
  }
}
function recorder(p: Part | undefined, offset: number,direct?:Person) {
  const privately=!!(p||direct),recipientName=p?.name||direct?.name||"";
  dialFoley.silence();
  const target = p ? "segments/" + p.id + "/replies" : direct ? base()+"/private-voice" : base() + "/drops";
  const info = el("div", "", "record-intro");
  const badge = el("i", privately ? initial(recipientName) : "", "avatar");
  if (!privately) badge.append(icon(Mic, 20));
  const copy = el("div", "", "record-copy");
  copy.append(el("strong",privately?"To "+recipientName:"A voice drop"),
    el("p",privately?(p?"Private reply at "+clock(offset):"Private voice note · up to 60 seconds"):"To "+(s?.name||"your station")+" · up to 60 seconds"));
  info.append(badge, copy);
  const bar = el("div", "", "meter"),
    area = el("div", "", "take");
  bar.setAttribute("aria-hidden", "true");
  bar.dataset.listening = "false";
  const bars = Array.from({ length: 27 }, () => el("i"));
  bar.append(...bars);
  article.append(info, area);
  // One functional recorder housing across ready, recording, and preview states.
  // The level display is driven by actual microphone samples only.
  function faceplate(state: "ready" | "requesting" | "recording" | "preview", elapsed: HTMLElement, control?: HTMLElement) {
    const face = el("div", "", "recorder-face");
    face.dataset.recordState = state;
    const chassis = el("div", "", "recorder-chassis");
    const logo = el("span", "FREQ", "recorder-logo");
    logo.append(el("b", "."));
    chassis.append(logo, el("span", privately ? "PRIVATE • REC-01" : "VOICE • REC-01"));
    for (const c of ["tl", "tr", "bl", "br"])
      face.append(el("i", "", "screw " + c));
    const bezel = el("div", "", "recorder-bezel");
    const screen = el("div", "", "recorder-lcd");
    const status = el("div", "", "recorder-readout");
    status.append(el("span", state === "ready" ? "STANDBY" : state === "requesting" ? "MIC REQUEST" : state === "recording" ? "REC" : "PREVIEW", "recorder-state"), el("span", state === "preview" ? "VOICE" : "60 SEC MAX"));
    screen.append(status, elapsed);
    if (state !== "preview") {
      const scale = el("div", "", "recorder-scale");
      scale.setAttribute("aria-hidden", "true");
      scale.append(el("span", "–∞"), el("span", "–24"), el("span", "–12"), el("span", "0 dB"));
      screen.append(bar, scale);
    }
    bezel.append(screen);
    face.append(chassis, bezel);
    if (control) {
      const well = el("div", "", "recorder-keywell");
      well.append(control);
      face.append(well);
    }
    hardware3D.attach(face, "recorder");
    if(control?.classList.contains("mechanical-key"))physicalKey(face,control,"key");
    return face;
  }
  let active = true,
    preview = "",
    previewPlayer:HTMLAudioElement|undefined,
    stream: MediaStream | undefined,
    m: MediaRecorder | undefined,
    ctx: AudioContext | undefined,
    timer = 0;
  let requestGeneration=0, requesting=false;
  function release() {
    // A late permission result from a closed sheet must not clear a new
    // recorder's lifecycle callback or the new recorder's red indicator.
    if(stopActiveRecording===interrupt){
      stopActiveRecording=undefined;
      root.dataset.recording="false";
      hardware3D.recording(ui("case"),false);
      button("record").setAttribute("aria-pressed","false");
    }
    clearInterval(timer);
    stream?.getTracks().forEach(t=>{t.onended=null;t.onmute=null;t.stop();});
    stream=undefined;
    void ctx?.close().catch(()=>{});
    ctx=undefined;
  }
  function stop() {
    if(m && m.state!=="inactive")m.stop();
    // Release capture synchronously; onstop still delivers the final buffered
    // preview, but a suspended web process cannot keep live microphone tracks.
    release();
  }
  function interrupt(){
    if(requesting){
      requesting=false;++requestGeneration;release();
      if(active){reset();message("Microphone request interrupted. Tap Record to retry.");}
    }else stop();
  }
  function disposePreview(){
    if(previewPlayer){previewPlayer.pause();previewPlayer.removeAttribute("src");previewPlayer.load();previewPlayer=undefined;}
    if(preview)URL.revokeObjectURL(preview);preview="";
  }
  cleanup = () => {
    active = false;requesting=false;++requestGeneration;
    stop();disposePreview();
  };
  function captureFace(state:"ready"|"requesting"|"recording",clockNode:HTMLElement,control:HTMLElement,copy:string,tail:HTMLElement){
    const current=area.querySelector<HTMLElement>(".recorder-face");
    if(!current||current.dataset.recordState==="preview"){
      const face=faceplate(state,clockNode,control);
      const status=el("p",copy,"record-status");status.setAttribute("aria-live","polite");
      const extra=el("div","","record-tail");extra.append(tail);
      area.replaceChildren(face,status,extra);
    }else{
      current.dataset.recordState=state;
      current.querySelector(".recorder-state")!.textContent=state==="ready"?"STANDBY":state==="requesting"?"MIC REQUEST":"REC";
      current.querySelector(".record-clock")!.replaceWith(clockNode);
      const well=current.querySelector<HTMLElement>(".recorder-keywell")!;
      const keyboardFocus=well.querySelector("button")?.matches(":focus-visible")===true;
      well.replaceChildren(control);
      physicalKey(current,control,"key");
      if(keyboardFocus)control.focus({preventScroll:true});
      area.querySelector(".record-status")!.textContent=copy;
      area.querySelector(".record-tail")!.replaceChildren(tail);
    }
  }
  function reset() {
    disposePreview();
    bar.dataset.listening = "false";
    for (const b of bars) b.style.height = "4px";
    const tail=privately?el("p","Only you and "+recipientName+" can hear this recording. It is not processed by AI.","privacy-note"):
      el("div","","record-mode-actions");
    if(!privately){tail.append(action("Story coach",()=>panel("Story coach"),AudioLines,"secondary"));if(s?.members.some(m=>m.id!==data.id))tail.append(action("Private voice note",()=>{privateRecipientId=undefined;panel("Private voice note");},Mic,"secondary"));}
    captureFace("ready",el("div","0:00","record-clock"),action("Start recording",start,Mic,"mechanical-key"),"Ready when you are.",tail);
    if(dialog.open)dialog.scrollTop=0;
  }
  function cancelRequest(){
    if(!requesting)return;
    requesting=false;++requestGeneration;release();
    if(active){reset();area.querySelector(".record-status")!.textContent="Microphone canceled. Nothing recorded."; }
  }
  async function start() {
    if(!active||requesting||document.hidden)return;
    if(notice.parentElement===article){noticeMotion?.cancel();notice.remove();notice.textContent="";clearTimeout(timer);}
    const generation=++requestGeneration;
    requesting=true;stopActiveRecording=interrupt;
    captureFace("requesting",el("div","0:00","record-clock"),
      action("Cancel",cancelRequest,X,"mechanical-key"),"Waiting for microphone…",
      el("p","Nothing is captured until you allow microphone access.","privacy-note"));
    try {
      const granted=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!active||generation!==requestGeneration||document.hidden){
        granted.getTracks().forEach(t=>t.stop());
        if(active&&generation===requestGeneration)interrupt();
        return;
      }
      requesting=false;stream=granted;
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ].find((x) => MediaRecorder.isTypeSupported(x));
      const rec = (m = new MediaRecorder(stream, mimeType ? { mimeType } : {}));
      ctx = new AudioContext();
      const a = ctx.createAnalyser(),
        buf = new Uint8Array(256);
      ctx.createMediaStreamSource(stream).connect(a);
      const chunks: Blob[] = [], peaks:number[]=[];
      let startedAt = 0, keyboardPreview=false;
      rec.ondataavailable=(e)=>chunks.push(e.data);
      rec.onerror=()=>{
        rec.onstop=null;stop();release();
        if(active){reset();message("Recording interrupted. Please retry.");}
      };
      stream.getAudioTracks().forEach(track=>{
        track.onended=track.onmute=()=>{if(active)interrupt();};
      });
      rec.onstop = () => {
        release();
        if (!active) return;
        const blob = new Blob(chunks, {
          type: rec.mimeType || chunks[0]?.type,
        });
        if (!blob.size) {
          reset();
          message("Recording interrupted. Please retry.");
          return;
        }
        const player = el("audio");previewPlayer=player;
        player.preload="metadata";player.hidden=true;
        player.src = preview = URL.createObjectURL(blob);
        const sampleSeconds=Math.max(.1,(performance.now()-startedAt)/1000);
        const transport=el("div","","recording-preview-player");
        transport.setAttribute("role","group");transport.setAttribute("aria-label","Recording playback preview");
        const readout=el("div","","preview-readout"),times=el("div","","preview-times"),now=el("span","0:00"),total=el("span",clock(sampleSeconds));
        times.append(now,total);
        const track=el("div","","preview-wave-track"),wave=el("div","","preview-wave");wave.setAttribute("aria-hidden","true");
        // Time-binned microphone peaks captured during this exact recording,
        // never decorative or generated waveform values.
        const ticks=Array.from({length:28},(_,i)=>{
          const from=Math.floor(i*peaks.length/28),to=Math.max(from+1,Math.floor((i+1)*peaks.length/28));
          const value=Math.max(0,...peaks.slice(from,to));
          const bar=el("i");bar.style.height=(3+Math.min(17,value/128*30))+"px";wave.append(bar);return bar;
        });
        const seek=el("input","","preview-seek");seek.type="range";seek.min="0";seek.max=String(sampleSeconds);seek.step=".01";seek.value="0";seek.disabled=true;seek.setAttribute("aria-label","Seek recording preview");
        const toggle=action("",async()=>{
          if(player.paused){audio.pause();try{await player.play();}catch{message("Could not play this preview. Retry or discard.","error");}}
          else player.pause();
        },Play,"preview-play");
        toggle.setAttribute("aria-label","Play recording preview");toggle.setAttribute("aria-pressed","false");
        const length=()=>Number.isFinite(player.duration)&&player.duration>0?player.duration:sampleSeconds;
        const sync=()=>{
          if(!active||previewPlayer!==player)return;
          const end=length(),position=Math.min(end,Math.max(0,player.currentTime||0)),playing=!player.paused;
          now.textContent=clock(position);total.textContent=clock(end);
          seek.max=String(end);seek.value=String(position);seek.disabled=player.readyState<1||toggle.disabled;
          seek.setAttribute("aria-valuetext",clock(position)+" of "+clock(end));
          for(let i=0;i<ticks.length;i++)ticks[i].classList.toggle("played",(i+.5)/ticks.length<=position/end);
          const isPressed=toggle.getAttribute("aria-pressed")===String(playing);
          if(!isPressed){toggle.replaceChildren(icon(playing?Pause:Play,20));toggle.setAttribute("aria-pressed",String(playing));toggle.setAttribute("aria-label",playing?"Pause recording preview":"Play recording preview");}
        };
        for(const event of ["loadedmetadata","durationchange","timeupdate","play","pause","ended","seeked"])player.addEventListener(event,sync);
        seek.oninput=()=>{try{player.currentTime=Number(seek.value);sync();}catch{message("Preview is still loading. Try again.");}};
        player.addEventListener("error",()=>{if(active&&previewPlayer===player){seek.disabled=true;message("Preview unavailable. Discard to record again.","error");}});
        track.append(wave,seek);readout.append(times,track);transport.append(readout,toggle,player);
        const id = crypto.randomUUID(),
          lang = language(s?.lang||"en-IN"),
          consent = el("input"), memoryOptIn=el("input"),earlyListen=el("input");
        memoryOptIn.type="checkbox";memoryOptIn.disabled=true;earlyListen.type="checkbox";earlyListen.checked=false;
        consent.type = "checkbox";
        consent.addEventListener("change",()=>{memoryOptIn.disabled=!consent.checked||aiConfigured===false;if(memoryOptIn.disabled)memoryOptIn.checked=false;});
        consent.disabled=aiConfigured===false;
        const recorded = clock(sampleSeconds);
        area.replaceChildren(
          faceplate("preview", el("div", recorded, "record-clock"), transport),
          el("p", "Recording preview · not shared yet", "record-status"));
        if (!privately) {
          const option = field(
            "Allow Sarvam to process this recording for captions, translations and host narration.",
            consent,
          );
          option.className = "opt";
          const memoryOption=field("Include this recording in Memory Finder. Its captions may be sent to Sarvam for meaning search and optional topic suggestions.",memoryOptIn);memoryOption.className="opt";
          const listenOption=field("Let station members listen before the next scheduled broadcast. You can stop early listening in My recordings.",earlyListen);listenOption.className="opt";
          area.append(field("Spoken language", lang),listenOption,option,memoryOption);
          if(aiConfigured===false)area.append(el("p","AI processing is not configured on this server. Your original voice can still be shared.","privacy-note"));
        }
        const uploadStatus=el("p","","record-upload-feedback");uploadStatus.hidden=true;uploadStatus.setAttribute("aria-live","polite");
        const buttons = el("div", "", "record-actions"),
          discard = action("Discard", reset, Trash2, "secondary");
        const send = action(
          privately ? "Send privately" : "Share with station",
          async () => {
            const f = form("request_id", id);
            f.set("audio", blob, "recording");
            if (p) f.set("offset", String(offset));
            else if(direct)f.set("recipient",direct.id);
            else {
              f.set("lang", lang.value);
              f.set("consent",String(consent.checked&&aiConfigured!==false));
              f.set("memory_opt_in",String(memoryOptIn.checked&&consent.checked&&aiConfigured!==false));f.set("early_listen",String(earlyListen.checked));
            }
            send.disabled=discard.disabled=true;player.pause();toggle.disabled=true;seek.disabled=true;
            lang.disabled=consent.disabled=memoryOptIn.disabled=earlyListen.disabled=true;
            uploadStatus.hidden=false;delete uploadStatus.dataset.error;uploadStatus.removeAttribute("role");
            uploadStatus.textContent=privately?"Sending your private voice…":"Sharing your recording…";
            const label=privately?"Send privately":"Share with station";
            send.replaceChildren(icon(Send,16),privately?"Sending…":"Sharing…");
            try {
              const epoch=sessionEpoch;
              const uploaded=await api(target,f);
              if(epoch!==sessionEpoch||!active)return;
              // The upload has a confirmed receipt. A later state-refresh
              // failure must not pretend the share failed or invite re-upload.
              close();
              const saved=direct?"Private voice sent to "+recipientName:p?"Private reply sent":"Recording queued for the next broadcast";
              message(saved,"success");
              try{await refresh();if(!privately&&epoch===sessionEpoch&&s?.drops.some(d=>d.id===uploaded&&d.early_listen_expires&&d.early_listen_expires>serverTime()))message(saved+" · early listening enabled","success");}
              catch{if(epoch===sessionEpoch){connection(true);message(saved+". Reconnecting…","success");}}
            } catch(error){
              if(active&&uploadStatus.isConnected){
                uploadStatus.dataset.error="true";uploadStatus.setAttribute("role","alert");
                uploadStatus.textContent=(error instanceof Error?error.message:"Could not share.")+" Your preview is still here; retry the same request when ready.";
              }
            } finally {
              send.disabled=discard.disabled=false;toggle.disabled=false;sync();
              lang.disabled=false;consent.disabled=aiConfigured===false;earlyListen.disabled=false;
              memoryOptIn.disabled=!consent.checked||aiConfigured===false;
              send.replaceChildren(icon(Send,16),label);
            }
          },
          Send,
          "primary",
        );
        buttons.append(discard, send);
        const footer=el("div","","record-preview-footer");footer.append(uploadStatus,buttons);
        area.append(el("p", privately
          ? "Only you and "+recipientName+" can hear this. It never enters a broadcast or AI processing."
          : "Only members of "+(s?.name||"your station")+" can listen. Nothing uploads until you share; AI processing is optional.", "privacy-note"),footer);
        sync();if(keyboardPreview)toggle.focus({preventScroll:true});
      };
      const end = action("Stop",()=>{
        keyboardPreview=end.matches(":focus-visible");
        end.disabled=true;end.replaceChildren(icon(Square,16),"Preparing preview…");
        const status=area.querySelector(".record-status");if(status)status.textContent="Microphone off · preparing preview…";
        stop();
      },Square,"mechanical-key"),elapsed=el("div","0:00","record-clock");
      startedAt = performance.now();
      rec.start();
      stopActiveRecording=interrupt;
      root.dataset.recording="true";
      hardware3D.recording(ui("case"),true);
      button("record").setAttribute("aria-pressed","true");
      bar.dataset.listening = "true";
      captureFace("recording",elapsed,end,"Recording · 60 second limit",
        el("p",privately?"Only you and the recipient can hear this after you send it.":"Microphone on. Nothing uploads until you share.","privacy-note"));
      const begin = performance.now();
      timer = window.setInterval(() => {
        const t = (performance.now() - begin) / 1000;
        elapsed.textContent = clock(t);
        a.getByteTimeDomainData(buf);
        let sampledPeak=0;
        for (let i = 0; i < bars.length; i++) {
          let peak = 0;
          const left = Math.floor(i * buf.length / bars.length);
          const right = Math.floor((i + 1) * buf.length / bars.length);
          for (let j = left; j < right; j++) peak = Math.max(peak, Math.abs(buf[j] - 128));
          bars[i].style.height = Math.min(46, 4 + peak * 0.9) + "px";
          sampledPeak=Math.max(sampledPeak,peak);
        }
        if(peaks.length<1050)peaks.push(sampledPeak);
        if (t >= 59.8) stop();
      }, 60);
    } catch {
      if(!active||generation!==requestGeneration)return;
      requesting=false;release();
      reset();
      message("Allow microphone access on HTTPS or localhost, then retry.");
    }
  }
  reset();
}
// Account presentation is independent of the radio's hardware surface. Only an
// authorized, successfully loaded state ever reveals the private station.
type SessionView = "boot"|"intro"|"signin"|"email-sent"|"start"|"join"|"create"|"guide"|"error"|"ready"|"demo";
const sessionShell=ui("session-shell");
let shellCleanup:()=>void=()=>{}, shellAnimation:Animation|undefined;
let shellSeq=0, lastResumeWrite=0, resumeInviteError="";
let signInEmail="", resendAfter=0;
const connectionBanner=el("div","","connection-banner");
connectionBanner.setAttribute("role","status");connectionBanner.hidden=true;
root.insertBefore(connectionBanner,ui("header"));
if(reviewerPreview){
  const banner=el("aside","","reviewer-preview-banner");banner.setAttribute("aria-label","Read-only sample station");
  const copy=el("div");copy.append(el("strong","Sample station"),el("small","Fictional voices · no sign-in or AI calls"));
  const exit=el("a","Exit sample","reviewer-exit");exit.href="/";
  banner.append(copy,exit);root.insertBefore(banner,ui("header"));
}
function connection(offline:boolean){
  connectionBanner.hidden=!offline;
  connectionBanner.textContent=offline?"Connection lost. Reconnecting…":"";
}
function shell(view:SessionView,title:string,description="",eyebrow="",focus=true){
  if(activeGuide)stopGuide();
  shellCleanup();shellCleanup=()=>{};
  shellAnimation?.cancel();const seq=++shellSeq;
  root.dataset.session=view;
  root.inert=false;
  const frame=el("section","","session-frame");
  frame.dataset.layout=view==="intro"?"intro":view==="signin"||view==="demo"||view==="start"||view==="guide"?"story":view==="create"||view==="join"||view==="email-sent"?"form":"simple";
  const top=el("div","","session-brand-row");
  top.append(brandMark(),el("span","PRIVATE FAMILY RADIO","session-brand-label"));
  const content=el("div","","session-content"), copy=el("div","","session-copy");
  const heading=el("h1",title);
  heading.tabIndex=-1;heading.id="session-heading";heading.className="session-heading";
  if(eyebrow)copy.append(el("div",eyebrow,"session-eyebrow"));
  copy.append(heading);
  if(description)copy.append(el("p",description));
  content.append(copy);
  const foot=el("div","","session-foot");
  foot.append(icon(Radio,16),el("span","Private by design. Only invited family members can listen."));
  frame.append(top,content,foot);
  frame.setAttribute("aria-labelledby","session-heading");
  sessionShell.replaceChildren(frame);
  if(view!=="boot" && !reducedMotion()) {
    shellAnimation=content.animate([{opacity:0,transform:"translateY(7px)"},{opacity:1,transform:"translateY(0)"}],{duration:285,easing:"cubic-bezier(.2,.78,.26,1)",fill:"none"});
  }
  if(focus && view!=="boot") requestAnimationFrame(()=>{if(seq===shellSeq&&heading.isConnected)heading.focus({preventScroll:true});});
  window.scrollTo({top:0,behavior:"auto"});
  return {content,foot,frame,heading,copy,top,seq};
}
const storySteps=[
  {title:"The little things.",description:"A minute of your day can mean the world to someone you love.",label:"01 · VOICE DROPS"},
  {title:"One family. One frequency.",description:"All the little updates become a daily show, wherever life takes you.",label:"02 · DAILY RADIO"},
  {title:"Keep it close.",description:"Reply privately, and save the stories you’ll want to hear again.",label:"03 · YOUR MEMORIES"}
] as const;
// Three original cloud-like speech silhouettes, composed as illustration only.
// DOM text stays readable and the portrait assets are the existing fictional voices.
const bubbleShapes=[
  "M39 13 C53 -1 78 0 92 13 C109 2 135 4 149 16 C169 5 193 11 205 27 C232 23 246 42 238 60 C250 78 236 97 219 100 C218 120 189 128 172 115 C154 130 131 124 116 115 C97 128 75 123 65 111 C43 123 22 110 23 92 C3 83 0 63 15 48 C8 28 24 13 39 13Z",
  "M37 22 C54 3 79 2 96 14 C113 1 141 2 156 17 C180 4 202 13 211 31 C234 27 247 42 238 62 C250 80 236 100 214 101 C207 122 181 128 164 116 C143 130 122 122 110 112 C91 127 67 119 56 109 C33 121 12 106 16 88 C-1 76 1 54 19 45 C15 31 23 23 37 22Z",
  "M39 14 C54 0 78 4 92 16 C110 3 133 5 148 18 C169 6 193 13 202 30 C226 22 246 40 238 61 C249 77 237 98 218 102 C211 122 184 128 168 116 C150 127 128 126 113 114 C97 127 73 123 59 111 C37 121 18 110 21 92 C3 85 -2 65 15 48 C6 29 24 13 39 14Z",
] as const;
function storyPortrait(n:number){
  const holder=el("span","","story-portrait");holder.append(demoPortrait(n));holder.setAttribute("aria-hidden","true");return holder;
}
function voiceBubble(index:number,portrait:number,quote:string,seconds:string){
  const bubble=el("div","","story-note voice-bubble voice-bubble-"+index);
  const shape=document.createElementNS("http://www.w3.org/2000/svg","svg");
  shape.setAttribute("class","voice-bubble-shape");shape.setAttribute("viewBox","0 0 246 130");shape.setAttribute("preserveAspectRatio","none");
  const path=document.createElementNS("http://www.w3.org/2000/svg","path");path.setAttribute("d",bubbleShapes[index]);path.setAttribute("fill","currentColor");shape.append(path);
  const copy=el("div","","voice-bubble-copy");copy.append(el("span",quote,"voice-bubble-quote"));
  const time=el("span","","voice-bubble-time");time.append(icon(AudioLines,13),el("span",seconds));copy.append(time);
  bubble.append(shape,copy,storyPortrait(portrait));return bubble;
}
const voiceStories=[
  [{portrait:1,quote:"Just made your favourite dinner.",time:"0:14"},
   {portrait:2,quote:"When you get home, tell us how your day went.",time:"0:22"},
   {portrait:3,quote:"I’ll listen after work. Miss you!",time:"0:09"}],
  [{portrait:2,quote:"Guess what happened today!",time:"0:21"},
   {portrait:1,quote:"A little news from each of us, together tonight.",time:"0:16"},
   {portrait:3,quote:"Our family show, every evening.",time:"0:12"}],
  [{portrait:1,quote:"I still remember that story you told me.",time:"0:12"},
   {portrait:3,quote:"That made my day. Sending you a quiet reply.",time:"0:08"},
   {portrait:2,quote:"Keep this one to listen again.",time:"0:15"}]
] as const;
function storyArt(step:number,compact=false){
  const art=el("div","","story-art bubble-art"+(compact?" story-compact":""));
  // No imitation of a live inbox: fictional examples, never user data.
  art.setAttribute("aria-hidden","true");
  voiceStories[step].slice(0,compact?2:3).forEach((note,i)=>art.append(voiceBubble(i,note.portrait,note.quote,note.time)));
  return art;
}
function attachStorySwipe(art:HTMLElement,onAdvance:(direction:number)=>void){
  let pointer:number|undefined, x=0,y=0,dx=0,locked=false;
  function reset(){
    const current=art.style.transform;art.style.removeProperty("transform");
    if(current&&!reducedMotion())art.animate([{transform:current},{transform:"translateX(0)"}],{duration:180,easing:"cubic-bezier(.2,.78,.26,1)"});
  }
  art.onpointerdown=e=>{if(e.button!==0||pointer!==undefined)return;pointer=e.pointerId;x=e.clientX;y=e.clientY;dx=0;locked=false;art.setPointerCapture(e.pointerId);};
  art.onpointermove=e=>{if(e.pointerId!==pointer)return;const xx=e.clientX-x,yy=e.clientY-y;
    if(!locked&&Math.abs(xx)>12&&Math.abs(xx)>Math.abs(yy))locked=true;
    if(locked){dx=xx;art.style.transform="translateX("+Math.max(-100,Math.min(100,dx))+"px)";}
  };
  const end=(e:PointerEvent,cancel=false)=>{if(e.pointerId!==pointer)return;pointer=undefined;reset();if(!cancel&&locked&&Math.abs(dx)>48)onAdvance(dx<0?1:-1);};
  art.onpointerup=e=>end(e);art.onpointercancel=e=>end(e,true);art.onlostpointercapture=e=>end(e,true);
}
function finishIntro(){
  try{appStorage.setItem("freqIntroSeen","1");}catch{}
  showWelcome();
}
function showIntro(index=0){
  index=Math.min(storySteps.length-1,Math.max(0,index));const step=storySteps[index];
  const {content,foot,frame,copy,top,heading}=shell("intro",step.title,step.description);
  const accent=["little things.","One frequency.","close."][index];
  heading.replaceChildren(document.createTextNode(step.title.slice(0,-accent.length)),el("span",accent,"intro-accent"));
  frame.dataset.step=String(index);
  foot.remove();
  const brand=el("div","","intro-brand");
  if(index){
    const back=action("",()=>showIntro(index-1),ChevronLeft,"intro-back");back.ariaLabel="Previous step";brand.append(back);
  }
  brand.append(brandMark());
  const skip=action("Skip",()=>finishIntro(),undefined,"intro-skip");top.replaceChildren(brand,skip);
  const art=storyArt(index);content.insertBefore(art,copy);
  art.style.touchAction="pan-y";
  attachStorySwipe(art,dir=>{if(index+dir>=0&&index+dir<storySteps.length)showIntro(index+dir);});
  const footer=el("div","","intro-footer");
  const dots=el("div","","intro-progress");dots.setAttribute("aria-label","Introduction progress");
  storySteps.forEach((_,n)=>{
    const dot=action("",()=>showIntro(n),undefined,"intro-dot");dot.ariaLabel="Go to step "+(n+1);
    if(n===index)dot.setAttribute("aria-current","step");
    dots.append(dot);
  });
  const cta=action(index===storySteps.length-1?"Get started":"Next",()=>index===storySteps.length-1?finishIntro():showIntro(index+1),undefined,"primary story-cta");
  cta.append(icon(ChevronRight,20));
  footer.append(dots,el("p","A private station, just for your family.","intro-privacy"),cta);
  if(mayOfferSample())footer.append(sampleEntry());
  content.append(footer);
}
function showSignedOut(){
  let seen=false;try{seen=appStorage.getItem("freqIntroSeen")==="1";}catch{}
  if(storedInvite()||seen)showWelcome();else showIntro();
}
let activeGuide:GuidedTour|undefined,guideLaunch=0;
const guideMemory=new Map<string,GuideProgress>();
function stopGuide(){
  ++guideLaunch;activeGuide?.finish("interrupted",false);activeGuide=undefined;
}
function tourSteps():GuideStep[]{
  return [
    {target:ui("record"),title:"Make a voice drop",copy:reviewerPreview?"In your private station, record up to 60s and review before sharing. This sample never opens the mic.":"After the tour, record up to 60s and preview your voice before sharing."},
    {target:ui("dial"),title:"Tune your radio",copy:"Turn to tune between stations. Tap the dial to create or join one.",round:true},
    {target:ui("play"),title:"Listen to your family",copy:ep?"Play or pause your family’s broadcast. Host and captions vary by episode.":"Listen here once your first cassette is ready. Record to get started."},
    {target:ui("door"),title:"Revisit a cassette",copy:"Open your cassette archive and replay an earlier broadcast."},
    {target:ui("inbox"),title:"Keep replies private",copy:"Reply to a moment. Only the sender and recipient can hear it."},
    {target:ui("members"),title:"Your family station",copy:owner?"See who’s here and invite family with a private, expiring link.":"See who’s here; use the dial to join another family station.",round:true}
  ];
}
async function launchGuide(mode:"fresh"|"resume"|"manual"){
  if(!s||!data.id||root.dataset.session!=="ready"||activeGuide)return;
  const launch=++guideLaunch,epoch=sessionEpoch,identity=data.id,station=s.id,scope=auth?"hosted":"demo";
  const memoryId=scope+":"+identity;
  const key=await guideScopeKey(scope,identity);
  const valid=()=>launch===guideLaunch&&epoch===sessionEpoch&&data.id===identity&&s?.id===station&&root.dataset.session==="ready";
  if(!valid())return;
  let marker=guideMemory.get(memoryId);
  try{if(key)marker=parseGuideProgress(appStorage.getItem(key))||marker;}catch{}
  if(mode==="resume"&&marker?.kind!=="pending")return;
  if(mode==="fresh"&&(marker?.kind==="done"||marker?.kind==="skipped"))return;
  const start=mode==="manual"?0:marker?.kind==="pending"?marker.step:0;
  const save=(p:GuideProgress)=>{
    if(epoch!==sessionEpoch||data.id!==identity)return;
    guideMemory.set(memoryId,p);
    try{if(key)appStorage.setItem(key,serializeGuideProgress(p));}catch{}
  };
  // If the listener opened another sheet during sign-in, do not interrupt it.
  // Pending progress can resume on the next ready view/reload.
  save({kind:"pending",step:start});
  if(dialog.open||!valid())return;
  const restore=mode==="manual"&&opener?.isConnected?opener:ui("record");
  const tour=new GuidedTour(tourSteps(),step=>save({kind:"pending",step}),result=>{
    if(activeGuide===tour)activeGuide=undefined;
    if(result!=="interrupted")save({kind:result});
  },restore,root);
  activeGuide=tour;
  if(!tour.start(start)&&activeGuide===tour)activeGuide=undefined;
}
function showAccountTour(){
  if(!s)return;
  persistResume(true);audio.pause();cancelPendingPlayback();close(true);setView("radio");
  window.scrollTo({top:0,behavior:"auto"});
  void launchGuide("manual");
}
function addShellBack(top:HTMLElement,go:()=>void){
  const brand=el("div","","intro-brand");
  const back=action("",go,ChevronLeft,"intro-back");back.ariaLabel="Back";
  brand.append(back,brandMark());top.replaceChildren(brand,el("span","PRIVATE FAMILY RADIO","session-brand-label"));
}
function shellActions(target:HTMLElement){
  const group=el("div","","session-actions");target.append(group);return group;
}
function feedback(target:HTMLElement){
  const n=el("div","","session-feedback");n.setAttribute("role","alert");target.append(n);return n;
}
function authError(error:unknown){
  const status=(error as {status?:number})?.status;
  if(status===429)return "Too many attempts. Give it a moment, then try again.";
  if(status===400||status===422||status===403)return "That link or code couldn't be verified. Check the details and try again.";
  return "Couldn't connect securely. Check your connection and try again.";
}
function sessionForm(target:HTMLElement,fields:HTMLElement[],label:string,submit:()=>Promise<void>,secondary?:HTMLElement){
  const node=el("form","","session-form");
  for(const f of fields)node.append(f);
  const err=feedback(node);
  const actions=el("div","","session-fields"),go=el("button",label,"primary story-cta");go.type="submit";
  const labelButton=(copy:string)=>go.replaceChildren(el("span",copy),icon(ChevronRight,19));
  labelButton(label);actions.append(go);if(secondary) actions.append(secondary);node.append(actions);
  let waiting=false;
  node.onsubmit=async ev=>{
    ev.preventDefault();if(waiting||!node.reportValidity())return;
    waiting=true;go.disabled=true;labelButton("Please wait…");node.setAttribute("aria-busy","true");err.textContent="";
    try{await submit();}
    catch(error){if(node.isConnected)err.textContent=error instanceof ApiError?error.message:authError(error);}
    finally{waiting=false;go.disabled=false;labelButton(label);node.removeAttribute("aria-busy");}
  };
  target.append(node);return {node,err,go};
}
function storedInvite(){
  try {return inviteCode(appStorage.getItem("invite")||"");}catch{return "";}
}
function inviteCode(value:string){
  let raw=value.trim();
  if(!raw)return "";
  if(raw.includes("://")){
    try{const url=new URL(raw);if(url.origin!==location.origin||url.username||url.password)return "";
      raw=new URLSearchParams(url.hash.slice(1)).get("invite")||"";
    }catch{return "";}
  }
  return /^[A-Za-z0-9_-]{16,128}$/.test(raw)?raw:"";
}
function showBoot(){
  if(root.dataset.session==="boot"&&sessionShell.querySelector('[data-ui="boot-wordmark"]'))return;
  shell("boot","Connecting…","", "",false);
}
function sampleEntry(){
  const link=el("a","Listen to a sample station","reviewer-sample-entry");link.href="/?demo=sample";
  link.setAttribute("aria-label","Listen to a sample station — no sign-in");return link;
}
function mayOfferSample(){return !reviewerPreview&&!storedInvite()&&!location.hash&&!location.search;}
function showFailure(detail="Check your connection and try again."){
  const {content,copy}=shell("error","You’re off the air.",detail,"Unable to connect");
  const loss=el("div","","editorial-notice offline-art");loss.append(icon(Radio,28),el("strong","NO SIGNAL"),el("span","Let's get you connected."));
  content.insertBefore(loss,copy);
  shellActions(content).append(action("Try again",()=>init(),ChevronRight,"primary"));
  if(mayOfferSample())content.append(sampleEntry());
}
function showWelcome(note=""){
  const invited=Boolean(storedInvite());
  const {content,copy,top}=shell("signin",invited?"Your family is waiting.":"On the same frequency.",
    invited?"Your private invitation is ready. Sign in to join your family.":"The people you love, on one private frequency.","Welcome to FREQ.");
  content.insertBefore(storyArt(invited?2:0,true),copy);
  if(!invited){const about=action("How it works",()=>showIntro(),undefined,"intro-skip");top.replaceChildren(brandMark(),about);}
  const email=input(signInEmail,"email");email.name="email";email.autocomplete="email";email.placeholder="you@example.com";email.spellcheck=false;
  const fields=sessionForm(content,[field("Email address",email)],"Send sign-in code",async()=>{
    signInEmail=email.value.trim();
    if(!auth)throw new Error("Unavailable");
    const currentSeq=shellSeq;
    const {error}=await auth.auth.signInWithOtp({email:signInEmail,options:{emailRedirectTo:location.origin,shouldCreateUser:true}});
    if(error)throw error;
    if(currentSeq!==shellSeq)return;
    resendAfter=Date.now()+30000;showEmailSent();
  });
  if(note)fields.err.textContent=note;
  content.append(el("p","New here? Verify your email to get started.","session-link-line"));
  if(!invited&&mayOfferSample())content.append(sampleEntry());
}
function showEmailSent(){
  const {content,copy,top}=shell("email-sent","Check your inbox.","Copy the one-time code from your email and enter it here to sign in.","One more step");
  addShellBack(top,()=>showWelcome());
  const receipt=el("div","","editorial-notice receipt-art");
  const badge=el("span","","notice-icon");badge.append(icon(Check,24));
  const info=el("div");info.append(el("strong","Sign-in code sent"),el("small",signInEmail));
  receipt.append(badge,info);content.insertBefore(receipt,copy.nextSibling);
  const token=input("","text");token.required=true;token.placeholder="Enter email code";token.inputMode="numeric";token.enterKeyHint="go";token.autocomplete="one-time-code";token.name="code";token.spellcheck=false;token.pattern="[0-9]{6,10}";token.maxLength=10;
  const verify=sessionForm(content,[field("Verification code",token)],"Verify code",async()=>{
    if(!auth)throw new Error("Unavailable");
    const {data:result,error}=await auth.auth.verifyOtp({email:signInEmail,token:token.value.trim(),type:"email"});
    if(error)throw error;
    if(!result.session)throw new Error("No session");
    await enterAccount(result.session.user.id);
  });
  // Clipboard access is an explicit gesture. Never store, display in a
  // status message, or auto-submit the clipboard contents.
  const group=shellActions(content);
  if(typeof navigator.clipboard?.readText==="function"){
    group.append(action("Paste code",async()=>{
      const currentSeq=shellSeq;
      try{
        const copied=(await navigator.clipboard.readText()).trim();
        if(currentSeq!==shellSeq||!token.isConnected)return;
        if(!/^[0-9]{6,10}$/.test(copied)){
          verify.err.textContent="Copy just the verification code from your email, then try again.";
          token.focus();return;
        }
        token.value=copied;verify.err.textContent="";token.focus();
      }catch{
        if(currentSeq!==shellSeq||!token.isConnected)return;
        verify.err.textContent="Paste is unavailable here. Press and hold the code field to paste, or enter the code.";
        token.focus();
      }
    },undefined,"tertiary"));
  }
  let sending=false;
  const resend=action("Resend code",async()=>{
    if(sending||Date.now()<resendAfter||!auth)return;
    sending=true;resend.disabled=true;verify.err.textContent="";
    try{
      const {error}=await auth.auth.signInWithOtp({email:signInEmail,options:{emailRedirectTo:location.origin,shouldCreateUser:true}});
      if(error)throw error;
      resendAfter=Date.now()+30000;showEmailSent();
    }catch(error){verify.err.textContent=authError(error);}
    finally{sending=false;refreshResend();}
  },undefined,"secondary");
  function refreshResend(){const seconds=Math.max(0,Math.ceil((resendAfter-Date.now())/1000));resend.disabled=sending||seconds>0;resend.textContent=sending?"Sending…":seconds?"Resend in "+seconds+"s":"Resend code";}
  refreshResend();const interval=window.setInterval(refreshResend,1000);shellCleanup=()=>clearInterval(interval);
  group.append(resend,action("Use another email",()=>showWelcome(),undefined,"tertiary"));
}
function showDemoWelcome(){
  const {content,foot,copy}=shell("demo","Tune into something closer.","Explore a sample station with fictional voices. No hosted sign-in required.","Local demo");
  content.insertBefore(storyArt(1,true),copy);
  shellActions(content).append(action("Start demo",async()=>{
    appStorage.removeItem("freqSignedOut");const token=crypto.randomUUID();appStorage.setItem("freqToken",token);await enterAccount("demo:"+token);void launchGuide("fresh");
  },Radio,"primary"));
  foot.replaceChildren(icon(Radio,16),el("span","The demo does not sign into a hosted account."));
}
function showStationStart(){
  const {content,copy}=shell("start","Make it your family’s.","Start a frequency of your own, or join one your family already shares.","Your first station");
  content.insertBefore(storyArt(1,true),copy);
  const group=shellActions(content);
  group.append(action("Create a station",()=>showCreateStation(),Plus,"primary"),
    action(storedInvite()?"Accept invitation":"Join a station",()=>showJoinStation(),UserPlus,"secondary"));
  if(resumeInviteError)feedback(content).textContent=resumeInviteError;
  group.append(action("Sign out",()=>showShellSignout(),undefined,"tertiary"));
}
function showCreateStation(){
  const {content,top}=shell("create","Name your station.","Choose the details for your family’s daily show. You can change them later.","Create station");
  addShellBack(top,()=>showStationStart());
  const display=input(data.name==="Listener"?"":data.name);display.maxLength=32;display.setAttribute("autocomplete","nickname");display.placeholder="Your name";
  const name=input();name.maxLength=36;name.placeholder="e.g. Our Family FM";
  const freq=input("98.3","number");freq.min="88";freq.max="108";freq.step=".1";
  const alarm=input("20:00","time"), lang=language("en-IN");
  const timeZone=timeZoneControl(),zone=timeZone.zone;
  const creationRequest=crypto.randomUUID();
  sessionForm(content,[field("Your display name",display),field("Station name",name),field("FM frequency",freq),field("Daily broadcast",alarm),field("Time zone",zone),timeZone.note,field("Broadcast language",lang)],"Create station",async()=>{
    const currentEpoch=sessionEpoch;
    if(!display.value.trim()||!name.value.trim())throw new ApiError("Enter a display name and station name.",422);
    await api("profile",form("name",display.value.trim()));
    const id=await api("stations",{name:name.value.trim(),freq:Number(freq.value),zone:zone.value,alarm:alarm.value,lang:lang.value,request_id:creationRequest});
    if(currentEpoch!==sessionEpoch)return;
    await finishStation(id);
  });

}
function showJoinStation(){
  const {content,top,copy}=shell("join","Join the family.","Use the private invitation your family shared. Joining never shares a recording automatically.","Join station");
  addShellBack(top,()=>{if(data.stations.length){appStorage.removeItem("invite");resumeInviteError="";revealRadio();}else showStationStart();});
  const ticket=el("div","","editorial-notice join-ticket"),badge=el("span","","notice-icon");badge.append(icon(UserPlus,24));
  const info=el("div");info.append(el("strong","Private invitation"),el("small",storedInvite()?"Invitation received · confirmed when you join":"Join with a link or code"));ticket.append(badge,info);content.insertBefore(ticket,copy.nextSibling);
  const display=input(data.name==="Listener"?"":data.name);display.maxLength=32;display.setAttribute("autocomplete","nickname");display.placeholder="Your name";
  const inv=input(storedInvite());inv.autocomplete="off";inv.spellcheck=false;inv.enterKeyHint="go";inv.placeholder="Invitation link or code";
  const f=sessionForm(content,[field("Your display name",display),field("Invitation",inv)],"Join station",async()=>{
    const code=inviteCode(inv.value);
    if(!code)throw new ApiError("Paste a valid invitation link or code.",422);
    const currentEpoch=sessionEpoch;
    if(!display.value.trim())throw new ApiError("Enter your display name.",422);
    await api("profile",form("name",display.value.trim()));
    const id=await api("invites/redeem",form("token",code));
    if(currentEpoch!==sessionEpoch)return;
    appStorage.removeItem("invite");resumeInviteError="";
    await finishStation(id);
  });
  if(resumeInviteError)f.err.textContent=resumeInviteError;
}
async function finishStation(id:string){
  const first=data.stations.length===0;
  appStorage.setItem("station",sid=id);
  try{await refresh();}
  catch{showFailure("Your station is ready. Reconnect to finish opening it.");return;}
  if(first)showFirstGuide();else revealRadio();
}
function showFirstGuide(){
  revealRadio(false);
  void launchGuide("fresh");
}
function showShellSignout(){
  const {content}=shell("start","Sign out?","Your family’s station and recordings stay with your account.","Account");
  const group=shellActions(content);
  const yes=action("Sign out",async()=>{yes.disabled=true;try{await signOutAccount()}finally{yes.disabled=false;}},undefined,"secondary");
  group.append(yes,action("Keep me signed in",()=>showStationStart(),undefined,"tertiary"));
}
function resumeState(){
  try{
    const r=JSON.parse(appStorage.getItem("freqResume")||"null");
    if(r&&r.account===data.id&&typeof r.station==="string"&&typeof r.episode==="string"&&Number.isFinite(r.position)&&r.position>=0)return r as {account:string,station:string,episode:string,position:number,revision?:number};
  }catch{/* Storage unavailable or invalid. */}
  return undefined;
}
function persistResume(force=false){
  if(shuttingDown||root.dataset.session!=="ready"||!data.id||!s)return;
  if(!force&&Date.now()-lastResumeWrite<3000)return;
  if(ep&&!loaded)return;
  try{
    appStorage.setItem("freqResume",JSON.stringify({account:data.id,station:s.id,episode:ep?.id||"",revision:ep?.revision??0,position:Math.max(0,Math.min(audio.currentTime||0,duration()))}));
    appStorage.setItem("station",s.id);lastResumeWrite=Date.now();
  }catch{/* Private mode storage can be unavailable. */}
}
audio.addEventListener("timeupdate",()=>persistResume());
audio.addEventListener("pause",()=>persistResume(true));
function onBackground(){
  ++mediaInterruptionEpoch;cancelPendingPlayback();
  persistResume(true);pauseActiveRecording();stopActiveCoach?.();stopQueuedPreview?.();stopDirectPreviews?.();audio.pause();
  for(const a of dialog.querySelectorAll("audio"))a.pause();
}
document.addEventListener("visibilitychange",()=>{if(document.hidden){onBackground();stopUpdates();}else resumeUpdates(true);});
window.addEventListener("pagehide",()=>{onBackground();stopUpdates();});
window.addEventListener("pageshow",()=>resumeUpdates(true));
window.addEventListener("focus",()=>resumeUpdates(true));
window.addEventListener("offline",()=>{stopUpdates();stopQueuedPreview?.();stopDirectPreviews?.();if(root.dataset.session==="ready")connection(true);});
window.addEventListener("online",()=>resumeUpdates(true));
window.addEventListener("freq-host-hidden",onBackground);
window.addEventListener("freq-host-background",()=>{hostBackground=true;stopUpdates();});
window.addEventListener("freq-host-active",()=>{hostBackground=false;resumeUpdates(true);});
function revealRadio(resumeGuide=true){
  shellCleanup();shellCleanup=()=>{};shellAnimation?.cancel();++shellSeq;
  sessionShell.replaceChildren();
  root.dataset.session="ready";setView("radio");root.dataset.mode="home";
  connection(false);window.scrollTo({top:0,behavior:"auto"});
  if(!reducedMotion())ui("main").animate([{opacity:0,transform:"translateY(4px)"},{opacity:1,transform:"translateY(0)"}],{duration:280,easing:"cubic-bezier(.2,.78,.26,1)",fill:"none"});
  if(!s)showStationStart();
  else {resumeUpdates(false);if(resumeGuide)void launchGuide("resume");}
}
function clearAccount(){
  stopGuide();guideMemory.clear();stopDirectPreviews?.();memberVoiceId=privateRecipientId=undefined;broadcastIntents.clear();
  ++sessionEpoch;++revision;stopUpdates();accountIdentity="";loadingAccount=undefined;
  root.dataset.session="boot";notice.remove();notice.textContent="";clearTimeout(timer);
  pauseActiveRecording();audio.pause();++mediaLoadGeneration;key="";loaded=false;mediaStatus="idle";pendingSeek=undefined;playRequested=undefined;
  audio.onloadedmetadata=audio.onerror=null;URL.revokeObjectURL(audio.src);audio.removeAttribute("src");audio.load();
  lockedSignIn=false;finishClose(false);
  privateNoteId=undefined;familyLetterId=undefined;familyLetterMode="manual";localizationId=localizationDropId=undefined;data={id:"",name:"",stations:[],replies:[]};clockAnchor=undefined;s=undefined;ep=undefined;sid="";eid="";owner=false;
  if(setupDone)render();
  root.dataset.captions="false";button("cc").setAttribute("aria-pressed","false");
  connection(false);
}
async function signOutAccount(){
  shuttingDown=true;stopUpdates();
  try{
    if(auth){const {error}=await auth.auth.signOut({scope:"local"});if(error)throw new ApiError("Couldn't sign out securely. Try again.",error.status||503);}
    clearAccount();
    for(const k of ["freqToken","station","freqResume","freqCaptionLanguage","invite"])appStorage.removeItem(k);
    preferredCaption="";captionLanguage="en-IN";signInEmail="";resumeInviteError="";
    if(auth)showWelcome();
    else{appStorage.setItem("freqSignedOut","1");showDemoWelcome();}
  }finally{shuttingDown=false;if(accountIdentity)resumeUpdates(true);}
}
let hostBackground=false,realtimeLive=false,channelGeneration=0,channelPending=false,retryStep=0,channelRetry=0;
let activeChannel:{client:SupabaseClient;channel:RealtimeChannel}|undefined;
let channelClose:Promise<unknown>=Promise.resolve();
const canUpdate=()=>!reviewerPreview&&!!accountIdentity&&!shuttingDown&&!hostBackground&&!document.hidden&&navigator.onLine!==false&&root.dataset.session==="ready";
const refreshQueue=new RefreshQueue({now:()=>performance.now(),set:(fn,ms)=>window.setTimeout(fn,ms),clear:id=>window.clearTimeout(id)},canUpdate,async invalidated=>{
  const epoch=sessionEpoch;
  try{await refresh(invalidated,true);if(epoch===sessionEpoch&&canUpdate())connection(false);}
  catch(error){
    if(epoch!==sessionEpoch)return;
    if(error instanceof ApiError&&error.status===401){clearAccount();auth?showWelcome("Your session expired. Sign in again."):showDemoWelcome();}
    else connection(true);
  }
},()=>realtimeLive?(busy()?12000:45000):(busy()?1500:6500));
function detachRealtime(reset=true){
  ++channelGeneration;channelPending=false;window.clearTimeout(channelRetry);channelRetry=0;realtimeLive=false;
  if(reset)retryStep=0;
  const old=activeChannel;activeChannel=undefined;
  if(old)channelClose=channelClose.catch(()=>{}).then(()=>old.client.removeChannel(old.channel)).catch(()=>{});
  root.dataset.realtime=canUpdate()?"polling":"paused";
}
function stopUpdates(){refreshQueue.stop();detachRealtime();root.dataset.realtime="paused";}
function ensureRealtime(){
  if(!canUpdate())return;
  const topic=auth&&realtimeConfigured&&data.id===accountIdentity?privateTopic(data.id):undefined;
  if(!topic||!auth){root.dataset.realtime="polling";return;}
  if(activeChannel||channelPending||channelRetry)return;
  const client=auth,identity=accountIdentity,epoch=sessionEpoch,generation=++channelGeneration;
  channelPending=true;
  const current=()=>generation===channelGeneration&&epoch===sessionEpoch&&auth===client&&accountIdentity===identity&&data.id===identity&&canUpdate();
  const retry=()=>{
    if(!current())return;
    detachRealtime(false);refreshQueue.request(true);
    const delay=Math.min(60000,4000*Math.pow(2,retryStep++));
    channelRetry=window.setTimeout(()=>{channelRetry=0;ensureRealtime();},delay);
  };
  void (async()=>{
    try{
      // Supabase JS attaches the current Auth JWT and handles token renewal;
      // never store a second token, join a public topic, or send client hints.
      await channelClose;if(!current())return;
      const channel=client.channel(topic,{config:{private:true,broadcast:{self:false,ack:false}}});
      activeChannel={client,channel};channelPending=false;
      channel.on("broadcast",{event:"refresh"},message=>{if(current()&&realtimeLive&&isRefreshSignal(message.payload))refreshQueue.request(true);});
      channel.subscribe(status=>{
        if(!current())return;
        if(status==="SUBSCRIBED"){realtimeLive=true;retryStep=0;root.dataset.realtime="live";refreshQueue.request(true);}
        else if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"||status==="CLOSED")retry();
      });
    }catch{retry();}
    finally{if(generation===channelGeneration)channelPending=false;}
  })();
}
function schedulePoll(){if(canUpdate()){ensureRealtime();refreshQueue.request();}}
function resumeUpdates(catchUp:boolean){if(!canUpdate())return;ensureRealtime();refreshQueue.request(catchUp);}
async function enterAccount(identity:string){
  if(shuttingDown)return;
  if(accountIdentity===identity&&loadingAccount)return loadingAccount;
  if(accountIdentity===identity&&data.id&&root.dataset.session==="ready")return;
  clearAccount();accountIdentity=identity;const epoch=sessionEpoch;
  showBoot();
  const task=(async()=>{
    try{
      let result=await api("state") as State;
      if(epoch!==sessionEpoch)return;
      if(auth&&result.id!==identity)throw new ApiError("Your sign-in changed. Please sign in again.",401);
      const before=result.stations.length,invite=storedInvite();
      let joined=false;resumeInviteError="";
      // Hosted invitations are explicit even for an existing member/account.
      // Only the local synthetic demo retains automatic link acceptance.
      if(invite&&!auth){
        try{
          const id=await api("invites/redeem",form("token",invite));
          if(epoch!==sessionEpoch)return;
          appStorage.setItem("station",sid=id);appStorage.removeItem("invite");joined=true;
          result=await api("state") as State;
        }catch(error){
          if(epoch!==sessionEpoch)return;
          resumeInviteError=error instanceof ApiError?error.message:"Could not accept the invitation. Try again when connected.";
          // Keep a transient failure for an explicit retry; revoked links may be replaced.
          if(error instanceof ApiError&&error.status<500)appStorage.removeItem("invite");
        }
      }
      if(epoch!==sessionEpoch)return;
      data=result;recordServerClock(result);
      if(!setupDone){setup();setupDone=true;}
      const saved=resumeState();
      const selected=result.stations.find(st=>st.id===(joined?sid:saved?.station||appStorage.getItem("station")))||result.stations[0];
      sid=selected?.id||"";eid="";
      const savedEpisode=!joined&&saved&&saved.station===sid?selected?.episodes.find(e=>e.id===saved.episode&&e.status==="ready"):undefined;
      if(savedEpisode)eid=savedEpisode.id;
      render(savedEpisode&&saved?.revision===savedEpisode.revision?saved.position:0);
      if(auth&&storedInvite())showJoinStation();
      else if(!result.stations.length){if(storedInvite())showJoinStation();else showStationStart();}
      else if(auth&&joined&&!before)showFirstGuide();
      else {revealRadio();if(resumeInviteError)message(resumeInviteError);}
      schedulePoll();
    }catch(error){
      if(epoch!==sessionEpoch)return;
      accountIdentity="";
      if(error instanceof ApiError&&error.status===401){clearAccount();auth?showWelcome("Your session has expired. Sign in again."):showDemoWelcome();}
      else showFailure("The station couldn’t be loaded. Check your connection and retry.");
    }
  })();
  loadingAccount=task;
  await task;
  if(epoch===sessionEpoch)loadingAccount=undefined;
}
async function init(){
  clearAccount();const epoch=sessionEpoch;showBoot();
  try{
    if(reviewerPreview){
      root.dataset.reviewerPreview="true";aiConfigured=false;
      await enterAccount("sample-listener");return;
    }
    // A mixed invitation or callback must stay on the ordinary account path,
    // including after the SDK removes its hash/authorization code and reloads.
    const currentUrl=new URL(location.href);
    if(currentUrl.searchParams.getAll("demo").includes("sample")){
      currentUrl.searchParams.delete("demo");
      history.replaceState({},"",currentUrl.pathname+currentUrl.search+currentUrl.hash);
    }
    // Invitation fragments contain no identity. Leave Supabase callback
    // fragments/authorization codes untouched; the SDK validates them.
    const hash=new URLSearchParams(location.hash.slice(1));
    if(hash.has("invite")){
      const code=inviteCode(hash.get("invite")||"");
      if(code)appStorage.setItem("invite",code);
      history.replaceState({}, "", location.pathname+location.search);
    }
    const response=await fetch("/config",{cache:"no-store",signal:AbortSignal.timeout(15000)});
    if(!response.ok||!(response.headers.get("content-type")||"").toLowerCase().includes("json"))
      throw new ApiError("The radio server may be waking up. This can take about a minute. Try again shortly.",503);
    const config=await response.json();
    if(epoch!==sessionEpoch)return;
    authSubscription?.unsubscribe();authSubscription=undefined;
    auth?.auth.stopAutoRefresh();
    auth=undefined;
    aiConfigured=typeof config.ai_configured==="boolean"?config.ai_configured:undefined;
    realtimeConfigured=config.realtime_configured===true;
    coachLanguages=Array.isArray(config.voice_coach_languages)?config.voice_coach_languages.filter((code:unknown)=>typeof code==="string"&&isLanguage(code)):[];
    coachFixture=config.voice_coach_fixture===true;
    const local=["127.0.0.1","localhost","[::1]","::1"].includes(location.hostname)&&location.protocol==="http:";
    const mode=config.mode??(config.url?"hosted":local&&!config.key?"demo":undefined);
    if(mode==="hosted"){
      if(typeof config.url!=="string"||typeof config.key!=="string"||!config.key||config.key.startsWith("sb_secret_"))throw new Error("Invalid configuration");
      const endpoint=new URL(config.url);
      if((endpoint.protocol!=="https:"&&!(local&&endpoint.origin===location.origin))||endpoint.username||endpoint.password||endpoint.pathname!=="/"||endpoint.search||endpoint.hash)throw new Error("Invalid configuration");
      auth=createClient(config.url,config.key);
      const instance=auth;
      let initialized=false;
      const {data:listener}=instance.auth.onAuthStateChange((event,session)=>{
        // Supabase callbacks execute under the SDK auth lock. Defer related
        // API calls until after that lock has been released.
        window.setTimeout(()=>{
          if(auth!==instance||!initialized||shuttingDown)return;
          if(event==="SIGNED_OUT"&&accountIdentity){clearAccount();showWelcome();}
          else if(event==="SIGNED_IN"&&session&&session.user.id!==accountIdentity)void enterAccount(session.user.id);
          else if(event==="TOKEN_REFRESHED"&&session?.user.id===accountIdentity)resumeUpdates(true);
        },0);
      });
      authSubscription=listener.subscription;
      const {data:verified,error}=await instance.auth.getSession();
      initialized=true;if(epoch!==sessionEpoch)return;
      if(error&&!verified.session){showWelcome("Could not restore your sign-in. Please continue with email.");return;}
      if(verified.session)await enterAccount(verified.session.user.id);
      else showSignedOut();
    }else{
      if(mode!=="demo"||!local||config.url||config.key)throw new Error("Invalid local demo configuration");
      if(appStorage.getItem("freqSignedOut")==="1"){showDemoWelcome();return;}
      const token=appStorage.getItem("freqToken")||crypto.randomUUID();appStorage.setItem("freqToken",token);
      await enterAccount("demo:"+token);
    }
  }catch(error){
    if(epoch!==sessionEpoch)return;
    showFailure(error instanceof ApiError?error.message:
      error instanceof DOMException&&(error.name==="TimeoutError"||error.name==="AbortError")?
        "Connection timed out. A sleeping server can take about a minute to wake. Try again shortly.":undefined);
  }
}
void init();

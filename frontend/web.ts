import {
  Radio,
  CassetteTape,
  Inbox,
  UserPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Settings,
  Reply,
  Subtitles,
  X,
  Plus,
  AudioLines,
  Clock3,
  Trash2,
  Copy,
  Users,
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
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import css from "./radio.css" with { type: "text" };
import { clamp, frequency as clampFrequency, dialRotation, wrapIndex, polar, turnDelta, detents } from "./radio-controls";
import { hardware3D, physicalKey } from "./hardware3d";
import { DialFoley } from "./dial-foley";
type Person = { name: string; id: string };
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
  revision: number;
  status: string;
  parts: Part[];
};
type Station = Person & {
  owner: string;
  freq: string;
  zone: string;
  alarm: string;
  lang: string;
  members: Person[];
  episodes: Episode[];
  pending: number;
  drops: { id: string; created: number; episode: string; consent?: number }[];
  links: { token: string; remaining: number }[];
};
type Letter = {
  id: string;
  sender: string;
  from_name: string;
  to_name: string;
  day: string;
  pos: number;
  episode: string;
  source: string;
  station: string;
};
type State = Person & { stations: Station[]; replies: Letter[] };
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
let auth: SupabaseClient | undefined;
let aiConfigured:boolean|undefined;
class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function api(
  path: string,
  body?: FormData | object,
  method = body ? "POST" : "GET",
) {
  const token = auth
    ? (await auth.auth.getSession()).data.session?.access_token
    : localStorage.freqToken;
  if (!token) throw new ApiError("Sign in to continue",401);
  const multipart = body instanceof FormData;
  let r:Response;
  try {
    r=await fetch("/"+path,{
      method,cache:"no-store",
      headers:{"X-Freq":"1",Authorization:"Bearer "+token,...(body&&!multipart?{"Content-Type":"application/json"}:{})},
      body:multipart?body:JSON.stringify(body),
      signal:AbortSignal.timeout(multipart?150000:path.startsWith("audio/")?60000:20000),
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
  return path.startsWith("audio/") ? r.blob() : r.json();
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
document.body.append(notice);
dialog.setAttribute("aria-labelledby", "panel-title");
dialog.append(article);
notice.role = "status";
let timer = 0;
function message(text: string) {
  (dialog.open ? article : document.body).append(notice);
  notice.textContent = text;
  clearTimeout(timer);
  timer = window.setTimeout(() => notice.remove(), 4200);
}
type Run = () => unknown;
async function run(fn: Run) {
  try {
    await fn();
  } catch (e) {
    message(e instanceof Error ? e.message : "Try again");
  }
}
function action(label: string, fn: Run, node?: IconNode, cls = "") {
  const b = el("button", label, cls);
  b.type = "button";
  if (node) b.prepend(icon(node, 16));
  b.onclick = () => run(fn);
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
function language(value = "en-IN") {
  const n = el("select");
  for (const [id, label] of Object.entries(languages))
    n.add(new Option(label, id));
  n.value = value;
  return n;
}
let preferredCaption=localStorage.getItem("freqCaptionLanguage")||"";
if(!isLanguage(preferredCaption))preferredCaption="";
let captionLanguage=preferredCaption||"en-IN";
const langTabs=el("div","","language-tabs");
const captionSelect=language(captionLanguage);captionSelect.setAttribute("aria-label","Caption language");
const captionAvailability=el("small","","caption-availability");captionAvailability.setAttribute("aria-live","polite");
captionSelect.addEventListener("change",()=>{captionLanguage=preferredCaption=captionSelect.value;localStorage.setItem("freqCaptionLanguage",preferredCaption);update();});
langTabs.append(field("Caption language",captionSelect),captionAvailability);
ui("transcript").prepend(langTabs);
let captionOptionSignature="";
let data: State = {id:"",name:"",stations:[],replies:[]},
  s: Station | undefined,
  ep: Episode | undefined,
  sid = localStorage.station || "",
  eid = "",
  key = "",
  loaded = false,
  pendingSeek: number | undefined,
  owner = false;
let stopActiveRecording: (() => void) | undefined;
function pauseActiveRecording() { stopActiveRecording?.(); }
document.addEventListener("visibilitychange", () => { if (document.hidden) pauseActiveRecording(); });
window.addEventListener("pagehide", pauseActiveRecording);
window.addEventListener("freq-host-hidden", pauseActiveRecording);
let cleanup: Run = () => {},
  revision = 0;
const base = () => "stations/" + s!.id;
const episodes = () => s?.episodes.filter((e) => e.status === "ready") || [];
const current = () =>
  ep?.parts.find((p) => p.end > audio.currentTime + 0.0001) || ep?.parts.at(-1);
const duration = () => ep?.parts.at(-1)?.end || 0;
const busy = () => ["working", "queued"].includes(s?.episodes[0]?.status || "");
let panelMotion:Animation|undefined, panelMotionSeq=0, closing=false;
let panelTrail:string[]=[];
let lockedSignIn = false;
let setupDone=false, sessionEpoch=0, pollTimer=0, accountIdentity="", loadingAccount:Promise<void>|undefined;
let authSubscription: {unsubscribe():void}|undefined;
let shuttingDown=false;
let opener: HTMLElement | undefined;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function setView(view: "radio" | "replies" | "archive" | "settings") {
  root.dataset.freqscreen = view;
  const ids = ["radio", "inbox", "archive"];
  const selected = view === "archive" ? 2 : view === "replies" ? 1 : 0;
  root.style.setProperty("--nav-index",String(selected));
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
  cleanup();cleanup=()=>{};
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
  persistResume(true);
  localStorage.station = sid = id;
  eid = e;
  root.dataset.mode = e ? "broadcast" : "home";
  close(true);
  render(t);
  persistResume();
  window.scrollTo({ top: 0, behavior: "auto" });
}
function selectPanel(title: string) {
  if (!title) {
    close();
    root.dataset.mode = "home";
    window.scrollTo({ top: 0, behavior: "auto" });
    return;
  }
  if (root.dataset.session!=="ready" || !data.id) return;
  if (!s && !["Profile", "New station", "Stations", "Inbox","Join a station","Quick guide","Sign out"].includes(title))
    title = "Stations";
  if (!owner && title === "Station settings") title = "My recordings";
  if (!owner && title === "Invite family") title = "Members";
  panel(title);
}
root.addEventListener("click", (event) => {
  const trigger = (event.target as Element).closest<HTMLElement>("[data-ui][data-panel]");
  if (trigger) {
    // Primary navigation starts a fresh path; nested sheet actions have a back stack.
    panelTrail=[];
    opener = trigger;
    selectPanel(trigger.dataset.panel || "");
  }
});
button("cc").onclick = () => {
  const visible = root.dataset.captions !== "true";
  root.dataset.captions = String(visible);
  button("cc").setAttribute("aria-pressed", String(visible));
};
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
      const delta=turnDelta(last,next);motion?.turn(delta);if(ev.isTrusted)dialFoley.turn(delta);
      const result=detents(remainder,delta,step);
      remainder=result.remainder;
      if(result.steps){moved=true;change(result.steps);}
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
  node.onkeydown=ev=>{
    if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End"].includes(ev.key)) return;
    ev.preventDefault();
    change(ev.key==="Home" ? -10000 : ev.key==="End" ? 10000 :
      ["ArrowUp","ArrowRight"].includes(ev.key)?1:-1);
  };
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
// Optical 24px navigation symbols: shared gentle radius, round terminals and
// consistent stroke. Original vectors, with clear silhouettes at phone scale.
const navigationShapes={
 radio:["M5 7.5 17.7 3.1","M4.7 7.8h14.6a2.5 2.5 0 0 1 2.5 2.5v7.8a2.5 2.5 0 0 1-2.5 2.5H4.7a2.5 2.5 0 0 1-2.5-2.5v-7.8a2.5 2.5 0 0 1 2.5-2.5Z","M5.8 11.5h12.4","M8.3 14.65a2.05 2.05 0 1 0 .01 4.1 2.05 2.05 0 0 0-.01-4.1Z","M13.3 15.5h4.9m-4.9 2.9h4.9"],
 inbox:["M12 3.45c5.16 0 9.25 3.55 9.25 8.2S17.16 19.8 12 19.8a10.9 10.9 0 0 1-3.17-.46l-5.5 1.3 1.39-4.3a7.42 7.42 0 0 1-1.97-4.7c0-4.65 4.1-8.19 9.25-8.19Z","M7.4 12h1.2m2.1 0H13m2.1 0h1.5"],
 archive:["M4.3 6.5h15.4A2.3 2.3 0 0 1 22 8.8v9.05a2.3 2.3 0 0 1-2.3 2.3H4.3a2.3 2.3 0 0 1-2.3-2.3V8.8a2.3 2.3 0 0 1 2.3-2.3Z","M6 3.9h12","M7.3 10a2.35 2.35 0 1 0 .01 4.7 2.35 2.35 0 0 0-.01-4.7Zm9.4 0a2.35 2.35 0 1 0 .01 4.7 2.35 2.35 0 0 0-.01-4.7Z","M9.65 12.35h4.7M5.7 20.1l1.7-3.2h9.2l1.7 3.2"]
} as const;
function navGlyph(id:keyof typeof navigationShapes){
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");svg.setAttribute("focusable","false");
  svg.setAttribute("class","freq-tab-symbol");svg.setAttribute("fill","none");svg.setAttribute("stroke","currentColor");svg.setAttribute("stroke-width","1.7");svg.setAttribute("stroke-linecap","round");svg.setAttribute("stroke-linejoin","round");
  for(const d of navigationShapes[id]){
    const path=document.createElementNS("http://www.w3.org/2000/svg","path");path.setAttribute("d",d);svg.append(path);
  }
  return svg;
}
function setup() {
  installRange("seek","Seek");
  installRange("level","Volume");
  // The supplied FREQ. wordmark is five editable, exactly traced vector shapes
  // (including the R and Q counters), not a substituted typeface or header image.
  ui("logo").replaceChildren(brandMark());
  ui("mark").replaceChildren("FREQ", el("b", "."));
  for(const id of ["radio","inbox","archive"] as const) ui(id).prepend(navGlyph(id));
  ui("recent-all").append(icon(ChevronRight,15));
  const indicator=el("span","","playing-indicator");indicator.setAttribute("aria-hidden","true");
  for(let i=0;i<3;i++)indicator.append(el("i"));
  ui("player-status").prepend(indicator);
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
    run(async () => {
      if (!ep) return button("record").click();
      // iOS may wait for a user gesture before loading even metadata. If
      // the protected Blob is already attached, play from this exact gesture.
      if (!audio.getAttribute("src")) return message("Audio is loading");
      if (!audio.paused) return audio.pause();
      if (audio.currentTime === 0 || audio.ended)
        api("episodes/" + ep.id + "/listen", {}).catch(() => {});
      await audio.play();
      root.dataset.mode = "broadcast";
    });
  button("previous").onclick = () => skip(-1);
  button("next").onclick = () => skip(1);
  const gain = slider("level"),
    seek = slider("seek");
  gain.value = "75";
  audio.volume = 0.75;
  gain.style.setProperty("--progress", "75%");
  gain.oninput = () => {
    gain.style.setProperty("--progress", gain.value + "%");
    audio.volume = +gain.value / 100;
    audio.muted = +gain.value === 0;
    ui("mute").replaceChildren(icon(audio.muted ? VolumeX : Volume2, 17));
  };
  button("mute").onclick = () => {
    gain.value = +gain.value ? "0" : "75";
    gain.dispatchEvent(new Event("input"));
  };
  seek.step = "0.01";
  seek.oninput = () => {
    if (loaded) audio.currentTime = +seek.value;
    update();
  };
  audio.ontimeupdate = update;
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
    run(async () => {
      const id = await api(base() + "/episodes", {});
      eid = "";
      await refresh();
      message(
        !id
          ? "Record an update first."
          : id === ep?.id
            ? "Already broadcast today. New recordings will air tomorrow."
            : "Preparing your broadcast…",
      );
    });
}
function syncPlayerStatus(){
  const label=!ep?"No broadcast yet":audio.paused?"Ready to listen":"Now playing";
  if(ui("player-status-label").textContent!==label)ui("player-status-label").textContent=label;
}
function transport() {
  const paused = audio.paused;
  root.classList.toggle("playing", !paused);
  syncPlayerStatus();
  hardware3D.playing(ui("case"), !paused);
  hardware3D.playing(ui("door"), !paused, () => audio.currentTime);
  button("play").replaceChildren(
    icon(paused ? Play : Pause, 20),
    paused ? "PLAY" : "PAUSE",
  );
  button("play").ariaLabel = paused ? "Play" : "Pause";
  button("play").setAttribute("aria-pressed",String(!paused));

}
function skip(delta: number) {
  if (!ep || !loaded) return;
  const index = Math.max(0, ep.parts.indexOf(current()!));
  const target = Math.max(0, Math.min(ep.parts.length - 1, index + delta));
  audio.currentTime = ep.parts[target]?.start || 0;
  update();
}
function update() {
  const p = current(),
    t = Math.min(audio.currentTime, duration()),
    seek = slider("seek");
  syncPlayerStatus();
  ui("speaker").textContent = p?.name || "Ready to record";
  const art = ui("art");
  const avatar = p?.author ? initial(p.name) : "";
  // Only the known fictional local sample uses illustrated portraits.
  const demo=Boolean(!auth&&s?.name==="Family Chaos FM"&&s.members.some(x=>x.name==="Mum")&&s.members.some(x=>x.name==="Dad"));
  const portrait=demo&&p?.author?(p.name==="Mum"?1:p.name==="Dad"?2:p.author===data.id?3:0):0;
  const avatarKey=portrait?"fictional-"+portrait:avatar;
  if (art.dataset.avatar !== avatarKey) {
    art.dataset.avatar = avatarKey;
    art.replaceChildren(portrait?demoPortrait(portrait):avatar||icon(AudioLines,20));
    art.setAttribute("aria-hidden", "true");
  }
  ui("details").textContent =
    ep && p
      ? "Voice " + (ep.parts.indexOf(p) + 1) + " of " + ep.parts.length
      : s?.pending
        ? s.pending + " queued"
        : "Share your first update";
  ui("elapsed").textContent = clock(t);
  ui("duration").textContent = clock(duration());
  seek.max = String(duration());
  seek.value = String(t);
  seek.disabled = !ep || !loaded;
  seek.style.setProperty("--progress", (100 * t) / (duration() || 1) + "%");
  button("reply").disabled = !p?.author || p.author === data?.id;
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
  ui("words").textContent=text||"Captions unavailable";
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
let recentSignature="";
function renderRecent(){
  const list=ui("recent-list"),items=episodes().slice(0,4),stationId=s?.id||"";
  const sig=JSON.stringify([stationId,s?.name,ep?.id,items.map(e=>[e.id,e.revision,e.day,e.parts.length,e.parts.at(-1)?.end])]);
  if(sig===recentSignature)return;recentSignature=sig;
  list.replaceChildren();list.dataset.count=String(items.length);
  button("recent-all").disabled=!s;
  if(!items.length){
    const empty=el("div","","recent-empty");
    const badge=el("span","","recent-cover");badge.append(icon(CassetteTape,24));
    const copy=el("div","","recent-empty-copy");copy.append(el("strong","The first cassette"),el("small","Your broadcasts will appear here."));
    empty.append(badge,copy);list.append(empty);return;
  }
  for(const e of items){
    const selected=e.id===ep?.id;
    const b=action("",()=>{if(stationId&&s?.id===stationId){if(ep?.id===e.id){window.scrollTo({top:0,behavior:reducedMotion()?"auto":"smooth"});}else select(stationId,e.id);}},undefined,"recent-episode");
    b.setAttribute("aria-label","Load broadcast "+date(e.day)+" · "+clock(e.parts.at(-1)?.end||0)+" · "+e.parts.length+" voice segments"+(selected?" · selected":""));
    if(selected)b.setAttribute("aria-current","true");
    const cover=el("span","","recent-cover");cover.append(icon(CassetteTape,25));cover.setAttribute("aria-hidden","true");
    const copy=el("span","","recent-copy");copy.append(el("strong",date(e.day)),el("small",e.parts.length+" "+(e.parts.length===1?"segment":"segments")+" · "+clock(e.parts.at(-1)?.end||0)));
    const end=el("span","","recent-end");end.append(icon(selected?Check:ChevronRight,17));
    b.append(cover,copy,end);list.append(b);
  }
}
function render(jump?: number) {
  s = data.stations.find((x) => x.id === sid) || data.stations[0];
  owner = s?.owner === data.id;
  ep = episodes().find((e) => e.id === eid) || episodes()[0];
  ui("station").replaceChildren(el("span",s?.name||"Choose a station","station-hero-name"),icon(ChevronDown,19));
  ui("station").ariaLabel = s ? "Choose station · " + s.name : "Choose or create a station";
  ui("profile").textContent=initial(data.name);
  ui("profile").title="My profile";
  ui("station").title = s ? s.name + " · choose station" : "Choose a station";
  ui("members").replaceChildren(memberGlyph());
  ui("schedule-members").replaceChildren();
  if (s) {
    const count = s.members.length + " member" + (s.members.length === 1 ? "" : "s");
    ui("members").append(el("span", count, "sr-only"));
    ui("schedule-members").setAttribute("aria-label", count + " in this station · View members");
    // Concept portraits are explicitly illustrative and only used for the
    // known fictional local demo. Real stations retain neutral initials.
    const fictional = !auth && s.name === "Family Chaos FM" &&
      s.members.some(x => x.name === "Mum") && s.members.some(x => x.name === "Dad");
    const cast = fictional
      ? [...s.members].sort((a,b) => {
          const rank = (x: Person) => x.name === "Mum" ? 0 : x.name === "Dad" ? 1 : x.id === data.id ? 2 : 3;
          return rank(a)-rank(b);
        })
      : [...s.members];
    for (const person of cast.slice(0, 3)) {
      const face = el("span", "", "member-face");
      const image = el("i", initial(person.name), "member-avatar");
      const art = fictional ? person.name === "Mum" ? 1 : person.name === "Dad" ? 2 : person.id === data.id ? 3 : 0 : 0;
      if (art) {
        image.replaceChildren(demoPortrait(art));
        image.classList.add("portrait-" + art);
        image.title = "Illustrative demo character";
      }
      image.setAttribute("aria-hidden", "true");
      const label = person.id === data.id ? "You" : person.name;
      face.append(image, el("span", label, "member-label"));
      face.title = art ? label + " · illustrative demo avatar" : label;
      ui("schedule-members").append(face);
    }
  }
  ui("alarm").replaceChildren(icon(Clock3,15),s?"Daily at "+s.alarm:"No station");
  ui("alarm").title=s?"Station daily schedule · "+s.zone:"";
  ui("alarm").setAttribute("aria-label",s?"Daily broadcast at "+s.alarm+" station time":"No station selected");
  button("broadcast").hidden = !owner;
  button("broadcast").disabled = busy();
  const failedBroadcast=s?.episodes[0]?.status==="failed";
  button("broadcast").textContent=failedBroadcast?"Retry":"Broadcast";
  button("broadcast").ariaLabel=failedBroadcast?"Retry broadcast":"Broadcast now";
  digits(s?.freq || "");
  ui("lcd-station").textContent = s?.name || "Choose a station";
  ui("schedule-title").textContent=busy()?"Preparing tonight":"Tonight";
  root.dataset.broadcastBusy = String(busy());
  ui("schedule-caption").textContent=s?"The family show":"Your station";
  ui("schedule-meta").textContent=s
    ? busy()?"Mixing your episode"
    : s.pending?s.pending+" voice "+(s.pending===1?"drop":"drops")+" queued"
    :"No new voice drops yet"
    :"Create a station to begin";
  renderRecent();
  ui("tape-name").textContent = ep ? s!.name : "Blank tape";
  ui("cassette-date").textContent = ep ? date(ep.day) : "No cassette loaded";
  button("door").ariaLabel=ep?"Browse cassettes · "+s!.name+" · "+date(ep.day):"Browse cassettes";
  button("previous").disabled = button("next").disabled = !ep;
  button("record").disabled = !s;
  button("eject").disabled = !s;
  button("door").disabled = !s;
  ui("members").ariaLabel = s ? s.members.length + " station members" : "Station members";
  const next = ep ? ep.id + ep.revision : "";
  if (next !== key) {
    key = next;
    loaded = false;
    pendingSeek = jump;
    audio.pause();
    URL.revokeObjectURL(audio.src);
    audio.removeAttribute("src");
    audio.load();
    audio.onloadedmetadata = null;
    audio.onerror = null;
    if (ep) {
      const id = ep.id;
      run(async () => {
        let blob: Blob;
        try {
          blob = await api("audio/" + id);
        } catch (e) {
          if (key === next) key = "";
          throw e;
        }
        if (key !== next) return;
        const url=URL.createObjectURL(blob);
        audio.onloadedmetadata = () => {
          if(key!==next || audio.src!==url) return;
          loaded=true;
          if(pendingSeek!==undefined && Number.isFinite(audio.duration))
            audio.currentTime=clamp(pendingSeek,0,audio.duration);
          pendingSeek=undefined;
          update();
        };
        audio.onerror = () => {
          if(key!==next || audio.src!==url) return;
          loaded=false; key=""; update(); message("This cassette could not be played. Please retry.");
        };
        audio.src=url;
        audio.load();
      });
    }
  } else if(jump!==undefined){
    if(loaded) audio.currentTime=jump;
    else pendingSeek=jump;
  }
  update();
}
async function refresh() {
  const n = ++revision, epoch=sessionEpoch;
  const result = await api("state") as State;
  if (n === revision && epoch===sessionEpoch) {
    const previous = s?.id;
    data = result;
    if(setupDone) render();
    if (previous && previous !== s?.id && dialog.open) close(true);
  }
}
async function remove(path: string, question: string, title: string) {
  if (!confirm(question)) return;
  await api(path, undefined, "DELETE");
  await refresh();
  panel(title);
}
function panel(title: string, back=false) {
  const previous=dialog.open?dialog.dataset.sheet||"":"";
  const currentVariant=dialog.dataset.variant;
  const wasClosing=closing;
  const live=getComputedStyle(dialog);
  const from={transform:live.transform,opacity:live.opacity};
  cleanup();cleanup=()=>{};resetPanelMotion();
  const view = title === "Inbox" ? "replies" : title === "Cassettes" ? "archive" :
    title === "Station settings" || title === "New station" ? "settings" : "radio";
  const variant = view === "radio" ? "sheet" : "page";
  if(previous&&previous!==title&&!back)panelTrail.push(previous);
  if(dialog.open&&currentVariant!==variant)dialog.close();
  dialog.dataset.variant=variant;dialog.dataset.sheet=title;
  setView(view);
  const head=el("div","","row sheet-heading");
  const heading=el("h2",title==="Inbox"?"Private replies":title==="Cassettes"?"Cassette archive":title==="Station settings"?"Your station":title);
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
    say("Paste a private invitation from your family, or its invitation code.");
    const invite=input(); invite.placeholder="Invitation link or code";invite.autocomplete="off";invite.spellcheck=false;
    append(field("Invitation",invite));
    const join=action("Join station",async()=>{
      if(!invite.reportValidity())return;
      const token=inviteCode(invite.value);
      if(!token){message("Use a valid FREQ. invitation link or code.");return;}
      join.disabled=true;
      try{const id=await api("invites/redeem",form("token",token));await refresh();select(id);message("Station joined");}
      finally{join.disabled=false;}
    },UserPlus,"primary");
    append(join);
  }
  if (title === "Profile") {
    const name = input(data.name);
    name.maxLength = 32;name.setAttribute("autocomplete","nickname");name.placeholder="Your display name";
    const profileBadge=el("div","","profile-badge"),identity=el("div");
    profileBadge.append(el("i",initial(data.name),"profile-avatar"));
    identity.append(el("strong",data.name),el("small",auth?"Private FREQ. account":"Local demo account"));profileBadge.append(identity);
    append(profileBadge,group("Your account",field("Display name",name)));
    const save=action("Save profile",async()=>{
      if(!name.reportValidity())return;save.disabled=true;
      try{await api("profile",form("name",name.value.trim()));await refresh();close();}finally{save.disabled=false;}
    },Check,"primary");
    append(save);
    if (!auth)
      say(
        "Local demo · Mum and Dad are synthetic voices. This browser stores your access key. Signing out loses access to this demo account.",
      );
    append(group("About FREQ.",
      action("Quick guide",()=>showAccountTour(),Radio,"settings-row"),
      action("Sign out",()=>panel("Sign out"),undefined,"settings-row danger")));

  }
  if (title === "Quick guide") {
    say("A little time together, every day.");
    append(guideRows());
    primary("Back to radio", () => close(), Radio);
  }
  if (title === "Sign out") {
    say(auth ? "Sign out of this device? Your family's station and recordings remain in the account." :
      "This is a local demo. Signing out removes this browser's demo access key, so the existing demo account cannot be restored here.");
    const signout = action("Sign out", async () => {
      signout.disabled=true;
      try { await signOutAccount(); }
      catch(e){ signout.disabled=false; throw e; }
    },undefined,"destructive-action");
    append(signout);
    item("Cancel", () => panel("Profile"));
  }
  if (title === "New station" || title === "Station settings") {
    const edit = title === "Station settings" ? s : undefined;
    const name = input(edit?.name || ""),
      freq = input(edit?.freq || "98.3", "number"),
      zone = input(
        edit?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      ),
      alarm = input(edit?.alarm || "20:00", "time"),
      lang = language(edit?.lang);
    name.maxLength = 36;name.placeholder="e.g. Our Family FM";
    zone.autocomplete="off";zone.spellcheck=false;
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
    append(frequency,group("Station details",field("Station name",name)),
      group("Schedule & language",field("Daily broadcast",alarm),field("Time zone",zone),field("Broadcast language",lang)),
      el("p","Host narration and translated captions use this language. Original and English captions are also available when consented and processed.","language-help"));
    if(edit)append(group("Family & recordings",
      action("Members",()=>panel("Members"),Users,"settings-row"),
      action("Private invite link",()=>panel("Invite family"),UserPlus,"settings-row"),
      action("My recordings ("+edit.drops.length+")",()=>panel("My recordings"),Mic,"settings-row"),
      action("My profile",()=>panel("Profile"),Users,"settings-row")));
    const creationRequest=crypto.randomUUID();
    const save=action(edit?"Save settings":"Create station",async()=>{
      if(![name,freq,zone,alarm].every(n=>n.reportValidity()))return;
      if(!name.value.trim()){name.setCustomValidity("Enter a station name.");name.reportValidity();name.setCustomValidity("");return;}
      save.disabled=true;
      try{
        const id=await api(edit?base()+"/settings":"stations",{name:name.value.trim(),freq:+freq.value,zone:zone.value,alarm:alarm.value,lang:lang.value,...(!edit?{request_id:creationRequest}:{})});
        await refresh();select(id);
      }finally{save.disabled=false;}
    },Check,"primary");
    if(edit){
      save.className="settings-save";save.replaceChildren("Save");save.ariaLabel="Save settings";
      head.insertBefore(save,head.lastElementChild);
    }else append(save);
  }
  if (title === "Inbox") {
    audio.pause();
    const urls: string[] = [];
    let active = true;
    cleanup = () => {
      active = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
    say("Voice replies are shared only with their sender and recipient.");
    if(!data.replies.length){
      const empty=el("div","","editorial-empty");const emblem=el("span","","empty-emblem");emblem.append(icon(Reply,31));
      empty.append(emblem,el("strong","No private replies yet."),el("p","Reply while listening to a family member’s recording."));append(empty);
    }
    for (const r of data.replies) {
      const player = el("audio");
      player.controls = true;
      player.preload = "metadata";
      const card = el("div", "", "reply-card");
      const head = el("div", "", "reply-head");
      const person = r.sender === data.id ? r.to_name : r.from_name;
      const copy = el("div", "", "reply-copy");
      copy.append(el("strong", (r.sender === data.id ? "To " : "From ") + person), el("small", date(r.day) + " · Private voice reply"));
      head.append(el("i", initial(person), "avatar"), copy);
      const link = action("Original moment · " + clock(r.pos), () => {
        const part = data.stations
          .find((x) => x.id === r.station)
          ?.episodes.find((x) => x.id === r.episode)
          ?.parts.find((x) => x.id === r.source);
        if (part) select(r.station, r.episode, part.start + r.pos);
        else message("Source unavailable");
      }, Reply, "reply-link");
      card.append(head, player, link);
      if(r.sender===data.id)card.append(action("Delete sent reply",()=>remove("replies/"+r.id,"Delete this private reply for both listeners? Downloaded copies cannot be recalled.","Inbox"),Trash2,"reply-link"));
      append(card);
      run(async () => {
        const blob = await api("audio/" + r.id);
        if (active) urls.push((player.src = URL.createObjectURL(blob)));
      });
    }
  }
  if (!s) return;
  if (title === "Members") {
    for (const p of s.members) {
      if (owner && p.id !== data.id)
        row(p.name, "Remove", () =>
          remove(
            base() + "/members/" + p.id,
            "Remove member and their recordings?",
            title,
          ),
        );
      else say(p.name + (p.id === s.owner ? " · Host" : ""));
    }
    if (owner) primary("Invite family", () => panel("Invite family"), UserPlus);
    else item("Leave station",async()=>{
      if(!s||owner||!confirm("Leave this station? Your recordings and sent replies in this station will be removed, affected shows rebuilt, and older invite links revoked."))return;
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
    time.append(el("strong","24h"),el("small","Link active"));members.append(el("strong","05"),el("small","New members"));
    numbers.append(time,members);inviteCard.append(stamp,el("strong","Bring your people.","invite-editorial-heading"),numbers);append(inviteCard);
    say("Each link works for 24 hours and up to five new members.");
    const create=action("Create invite link",async()=>{
      create.disabled=true;
      try{
        const token=await api(base()+"/invites",{});
        await refresh();panel(title);
        const link=input(location.origin+"/#invite="+token);
        link.readOnly=true;link.onfocus=()=>link.select();
        append(field("Private invite link",link));
        primary("Copy link",async()=>{
          try{await navigator.clipboard.writeText(link.value);message("Link copied");}
          catch{link.focus();link.select();message("Select and copy this invitation link.");}
        },Copy);
      }finally{create.disabled=false;}
    },UserPlus,"primary");
    append(create);
    s.links.forEach((l, i) =>
      row(
        "Link " + (i + 1) + " · " + l.remaining + " uses left",
        "Revoke",
        () => remove(base() + "/invites/" + l.token, "Revoke invite?", title),
      ),
    );
  }
  if (title === "Cassettes") {
    say("Every broadcast from " + s.name + " becomes a cassette.");
    if (!episodes().length) append(el("p", "Your first broadcast will appear here.", "empty-state"));
    const grid = el("div", "", "archive-grid");
    for (const e of episodes()) {
      const tile = action("", () => select(s!.id, e.id), undefined, "archive-tile");
      tile.setAttribute("aria-label", "Open cassette " + date(e.day) + " · " + s.name);
      tile.classList.toggle("archive-current", e === ep);
      const printed = el("span", "", "archive-print");
      printed.append(
        el("strong", new Date(e.day + "T12:00:00").toLocaleDateString("en-GB", {day:"numeric",month:"short"}).toUpperCase(), "archive-date"),
        el("span", s.name, "archive-label")
      );
      const duration = el("span", clock(e.parts.at(-1)?.end || 0), "archive-duration");
      const play = el("span", "", "archive-play");
      play.setAttribute("aria-hidden", "true");
      play.append(icon(e === ep ? Check : Play, 18));
      tile.append(printed, duration, play);
      // Keep the complete actual metadata available to assistive technology.
      tile.setAttribute("aria-label", "Open cassette " + date(e.day) + " · " + s.name + " · " + clock(e.parts.at(-1)?.end || 0) + " · " + e.parts.length + " segments" + (e === ep ? " · loaded" : ""));
      grid.append(tile);
      hardware3D.attach(tile, "cassette");
    }
    if (grid.childElementCount) append(grid);
  }
  if (title === "My recordings") {
    item("My profile",()=>panel("Profile"),Users);
    if (!s.drops.length) say("No recordings yet.");
    for(const d of s.drops){
      const label=new Date(d.created*1000).toLocaleDateString()+" · "+(d.episode?"On tape":"Queued");
      row(label,"Delete",()=>remove("drops/"+d.id,"Delete this recording and related replies? Downloaded copies cannot be recalled.",title));
      if(d.consent===1)row(label+" · AI consent given","Withdraw AI consent",async()=>{
        if(!confirm("Withdraw AI consent? Future AI processing of this recording stops. Generated captions and host narration will be removed; the original voice stays. Earlier provider requests cannot be recalled."))return;
        await api("drops/"+d.id+"/withdraw-consent",{}, "POST");await refresh();panel(title);message("AI consent withdrawn");
      });
    }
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
function recorder(p: Part | undefined, offset: number) {
  dialFoley.silence();
  const target = p ? "segments/" + p.id + "/replies" : base() + "/drops";
  const info = el("div", "", "record-intro");
  const badge = el("i", p ? initial(p.name) : "", "avatar");
  if (!p) badge.append(icon(Mic, 20));
  const copy = el("div", "", "record-copy");
  copy.append(el("strong", p ? "To " + p.name : "A voice drop"), el("p", p
    ? "Private reply at " + clock(offset)
    : "Share up to 60 seconds with your station."));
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
    chassis.append(logo, el("span", p ? "PRIVATE • REC-01" : "VOICE • REC-01"));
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
    stream: MediaStream | undefined,
    m: MediaRecorder | undefined,
    ctx: AudioContext | undefined,
    timer = 0;
  function release() {
    stopActiveRecording=undefined;
    root.dataset.recording="false";
    hardware3D.recording(ui("case"),false);
    button("record").setAttribute("aria-pressed","false");
    clearInterval(timer);
    stream?.getTracks().forEach(t=>{t.onended=null;t.stop();});
    stream=undefined;
    void ctx?.close().catch(()=>{});
    ctx=undefined;
  }
  function stop() {
    if (m?.state === "recording") m.stop();
  }
  cleanup = () => {
    active = false;
    stop();
    release();
    URL.revokeObjectURL(preview);
  };
  function reset() {
    URL.revokeObjectURL(preview);
    bar.dataset.listening = "false";
    for (const b of bars) b.style.height = "4px";
    area.replaceChildren(
      faceplate("ready", el("div", "0:00", "record-clock"), action("Start recording", start, Mic, "mechanical-key")),
      el("p", "Ready when you are.", "record-status"));
    if (p) area.append(el("p", "Only you and " + p.name + " can access this reply. It is not processed by AI.", "privacy-note"));
  }
  async function start() {
    area.replaceChildren(
      faceplate("requesting", el("div", "0:00", "record-clock")),
      el("p", "Waiting for microphone…", "record-status"));
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active) return release();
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
      const chunks: Blob[] = [];
      let startedAt = 0;
      rec.ondataavailable=(e)=>chunks.push(e.data);
      rec.onerror=()=>{
        rec.onstop=null;stop();release();
        if(active){reset();message("Recording interrupted. Please retry.");}
      };
      stream.getAudioTracks().forEach(track=>{track.onended=()=>{if(active)stop();};});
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
        const player = el("audio");
        player.controls = true;
        player.src = preview = URL.createObjectURL(blob);
        const id = crypto.randomUUID(),
          lang = language(s?.lang||"en-IN"),
          consent = el("input");
        consent.type = "checkbox";
        consent.disabled=aiConfigured===false;
        const recorded = clock(Math.max(0, (performance.now() - startedAt) / 1000));
        area.replaceChildren(
          faceplate("preview", el("div", recorded, "record-clock"), player),
          el("p", "Recording preview", "record-status"));
        if (!p) {
          const option = field(
            "Allow Sarvam to process this recording for captions, translations and host narration.",
            consent,
          );
          option.className = "opt";
          area.append(field("Spoken language", lang), option);
          if(aiConfigured===false)area.append(el("p","AI processing is not configured on this server. Your original voice can still be shared.","privacy-note"));
        }
        const buttons = el("div", "", "record-actions"),
          discard = action("Discard", reset, Trash2, "secondary");
        const send = action(
          p ? "Send privately" : "Share with station",
          async () => {
            const f = form("request_id", id);
            f.set("audio", blob, "recording");
            if (p) f.set("offset", String(offset));
            else {
              f.set("lang", lang.value);
              f.set("consent",String(consent.checked&&aiConfigured!==false));
            }
            send.disabled = discard.disabled = true;
            try {
              await api(target, f);
              await refresh();
              if (active) {
                close();
                message(
                  p
                    ? "Private reply sent"
                    : "Recording queued for the next broadcast",
                );
              }
            } finally {
              send.disabled = discard.disabled = false;
            }
          },
          Send,
          "primary",
        );
        buttons.append(discard, send);
        area.append(buttons);
        area.append(el("p", p
          ? "This reply is sent privately and never processed by Sarvam."
          : "Nothing is uploaded until you choose Share with station. AI processing is optional.", "privacy-note"));
      };
      const end = action("Stop", stop, Square, "mechanical-key"),
        elapsed = el("div", "0:00", "record-clock");
      startedAt = performance.now();
      rec.start();
      stopActiveRecording=stop;
      root.dataset.recording="true";
      hardware3D.recording(ui("case"),true);
      button("record").setAttribute("aria-pressed","true");
      bar.dataset.listening = "true";
      area.replaceChildren(faceplate("recording", elapsed, end), el("p", "Recording · 60 second limit", "record-status"));
      const begin = performance.now();
      timer = window.setInterval(() => {
        const t = (performance.now() - begin) / 1000;
        elapsed.textContent = clock(t);
        a.getByteTimeDomainData(buf);
        for (let i = 0; i < bars.length; i++) {
          let peak = 0;
          const left = Math.floor(i * buf.length / bars.length);
          const right = Math.floor((i + 1) * buf.length / bars.length);
          for (let j = left; j < right; j++) peak = Math.max(peak, Math.abs(buf[j] - 128));
          bars[i].style.height = Math.min(46, 4 + peak * 0.9) + "px";
        }
        if (t >= 59.8) stop();
      }, 60);
    } catch {
      release();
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
function connection(offline:boolean){
  connectionBanner.hidden=!offline;
  connectionBanner.textContent=offline?"Connection lost. Reconnecting…":"";
}
function shell(view:SessionView,title:string,description="",eyebrow="",focus=true){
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
function finishIntro(mode:"signin"|"guide"){
  if(mode==="guide"){revealRadio();return;}
  try{localStorage.setItem("freqIntroSeen","1");}catch{}
  showWelcome();
}
function showIntro(index=0,mode:"signin"|"guide"="signin"){
  index=Math.min(storySteps.length-1,Math.max(0,index));const step=storySteps[index];
  const {content,foot,frame,copy,top,heading}=shell("intro",step.title,step.description);
  const accent=["little things.","One frequency.","close."][index];
  heading.replaceChildren(document.createTextNode(step.title.slice(0,-accent.length)),el("span",accent,"intro-accent"));
  frame.dataset.step=String(index);
  foot.remove();
  const brand=el("div","","intro-brand");
  if(index){
    const back=action("",()=>showIntro(index-1,mode),ChevronLeft,"intro-back");back.ariaLabel="Previous step";brand.append(back);
  }
  brand.append(brandMark());
  const skip=action(mode==="guide"?"Close":"Skip",()=>finishIntro(mode),undefined,"intro-skip");top.replaceChildren(brand,skip);
  const art=storyArt(index);content.insertBefore(art,copy);
  art.style.touchAction="pan-y";
  attachStorySwipe(art,dir=>{if(index+dir>=0&&index+dir<storySteps.length)showIntro(index+dir,mode);});
  const footer=el("div","","intro-footer");
  const dots=el("div","","intro-progress");dots.setAttribute("aria-label","Introduction progress");
  storySteps.forEach((_,n)=>{
    const dot=action("",()=>showIntro(n,mode),undefined,"intro-dot");dot.ariaLabel="Go to step "+(n+1);
    if(n===index)dot.setAttribute("aria-current","step");
    dots.append(dot);
  });
  const cta=action(index===storySteps.length-1?(mode==="guide"?"Back to radio":"Get started"):"Next",()=>index===storySteps.length-1?finishIntro(mode):showIntro(index+1,mode),undefined,"primary story-cta");
  cta.append(icon(ChevronRight,20));
  footer.append(dots,el("p","A private station, just for your family.","intro-privacy"),cta);
  content.append(footer);
}
function showSignedOut(){
  let seen=false;try{seen=localStorage.getItem("freqIntroSeen")==="1";}catch{}
  if(storedInvite()||seen)showWelcome();else showIntro();
}
function showAccountTour(){
  persistResume(true);audio.pause();close(true);showIntro(0,"guide");
}
function addShellBack(top:HTMLElement,go:()=>void){
  const brand=el("div","","intro-brand");
  const back=action("",go,ChevronLeft,"intro-back");back.ariaLabel="Back";
  brand.append(back,brandMark());top.replaceChildren(brand,el("span","PRIVATE FAMILY RADIO","session-brand-label"));
}
function guideRows(){
  const list=el("div","","session-info-list");
  for(const [glyph,title,detail] of [
    [Mic,"Record your day","A voice drop takes less than a minute. Share only when you're ready."],
    [Radio,"Listen together","One daily radio broadcast, in your family's chosen language."],
    [Reply,"Keep it personal","Reply privately to a voice, or revisit a cassette in your archive."]
  ] as const){
    const row=el("div","","session-info-row"),badge=el("span","","session-info-icon"),copy=el("div");
    badge.append(icon(glyph,21));copy.append(el("strong",title),el("small",detail));row.append(badge,copy);list.append(row);
  }
  return list;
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
  try {return inviteCode(localStorage.getItem("invite")||"");}catch{return "";}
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
function showFailure(detail="Check your connection and try again."){
  const {content,copy}=shell("error","You’re off the air.",detail,"Unable to connect");
  const loss=el("div","","editorial-notice offline-art");loss.append(icon(Radio,28),el("strong","NO SIGNAL"),el("span","Let's get you connected."));
  content.insertBefore(loss,copy);
  shellActions(content).append(action("Try again",()=>init(),ChevronRight,"primary"));
}
function showWelcome(note=""){
  const invited=Boolean(storedInvite());
  const {content,copy,top}=shell("signin",invited?"Your family is waiting.":"On the same frequency.",
    invited?"Your private invitation is ready. Sign in to join your family.":"The people you love, on one private frequency.","Welcome to FREQ.");
  content.insertBefore(storyArt(invited?2:0,true),copy);
  if(!invited){const about=action("How it works",()=>showIntro(),undefined,"intro-skip");top.replaceChildren(brandMark(),about);}
  const email=input(signInEmail,"email");email.name="email";email.autocomplete="email";email.placeholder="you@example.com";email.spellcheck=false;
  const fields=sessionForm(content,[field("Email address",email)],"Send sign-in link",async()=>{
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
}
function showEmailSent(){
  const {content,copy,top}=shell("email-sent","Check your inbox.","Open the sign-in link on the device and browser where you want to listen.","One more step");
  addShellBack(top,()=>showWelcome());
  const receipt=el("div","","editorial-notice receipt-art");
  const badge=el("span","","notice-icon");badge.append(icon(Check,24));
  const info=el("div");info.append(el("strong","Sign-in link sent"),el("small",signInEmail));
  receipt.append(badge,info);content.insertBefore(receipt,copy.nextSibling);
  const token=input("","text");token.required=true;token.placeholder="Enter email code";token.inputMode="numeric";token.autocomplete="one-time-code";token.pattern="[0-9]{6,10}";token.maxLength=10;
  content.append(el("p","If your email includes a verification code, you can enter it here instead."));
  const verify=sessionForm(content,[field("Verification code (if provided)",token)],"Verify code",async()=>{
    if(!auth)throw new Error("Unavailable");
    const {data:result,error}=await auth.auth.verifyOtp({email:signInEmail,token:token.value.trim(),type:"email"});
    if(error)throw error;
    if(!result.session)throw new Error("No session");
    await enterAccount(result.session.user.id);
  });
  let sending=false;
  const group=shellActions(content),resend=action("Resend link",async()=>{
    if(sending||Date.now()<resendAfter||!auth)return;
    sending=true;resend.disabled=true;verify.err.textContent="";
    try{
      const {error}=await auth.auth.signInWithOtp({email:signInEmail,options:{emailRedirectTo:location.origin,shouldCreateUser:true}});
      if(error)throw error;
      resendAfter=Date.now()+30000;showEmailSent();
    }catch(error){verify.err.textContent=authError(error);}
    finally{sending=false;refreshResend();}
  },undefined,"secondary");
  function refreshResend(){const seconds=Math.max(0,Math.ceil((resendAfter-Date.now())/1000));resend.disabled=sending||seconds>0;resend.textContent=sending?"Sending…":seconds?"Resend in "+seconds+"s":"Resend link";}
  refreshResend();const interval=window.setInterval(refreshResend,1000);shellCleanup=()=>clearInterval(interval);
  group.append(resend,action("Use another email",()=>showWelcome(),undefined,"tertiary"));
}
function showDemoWelcome(){
  const {content,foot,copy}=shell("demo","Tune into something closer.","Explore a sample station with fictional voices. No hosted sign-in required.","Local demo");
  content.insertBefore(storyArt(1,true),copy);
  shellActions(content).append(action("Start demo",async()=>{
    localStorage.removeItem("freqSignedOut");localStorage.freqToken=crypto.randomUUID();await enterAccount("demo:"+localStorage.freqToken);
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
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
  const creationRequest=crypto.randomUUID();
  sessionForm(content,[field("Your display name",display),field("Station name",name),field("FM frequency",freq),field("Daily broadcast",alarm),field("Broadcast language",lang)],"Create station",async()=>{
    const currentEpoch=sessionEpoch;
    if(!display.value.trim()||!name.value.trim())throw new ApiError("Enter a display name and station name.",422);
    await api("profile",form("name",display.value.trim()));
    const id=await api("stations",{name:name.value.trim(),freq:Number(freq.value),zone,alarm:alarm.value,lang:lang.value,request_id:creationRequest});
    if(currentEpoch!==sessionEpoch)return;
    await finishStation(id);
  });
  content.append(el("p","Broadcasts follow your private station time zone. You can change this later."));
}
function showJoinStation(){
  const {content,top,copy}=shell("join","Join the family.","Use the private invitation your family shared with you.","Join station");
  addShellBack(top,()=>{if(data.stations.length){localStorage.removeItem("invite");resumeInviteError="";revealRadio();}else showStationStart();});
  const ticket=el("div","","editorial-notice join-ticket"),badge=el("span","","notice-icon");badge.append(icon(UserPlus,24));
  const info=el("div");info.append(el("strong","Private invitation"),el("small",storedInvite()?"Invitation ready to accept":"Join with a link or code"));ticket.append(badge,info);content.insertBefore(ticket,copy.nextSibling);
  const display=input(data.name==="Listener"?"":data.name);display.maxLength=32;display.setAttribute("autocomplete","nickname");display.placeholder="Your name";
  const inv=input(storedInvite());inv.autocomplete="off";inv.spellcheck=false;inv.placeholder="Invitation link or code";
  const f=sessionForm(content,[field("Your display name",display),field("Invitation",inv)],"Join station",async()=>{
    const code=inviteCode(inv.value);
    if(!code)throw new ApiError("Paste a valid invitation link or code.",422);
    const currentEpoch=sessionEpoch;
    if(!display.value.trim())throw new ApiError("Enter your display name.",422);
    await api("profile",form("name",display.value.trim()));
    const id=await api("invites/redeem",form("token",code));
    if(currentEpoch!==sessionEpoch)return;
    localStorage.removeItem("invite");resumeInviteError="";
    await finishStation(id);
  });
  if(resumeInviteError)f.err.textContent=resumeInviteError;
}
async function finishStation(id:string){
  localStorage.station=sid=id;
  try{await refresh();}
  catch{showFailure("Your station is ready. Reconnect to finish opening it.");return;}
  showFirstGuide();
}
function showFirstGuide(){
  const {content,copy}=shell("guide","You’re tuned in.","Leave a little voice drop today. Your family’s show will bring those moments together.","You're ready");
  content.insertBefore(storyArt(1),copy);
  const capsule=el("div","","guide-capsule");capsule.append(icon(Mic,18),el("span","Record when you’re ready. Nothing is sent until you share."));
  content.append(capsule);
  shellActions(content).append(action("Go to my station",()=>revealRadio(),Radio,"primary"));
}
function showShellSignout(){
  const {content}=shell("start","Sign out?","Your family’s station and recordings stay with your account.","Account");
  const group=shellActions(content);
  const yes=action("Sign out",async()=>{yes.disabled=true;try{await signOutAccount()}finally{yes.disabled=false;}},undefined,"secondary");
  group.append(yes,action("Keep me signed in",()=>showStationStart(),undefined,"tertiary"));
}
function resumeState(){
  try{
    const r=JSON.parse(localStorage.getItem("freqResume")||"null");
    if(r&&r.account===data.id&&typeof r.station==="string"&&typeof r.episode==="string"&&Number.isFinite(r.position)&&r.position>=0)return r as {account:string,station:string,episode:string,position:number};
  }catch{/* Storage unavailable or invalid. */}
  return undefined;
}
function persistResume(force=false){
  if(shuttingDown||root.dataset.session!=="ready"||!data.id||!s)return;
  if(!force&&Date.now()-lastResumeWrite<3000)return;
  if(ep&&!loaded)return;
  try{
    localStorage.setItem("freqResume",JSON.stringify({account:data.id,station:s.id,episode:ep?.id||"",position:Math.max(0,Math.min(audio.currentTime||0,duration()))}));
    localStorage.station=s.id;lastResumeWrite=Date.now();
  }catch{/* Private mode storage can be unavailable. */}
}
audio.addEventListener("timeupdate",()=>persistResume());
audio.addEventListener("pause",()=>persistResume(true));
function onBackground(){
  persistResume(true);pauseActiveRecording();audio.pause();
  for(const a of dialog.querySelectorAll("audio"))a.pause();
}
document.addEventListener("visibilitychange",()=>{if(document.hidden)onBackground();else if(root.dataset.session==="ready")void pollAccount();});
window.addEventListener("pagehide",onBackground);
window.addEventListener("freq-host-hidden",onBackground);
function revealRadio(){
  shellCleanup();shellCleanup=()=>{};shellAnimation?.cancel();++shellSeq;
  sessionShell.replaceChildren();
  root.dataset.session="ready";setView("radio");root.dataset.mode="home";
  connection(false);window.scrollTo({top:0,behavior:"auto"});
  if(!reducedMotion())ui("main").animate([{opacity:0,transform:"translateY(4px)"},{opacity:1,transform:"translateY(0)"}],{duration:280,easing:"cubic-bezier(.2,.78,.26,1)",fill:"none"});
  if(!s)showStationStart();
}
function clearAccount(){
  ++sessionEpoch;++revision;accountIdentity="";loadingAccount=undefined;clearTimeout(pollTimer);pollTimer=0;
  root.dataset.session="boot";notice.remove();notice.textContent="";clearTimeout(timer);
  pauseActiveRecording();audio.pause();key="";loaded=false;pendingSeek=undefined;
  audio.onloadedmetadata=audio.onerror=null;URL.revokeObjectURL(audio.src);audio.removeAttribute("src");audio.load();
  lockedSignIn=false;finishClose(false);
  data={id:"",name:"",stations:[],replies:[]};s=undefined;ep=undefined;sid="";eid="";owner=false;
  if(setupDone)render();
  root.dataset.captions="false";button("cc").setAttribute("aria-pressed","false");
  connection(false);
}
async function signOutAccount(){
  clearTimeout(pollTimer);shuttingDown=true;
  try{
    if(auth){const {error}=await auth.auth.signOut({scope:"local"});if(error)throw new ApiError("Couldn't sign out securely. Try again.",error.status||503);}
    clearAccount();
    for(const k of ["freqToken","station","freqResume","freqCaptionLanguage","invite"])localStorage.removeItem(k);
    preferredCaption="";captionLanguage="en-IN";signInEmail="";resumeInviteError="";
    if(auth)showWelcome();
    else{localStorage.setItem("freqSignedOut","1");showDemoWelcome();}
  }finally{shuttingDown=false;if(accountIdentity)schedulePoll();}
}
let polling=false;
function schedulePoll(){
  clearTimeout(pollTimer);if(accountIdentity&&!shuttingDown)pollTimer=window.setTimeout(()=>void pollAccount(),busy()?1500:6500);
}
async function pollAccount(){
  if(polling||!accountIdentity||shuttingDown){schedulePoll();return;}
  if(document.hidden||root.dataset.session!=="ready"){schedulePoll();return;}
  polling=true;const epoch=sessionEpoch;
  try{await refresh();if(epoch===sessionEpoch)connection(false);}
  catch(error){
    if(epoch!==sessionEpoch)return;
    if(error instanceof ApiError&&error.status===401){clearAccount();auth?showWelcome("Your session expired. Sign in again."):showDemoWelcome();}
    else connection(true);
  }finally{polling=false;schedulePoll();}
}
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
      const before=result.stations.length,invite=storedInvite();
      let joined=false;resumeInviteError="";
      // Hosted invitations are explicit even for an existing member/account.
      // Only the local synthetic demo retains automatic link acceptance.
      if(invite&&!auth){
        try{
          const id=await api("invites/redeem",form("token",invite));
          if(epoch!==sessionEpoch)return;
          localStorage.station=sid=id;localStorage.removeItem("invite");joined=true;
          result=await api("state") as State;
        }catch(error){
          if(epoch!==sessionEpoch)return;
          resumeInviteError=error instanceof ApiError?error.message:"Could not accept the invitation. Try again when connected.";
          // Keep a transient failure for an explicit retry; revoked links may be replaced.
          if(error instanceof ApiError&&error.status<500)localStorage.removeItem("invite");
        }
      }
      if(epoch!==sessionEpoch)return;
      data=result;
      if(!setupDone){setup();setupDone=true;}
      const saved=resumeState();
      const selected=result.stations.find(st=>st.id===(joined?sid:saved?.station||localStorage.station))||result.stations[0];
      sid=selected?.id||"";eid="";
      const savedEpisode=!joined&&saved&&saved.station===sid?selected?.episodes.find(e=>e.id===saved.episode&&e.status==="ready"):undefined;
      if(savedEpisode)eid=savedEpisode.id;
      render(savedEpisode?saved?.position:0);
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
    // Invitation fragments contain no identity. Leave Supabase callback
    // fragments/authorization codes untouched; the SDK validates them.
    const hash=new URLSearchParams(location.hash.slice(1));
    if(hash.has("invite")){
      const code=inviteCode(hash.get("invite")||"");
      if(code)localStorage.setItem("invite",code);
      history.replaceState({}, "", location.pathname+location.search);
    }
    const response=await fetch("/config",{cache:"no-store",signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw new Error("Config unavailable");
    const config=await response.json();
    if(epoch!==sessionEpoch)return;
    authSubscription?.unsubscribe();authSubscription=undefined;
    auth?.auth.stopAutoRefresh();
    auth=undefined;
    aiConfigured=typeof config.ai_configured==="boolean"?config.ai_configured:undefined;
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
      if(localStorage.getItem("freqSignedOut")==="1"){showDemoWelcome();return;}
      localStorage.freqToken ||= crypto.randomUUID();
      await enterAccount("demo:"+localStorage.freqToken);
    }
  }catch(error){if(epoch===sessionEpoch)showFailure();}
}
void init();

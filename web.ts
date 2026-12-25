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
  drops: { id: string; created: number; episode: string }[];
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
async function api(
  path: string,
  body?: FormData | object,
  method = body ? "POST" : "GET",
) {
  const token = auth
    ? (await auth.auth.getSession()).data.session?.access_token
    : localStorage.freqToken;
  if (!token) throw Error("Sign in to continue");
  const multipart = body instanceof FormData;
  const r = await fetch("/" + path, {
    method,
    cache: "no-store",
    headers: {
      "X-Freq": "1",
      Authorization: "Bearer " + token,
      ...(body && !multipart ? { "Content-Type": "application/json" } : {}),
    },
    body: multipart ? body : JSON.stringify(body),
  });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    throw Error(
      typeof d.detail === "string"
        ? d.detail
        : "Request failed. Please try again.",
    );
  }
  return path.startsWith("audio/") ? r.blob() : r.json();
}
// The same checked language profiles drive the server's STT/TTS/translation.
import languageProfiles from "./languages.json";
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
let data: State,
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
let closing = 0;
let lockedSignIn = false;
let opener: HTMLElement | undefined;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function setView(view: "radio" | "replies" | "archive" | "settings") {
  root.dataset.freqscreen = view;
  const ids = ["radio", "inbox", "archive"];
  const selected = view === "archive" ? 2 : view === "replies" ? 1 : 0;
  ids.forEach((id, i) => {
    if (i === selected) button(id).setAttribute("aria-current", "page");
    else button(id).removeAttribute("aria-current");
  });
}
function finishClose(restoreFocus = true) {
  clearTimeout(closing);
  closing = 0;
  cleanup();
  cleanup = () => {};
  if (dialog.open) dialog.close();
  delete dialog.dataset.closing;
  article.replaceChildren();
  setView("radio");
  if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
}
function close(immediate = false) {
  if (lockedSignIn) return;
  cleanup();
  cleanup = () => {};
  if (immediate || !dialog.open || reducedMotion() || dialog.dataset.variant === "page") {
    finishClose(!immediate);
    return;
  }
  if (closing) return;
  dialog.dataset.closing = "true";
  closing = window.setTimeout(() => finishClose(), 160);
}
function select(id: string, e = "", t = 0) {
  localStorage.station = sid = id;
  eid = e;
  root.dataset.mode = e ? "broadcast" : "home";
  close(true);
  render(t);
  window.scrollTo({ top: 0, behavior: "auto" });
}
function selectPanel(title: string) {
  if (!title) {
    close(true);
    root.dataset.mode = "home";
    window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
    return;
  }
  if (!data) return;
  if (!s && !["Profile", "New station", "Stations", "Inbox"].includes(title))
    title = "Stations";
  if (!owner && title === "Station settings") title = "My recordings";
  if (!owner && title === "Invite family") title = "Members";
  panel(title);
}
root.addEventListener("click", (event) => {
  const trigger = (event.target as Element).closest<HTMLElement>("[data-ui][data-panel]");
  if (trigger) {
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
  if (!dialog.open && !lockedSignIn) finishClose(false);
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
function setup() {
  installRange("seek","Seek");
  installRange("level","Volume");
  // The supplied FREQ. wordmark is five editable, exactly traced vector shapes
  // (including the R and Q counters), not a substituted typeface or header image.
  const wordmark=document.createElementNS("http://www.w3.org/2000/svg","svg");
  wordmark.setAttribute("class","freq-wordmark");wordmark.setAttribute("viewBox","2.4 4.5 272.4 67.9");wordmark.setAttribute("aria-hidden","true");wordmark.setAttribute("focusable","false");
  const letterforms=document.createElementNS("http://www.w3.org/2000/svg","path");
  letterforms.setAttribute("fill","currentColor");letterforms.setAttribute("fill-rule","evenodd");
  letterforms.setAttribute("d","M228.00 4.92 L220.00 6.79 L214.00 9.66 L209.31 13.00 L204.67 18.00 L202.59 21.00 L198.64 29.00 L194.49 40.00 L193.22 46.00 L193.16 50.00 L193.68 53.00 L194.96 56.00 L196.48 58.00 L199.00 60.22 L202.35 62.00 L210.00 64.08 L222.00 64.51 L227.00 72.08 L243.00 72.17 L244.16 71.00 L239.50 63.00 L239.33 62.00 L248.00 56.53 L252.31 52.00 L254.46 49.00 L257.43 43.00 L263.37 28.00 L264.32 24.00 L264.27 18.00 L263.49 15.00 L261.00 11.00 L257.43 8.00 L254.00 6.31 L248.00 4.90 L244.00 4.61Z M38.00 5.89 L33.00 7.36 L27.00 10.73 L24.00 13.44 L20.62 18.00 L2.49 62.00 L2.44 63.00 L3.00 63.45 L19.00 63.43 L21.10 60.00 L27.93 43.00 L29.00 42.21 L61.00 42.17 L62.48 40.00 L64.46 35.00 L65.90 31.00 L65.68 30.00 L65.00 29.68 L35.00 29.66 L33.83 29.00 L35.76 24.00 L36.97 22.00 L39.00 20.08 L43.00 18.52 L73.00 18.24 L74.34 17.00 L78.94 6.00 L78.00 5.15 L44.00 5.24Z M84.00 5.93 L78.81 17.00 L59.63 63.00 L61.00 63.43 L76.00 63.45 L78.11 60.00 L84.00 45.79 L85.00 44.88 L86.00 44.77 L93.00 44.80 L96.00 44.89 L97.44 46.00 L102.87 60.00 L105.00 63.36 L122.00 63.49 L122.58 63.00 L122.40 62.00 L114.82 45.00 L115.00 44.29 L116.00 43.57 L121.70 42.00 L127.00 39.06 L130.16 36.00 L133.30 32.00 L135.42 28.00 L137.43 21.00 L137.34 16.00 L136.00 12.29 L134.00 9.75 L131.47 8.00 L129.00 6.80 L125.00 5.75 L86.00 5.32Z M162.00 5.95 L158.00 7.15 L153.00 9.74 L149.06 13.00 L145.83 17.00 L143.17 22.00 L133.83 45.00 L132.57 51.00 L133.31 56.00 L136.08 60.00 L139.34 62.00 L143.00 63.21 L149.00 63.64 L181.00 63.56 L182.00 62.85 L183.24 60.00 L186.39 52.00 L186.00 51.21 L158.00 50.89 L153.00 50.15 L151.82 49.00 L151.28 47.00 L153.30 41.00 L154.00 40.28 L155.00 40.17 L187.07 40.00 L188.14 39.00 L191.97 30.00 L192.00 28.74 L191.00 28.31 L160.00 28.28 L159.45 28.00 L159.14 27.00 L160.71 23.00 L162.16 21.00 L164.00 19.54 L168.00 18.37 L199.00 17.89 L200.22 16.00 L204.21 6.00 L203.00 5.25 L197.00 5.24 L169.00 5.23Z M229.00 17.87 L226.00 18.67 L222.00 20.70 L219.62 23.00 L216.66 28.00 L212.54 38.00 L211.02 44.00 L211.59 48.00 L214.00 50.29 L217.00 51.17 L226.00 51.22 L229.00 51.11 L232.00 50.25 L234.79 49.00 L237.00 47.30 L240.47 42.00 L246.13 27.00 L246.22 22.00 L244.00 19.20 L241.00 18.10 L237.00 17.60Z M96.00 18.42 L93.88 22.00 L90.00 32.07 L102.00 32.51 L110.00 32.47 L112.00 32.04 L114.31 31.00 L117.00 28.79 L118.24 27.00 L119.26 24.00 L119.35 22.00 L118.55 20.00 L116.00 18.49Z M263.00 49.84 L261.00 50.60 L258.61 53.00 L256.79 59.00 L256.71 60.00 L257.60 62.00 L259.00 63.33 L261.00 63.96 L267.00 64.08 L270.00 63.33 L272.47 61.00 L274.29 57.00 L274.71 54.00 L274.16 52.00 L273.00 50.70 L271.00 49.77Z");wordmark.append(letterforms);ui("logo").replaceChildren(wordmark);
  ui("mark").replaceChildren("FREQ", el("b", "."));
  mark("radio", Radio);
  mark("archive", CassetteTape);
  mark("inbox", Reply);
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
  ui("speaker").textContent = p?.name || "Ready to record";
  const art = ui("art");
  const avatar = p?.author ? initial(p.name) : "";
  if (art.dataset.avatar !== avatar) {
    art.dataset.avatar = avatar;
    art.replaceChildren(avatar || icon(AudioLines, 20));
    art.setAttribute("aria-hidden", "true");
  }
  ui("details").textContent =
    ep && p
      ? date(ep.day) +
        " · " +
        (ep.parts.indexOf(p) + 1) +
        " of " +
        ep.parts.length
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
  ui("words").textContent=(p?.host?p.host+"  ":"")+(text||"Captions unavailable");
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
function render(jump?: number) {
  s = data.stations.find((x) => x.id === sid) || data.stations[0];
  owner = s?.owner === data.id;
  ep = episodes().find((e) => e.id === eid) || episodes()[0];
  ui("profile").textContent = initial(data.name);
  ui("station").textContent = s ? "PRIVATE STATION" : "CHOOSE STATION";
  ui("station").ariaLabel = s ? "Choose station · " + s.name : "Choose or create a station";
  ui("station").title = s ? s.name + " · choose station" : "Choose a station";
  ui("members").replaceChildren(memberGlyph());
  ui("schedule-members").replaceChildren();
  if (s) {
    const count = s.members.length + " member" + (s.members.length === 1 ? "" : "s");
    ui("members").append(el("span", count, "sr-only"));
    ui("schedule-members").setAttribute("aria-label", count + " in this station");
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
  ui("invite").hidden = !owner;
  ui("alarm").replaceChildren(
    icon(Clock3, 15),
    s
      ? busy()
        ? "Preparing broadcast…"
        : "Daily broadcast at " + s.alarm + " · " + s.zone
      : "No station selected",
  );
  button("broadcast").hidden = !owner;
  button("broadcast").disabled = busy();
  button("broadcast").textContent =
    s?.episodes[0]?.status === "failed" ? "Retry broadcast" : "Broadcast now";
  digits(s?.freq || "");
  ui("lcd-station").textContent = s?.name || "Choose a station";
  ui("schedule-title").replaceChildren(el("span",busy() ? "Broadcast in progress" : "Tonight’s broadcast","schedule-title-text"));
  root.dataset.broadcastBusy = String(busy());
  ui("schedule-meta").textContent = s
    ? busy() ? "Mixing today’s episode"
    : s.pending ? s.pending + " recording" + (s.pending === 1 ? "" : "s") + " queued"
    : "No new recordings queued"
    : "Create a station to begin";
  ui("tape-name").textContent = ep ? s!.name : "Blank tape";
  ui("tapefoot").textContent = ep ? clock(duration()) : "—";
  ui("cassette-date").textContent = ep ? date(ep.day) : "No cassette loaded";
  ui("cassette-length").textContent = ep ? clock(duration()) + " • " + ep.parts.length + " segments" : "—";
  button("previous").disabled = button("next").disabled = !ep;
  button("record").disabled = !s;
  button("eject").disabled = !s;
  button("archive-link").disabled = !s;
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
  const n = ++revision;
  const result = await api("state");
  if (n === revision) {
    const previous = s?.id;
    data = result;
    render();
    if (previous && previous !== s?.id && dialog.open) close();
  }
}
async function remove(path: string, question: string, title: string) {
  if (!confirm(question)) return;
  await api(path, undefined, "DELETE");
  await refresh();
  panel(title);
}
function panel(title: string) {
  cleanup();
  cleanup = () => {};
  clearTimeout(closing);
  closing = 0;
  delete dialog.dataset.closing;
  const view = title === "Inbox" ? "replies" : title === "Cassettes" ? "archive" :
    title === "Station settings" || title === "New station" ? "settings" : "radio";
  const variant = view === "radio" ? "sheet" : "page";
  if (dialog.open && dialog.dataset.variant !== variant) dialog.close();
  dialog.dataset.variant = variant;
  dialog.dataset.sheet = title;
  setView(view);
  const head = el("div", "", "row sheet-heading");
  const heading = el("h2", title === "Inbox" ? "Private replies" : title === "Cassettes" ? "Cassette archive" : title === "Station settings" ? "Your station" : title);
  heading.id = "panel-title";
  head.append(heading);
  if (!lockedSignIn) {
    const exit = action("", () => close(), X, "close-sheet");
    exit.ariaLabel = "Close";
    head.append(exit);
  }
  article.replaceChildren(head);
  if (!dialog.open) {
    if (variant === "page") dialog.show();
    else dialog.showModal();
  }
  if (variant === "page") {
    window.scrollTo({ top: 0, behavior: "auto" });
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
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
  if (title === "Sign in") {
    const email = input("", "email");
    append(field("Email address", email));
    primary("Email sign-in link", async () => {
      if (!email.reportValidity()) return;
      const { error } = await auth!.auth.signInWithOtp({
        email: email.value,
        options: { emailRedirectTo: location.origin },
      });
      message(error?.message || "Open the sign-in link in this browser.");
    });
  }
  if (title === "Stations") {
    for (const st of data.stations)
      item(
        st.freq + " FM · " + st.name,
        () => select(st.id),
        st === s ? Check : Radio,
      );
    primary("New station", () => panel("New station"), Plus);
  }
  if (title === "Profile") {
    const name = input(data.name);
    name.maxLength = 32;
    append(field("Display name", name));
    primary("Save profile", async () => {
      if (!name.reportValidity()) return;
      await api("profile", form("name", name.value));
      await refresh();
      close();
    });
    if (!auth)
      say(
        "Local demo · Mum and Dad are synthetic voices. This browser stores your access key. Signing out loses access to this demo account.",
      );
    item("Sign out", async () => {
      if (!auth && !confirm("Lose access to this local account?")) return;
      await auth?.auth.signOut();
      localStorage.removeItem("freqToken");
      location.reload();
    });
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
    name.maxLength = 36;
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
    append(
      frequency,
      field("Station name", name),
      field("Daily broadcast", alarm),
      field("Time zone", zone),
      field("Broadcast language", lang),
      el("p", "Host narration and translated captions use this language. Original and English captions are also available when consented and processed.", "language-help"),
    );
    if (edit) {
      item("Members", () => panel("Members"), Users);
      item("Private invite link", () => panel("Invite family"), UserPlus);
    }
    primary(edit ? "Save settings" : "Create station", async () => {
      if (![name, freq, zone, alarm].every((n) => n.reportValidity())) return;
      const id = await api(edit ? base() + "/settings" : "stations", {
        name: name.value,
        freq: +freq.value,
        zone: zone.value,
        alarm: alarm.value,
        lang: lang.value,
      });
      await refresh();
      select(id);
    });
    if (edit)
      item(
        "My recordings (" + edit.drops.length + ")",
        () => panel("My recordings"),
        Mic,
      );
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
    if (!data.replies.length) append(el("p", "No private replies yet. Reply while listening to a family member’s recording.", "empty-state"));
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
    item("My profile", () => panel("Profile"), Users);
  }
  if (title === "Invite family") {
    say("Each link works for 24 hours and up to five new members.");
    primary("Create invite link", async () => {
      const token = await api(base() + "/invites", {});
      await refresh();
      panel(title);
      const link = input(location.origin + "/#invite=" + token);
      link.readOnly = true;
      link.onfocus = () => link.select();
      append(link);
      primary(
        "Copy link",
        async () => {
          await navigator.clipboard.writeText(link.value);
          message("Link copied");
        },
        Copy,
      );
    });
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
      hardware3D.attach(tile, "archive");
    }
    if (grid.childElementCount) append(grid);
  }
  if (title === "My recordings") {
    if (!s.drops.length) say("No recordings yet.");
    for (const d of s.drops)
      row(
        new Date(d.created * 1000).toLocaleDateString() +
          " · " +
          (d.episode ? "On tape" : "Queued"),
        "Delete",
        () =>
          remove(
            "drops/" + d.id,
            "Delete this recording and related replies? Downloaded copies cannot be recalled.",
            title,
          ),
      );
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
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close();
    ctx = undefined;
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
      rec.ondataavailable = (e) => chunks.push(e.data);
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
              f.set("consent", String(consent.checked));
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
async function init() {
  setup();
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.has("invite")) {
    localStorage.invite = hash.get("invite");
    history.replaceState({}, "", location.pathname);
  }
  const config = await (await fetch("/config")).json();
  if (config.url) {
    auth = createClient(config.url, config.key);
    if (!(await auth.auth.getSession()).data.session) {
      lockedSignIn = true;
      panel("Sign in");
      return;
    }
  } else localStorage.freqToken ||= crypto.randomUUID();
  if (localStorage.invite) {
    try {
      localStorage.station = sid = await api(
        "invites/redeem",
        form("token", localStorage.invite),
      );
      message("Station joined");
    } catch (e) {
      message(String(e));
    }
    delete localStorage.invite;
  }
  await refresh();
  if (!s) panel("New station");
  async function poll() {
    try {
      if (!document.hidden) await refresh();
    } catch {
      message("Connection lost. Retrying…");
    } finally {
      setTimeout(poll, busy() ? 1500 : 6500);
    }
  }
  setTimeout(poll, 4000);
}
run(init);

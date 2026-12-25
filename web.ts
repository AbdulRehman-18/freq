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
const languages = { "en-IN": "English", "hi-IN": "हिन्दी", "kn-IN": "ಕನ್ನಡ" };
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
let captionLanguage = "en-IN";
const langTabs = el("div", "", "language-tabs");
langTabs.setAttribute("role", "group");
langTabs.setAttribute("aria-label", "Caption language");
for (const [id, label] of Object.entries(languages)) {
  const tab = action(label, () => {
    captionLanguage = id;
    for (const b of langTabs.querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b === tab));
    update();
  });
  tab.setAttribute("aria-pressed", String(id === captionLanguage));
  langTabs.append(tab);
}
ui("transcript").prepend(langTabs);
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
function rotary(node: HTMLButtonElement, change: (delta: number) => void, click: () => void, step: number) {
  let pointer: number | undefined, last: number | undefined, remainder=0, moved=false;
  let downX=0, downY=0;
  const angle=(ev: PointerEvent) => {
    const r=node.getBoundingClientRect();
    return polar(ev.clientX,ev.clientY,r.x+r.width/2,r.y+r.height/2,Math.min(r.width,r.height)/2);
  };
  node.onpointerdown=ev=>{
    if (pointer!==undefined || ev.button!==0) return;
    pointer=ev.pointerId; node.setPointerCapture(pointer);
    last=angle(ev); remainder=0; moved=false; downX=ev.clientX; downY=ev.clientY;
    node.dataset.turning="true";
  };
  node.onpointermove=ev=>{
    if(pointer!==ev.pointerId) return;
    if(Math.hypot(ev.clientX-downX,ev.clientY-downY)>6) moved=true;
    const next=angle(ev);
    if(next===undefined) { last=undefined; return; }
    if(last!==undefined){
      const result=detents(remainder,turnDelta(last,next),step);
      remainder=result.remainder;
      if(result.steps){moved=true;change(result.steps);}
    }
    last=next;
  };
  const finish=(ev: PointerEvent)=>{
    if(pointer!==ev.pointerId) return;
    pointer=undefined;last=undefined;remainder=0;delete node.dataset.turning;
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
function setup() {
  installRange("seek","Seek");
  installRange("level","Volume");
  ui("logo").replaceChildren("FREQ", el("b", "."));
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
  rotary(dial,tune,()=>button("station").click(),34);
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
  const cap = p?.captions || {},
    first = Object.entries(cap)[0];
  ui("words").textContent =
    (p?.host ? p.host + "  " : "") +
    (cap[captionLanguage] ||
      (first ? first.join(" · ") : "Captions unavailable"));
}
function digits(f: string) {
  const n = ui("digits");
  n.replaceChildren();
  n.ariaLabel = f || "No station tuned";
  if (!f) {
    button("dial").ariaLabel = "Choose station";
    n.textContent = "—";
    ui("scale").style.removeProperty("--freq");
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
  ui("dial").firstElementChild!.setAttribute(
    "style",
    "transform:rotate(" + dialRotation(+f) + "deg)",
  );
}
function render(jump?: number) {
  s = data.stations.find((x) => x.id === sid) || data.stations[0];
  owner = s?.owner === data.id;
  ep = episodes().find((e) => e.id === eid) || episodes()[0];
  ui("profile").textContent = initial(data.name);
  ui("station").textContent = s ? "PRIVATE STATION" : "CHOOSE STATION";
  ui("station").ariaLabel = s ? "Choose station · " + s.name : "Choose or create a station";
  ui("station").title = s ? s.name + " · choose station" : "Choose a station";
  ui("members").replaceChildren(icon(Users,23));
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
        image.textContent = "";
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
  ui("schedule-title").textContent = busy() ? "Broadcast in progress" : "Tonight's broadcast";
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
    updateDial();
    screen.append(reads, stationName);
    hardware.append(screen, knob);
    const labels = el("div", "", "row scale-caption");
    labels.append(el("span", "88 MHz"), el("span", "108 MHz"));
    frequency.append(hardware, range, labels);
    append(
      frequency,
      field("Station name", name),
      field("Daily broadcast", alarm),
      field("Time zone", zone),
      field("Host language", lang),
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
          lang = language(),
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

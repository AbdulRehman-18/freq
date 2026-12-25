import {
  Radio,
  CassetteTape,
  Inbox,
  UserPlus,
  ChevronDown,
  Settings2,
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
document.body.append(dialog, notice);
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
const captionLang = language();
captionLang.ariaLabel = "Caption language";
ui("transcript").prepend(captionLang);
captionLang.onchange = update;
let data: State,
  s: Station | undefined,
  ep: Episode | undefined,
  sid = localStorage.station || "",
  eid = "",
  key = "",
  loaded = false,
  owner = false;
let cleanup: Run = () => {},
  revision = 0;
const base = () => "stations/" + s!.id;
const episodes = () => s?.episodes.filter((e) => e.status === "ready") || [];
const current = () =>
  ep?.parts.find((p) => p.end > audio.currentTime + 0.0001) || ep?.parts.at(-1);
const duration = () => ep?.parts.at(-1)?.end || 0;
const busy = () => ["working", "queued"].includes(s?.episodes[0]?.status || "");
const close = () => dialog.close();
function select(id: string, e = "", t = 0) {
  localStorage.station = sid = id;
  eid = e;
  close();
  render(t);
}
function selectPanel(title: string) {
  if (!title) {
    if (dialog.open) dialog.close();
    window.scrollTo({ top: 0, behavior: "smooth" });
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
  const trigger = (event.target as Element).closest<HTMLElement>(
    "[data-panel]",
  );
  if (trigger) selectPanel(trigger.dataset.panel || "");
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
  cleanup();
  cleanup = () => {};
  article.replaceChildren();
};
function setup() {
  ui("logo").replaceChildren(icon(AudioLines, 30), "FREQ", el("b", "."));
  ui("mark").replaceChildren("FREQ", el("b", "."));
  mark("radio", Radio);
  mark("archive", CassetteTape);
  mark("inbox", Inbox);
  mark("invite", UserPlus, 16);
  for (const [id, node] of Object.entries({
    settings: Settings2,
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
  ui("dial").replaceChildren(el("i"));
  for (const c of ["tl", "tr", "bl", "br"])
    ui("case").append(el("i", "", "screw " + c));
  ui("signal").prepend(el("i"));
  button("play").onclick = () =>
    run(async () => {
      if (!ep) return button("record").click();
      if (!loaded) return message("Audio is loading");
      if (!audio.paused) return audio.pause();
      if (audio.currentTime === 0 || audio.ended)
        api("episodes/" + ep.id + "/listen", {}).catch(() => {});
      await audio.play();
    });
  button("previous").onclick = () => skip(-1);
  button("next").onclick = () => skip(1);
  const gain = slider("level"),
    seek = slider("seek");
  gain.value = "75";
  audio.volume = 0.75;
  gain.oninput = () => {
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
  let start = 0,
    drag = false;
  function tune(delta: number) {
    if (!s || data.stations.length < 2) return button("station").click();
    const list = data.stations;
    select(list[(list.indexOf(s) + delta + list.length) % list.length].id);
  }
  dial.onpointerdown = (e) => {
    dial.setPointerCapture(e.pointerId);
    start = e.clientX - e.clientY;
    drag = false;
  };
  dial.onpointermove = (e) => {
    if (!dial.hasPointerCapture(e.pointerId)) return;
    const d = e.clientX - e.clientY - start;
    if (Math.abs(d) > 34) {
      start += d;
      drag = true;
      tune(Math.sign(d));
    }
  };
  dial.onclick = (e) => {
    if (!drag || !e.detail) button("station").click();
  };
  dial.onkeydown = (e) => {
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      tune(["ArrowUp", "ArrowRight"].includes(e.key) ? 1 : -1);
    }
  };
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
}
function skip(delta: number) {
  if (!ep || !loaded) return;
  audio.currentTime =
    ep.parts[ep.parts.indexOf(current()!) + delta]?.start || 0;
  update();
}
function update() {
  const p = current(),
    t = Math.min(audio.currentTime, duration()),
    seek = slider("seek");
  ui("speaker").textContent = p?.name || "Ready to record";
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
  seek.disabled = !ep;
  seek.style.setProperty("--progress", (100 * t) / (duration() || 1) + "%");
  button("reply").disabled = !p?.author || p.author === data?.id;
  const cap = p?.captions || {},
    first = Object.entries(cap)[0];
  ui("words").textContent =
    (p?.host ? p.host + "  " : "") +
    (cap[captionLang.value] ||
      (first ? first.join(" · ") : "Captions unavailable"));
}
function digits(f: string) {
  const n = ui("digits");
  n.replaceChildren();
  n.ariaLabel = f;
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
  ui("scale").style.setProperty("--freq", (+f - 88) * 5 + "%");
  ui("dial").firstElementChild!.setAttribute(
    "style",
    "transform:rotate(" + ((+f - 98) * 12 + 34) + "deg)",
  );
}
function render(jump?: number) {
  s = data.stations.find((x) => x.id === sid) || data.stations[0];
  owner = s?.owner === data.id;
  ep = episodes().find((e) => e.id === eid) || episodes()[0];
  ui("profile").textContent = initial(data.name);
  ui("station").replaceChildren(
    s?.name || "Create a station",
    icon(ChevronDown, 22),
  );
  ui("members").replaceChildren();
  if (s) {
    for (const p of s.members.slice(0, 4))
      ui("members").append(el("i", initial(p.name)));
    ui("members").append(
      el(
        "span",
        s.members.length + " member" + (s.members.length === 1 ? "" : "s"),
      ),
    );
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
  digits(s?.freq || "98.3");
  ui("tape-name").textContent = ep ? s!.name : "Blank tape";
  const next = ep ? ep.id + ep.revision : "";
  if (next !== key) {
    key = next;
    loaded = false;
    audio.pause();
    URL.revokeObjectURL(audio.src);
    audio.removeAttribute("src");
    audio.load();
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
        audio.src = URL.createObjectURL(blob);
        loaded = true;
        if (jump) audio.currentTime = jump;
      });
    }
  } else if (loaded && jump !== undefined) audio.currentTime = jump;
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
  const head = el("div", "", "row");
  const exit = action("", close, X);
  exit.ariaLabel = "Close";
  head.append(el("h2", title), exit);
  article.replaceChildren(head);
  if (!dialog.open) dialog.showModal();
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
    append(
      field("Station name", name),
      field("FM frequency", freq),
      field("Daily broadcast", alarm),
      field("Time zone", zone),
      field("Host language", lang),
    );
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
    if (!data.replies.length) say("Private voice replies will appear here.");
    for (const r of data.replies) {
      const player = el("audio");
      player.controls = true;
      append(
        el(
          "strong",
          r.sender === data.id ? "To " + r.to_name : "From " + r.from_name,
        ),
      );
      item(date(r.day) + " · " + clock(r.pos) + " ↗", () => {
        const part = data.stations
          .find((x) => x.id === r.station)
          ?.episodes.find((x) => x.id === r.episode)
          ?.parts.find((x) => x.id === r.source);
        if (part) select(r.station, r.episode, part.start + r.pos);
        else message("Source unavailable");
      });
      append(player);
      run(async () => {
        const blob = await api("audio/" + r.id);
        if (active) urls.push((player.src = URL.createObjectURL(blob)));
      });
    }
  }
  if (!s) return;
  if (title === "Members")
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
    if (!episodes().length) say("Your first broadcast will appear here.");
    for (const e of episodes())
      item(
        date(e.day) + " · " + s.name,
        () => select(s!.id, e.id),
        e === ep ? Check : CassetteTape,
      );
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
  const info = el(
    "p",
    p
      ? "Private reply to " + p.name + " at " + clock(offset)
      : "Share up to 60 seconds with your station.",
  );
  const bar = el("div", "", "meter"),
    fill = el("i"),
    area = el("div", "", "take");
  bar.append(fill);
  article.append(info, area);
  let active = true,
    preview = "",
    stream: MediaStream | undefined,
    m: MediaRecorder | undefined,
    ctx: AudioContext | undefined,
    timer = 0;
  function release() {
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
    fill.style.width = "0";
    area.replaceChildren(bar, action("Start recording", start, Mic, "primary"));
  }
  async function start() {
    area.replaceChildren(el("p", "Waiting for microphone…"));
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
        area.replaceChildren(player);
        if (!p) {
          const option = field(
            "Allow Sarvam to process this recording for captions, translations and host narration.",
            consent,
          );
          option.className = "opt";
          area.append(field("Spoken language", lang), option);
        }
        const buttons = el("div", "", "row"),
          discard = action("Discard", reset, Trash2);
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
      };
      const end = action("Stop", stop, Square, "primary"),
        elapsed = el("span", "0:00");
      end.append(elapsed);
      rec.start();
      area.replaceChildren(bar, end);
      const begin = performance.now();
      timer = window.setInterval(() => {
        const t = (performance.now() - begin) / 1000;
        elapsed.textContent = clock(t);
        a.getByteTimeDomainData(buf);
        fill.style.width =
          Math.min(100, Math.max(...buf.map((v) => Math.abs(v - 128))) * 3) +
          "%";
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
      panel("Sign in");
      dialog.onclose = () => panel("Sign in");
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

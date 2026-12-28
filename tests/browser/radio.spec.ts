import { test, expect, type Page } from "@playwright/test";
test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  },
});
const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:4187";
const ui = (p: Page, id: string) => p.locator('[data-ui="' + id + '"]');
const click = (p: Page, id: string) => ui(p, id).click();
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();
async function record(p: Page, reply = false) {
  await click(p, reply ? "reply" : "record");
  await btn(p, "Start recording");
  await expect(
    p.locator("dialog").getByText("0:01", { exact: true }).last(),
  ).toBeVisible();
  await p.getByRole("button", { name: /Stop/ }).click();
  await expect(p.locator("dialog .recording-preview-player")).toBeVisible();
  await btn(p, reply ? "Send privately" : "Share with station");
  await expect(p.locator("dialog")).not.toBeVisible();
}
test("two listeners exchange a recording and a private reply", async ({
  browser,
  page,
}) => {
  test.setTimeout(100000);
  const other = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  const errors: string[] = [];
  for (const p of [page, other])
    p.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  await expect(ui(page, "speaker")).toHaveText("Mum");
  await click(page, "play");
  await expect(ui(page, "elapsed")).toHaveText("0:01");
  await click(page, "play");
  await click(page, "next");
  await expect(ui(page, "speaker")).toHaveText("Dad");
  await click(page, "cc");
  await expect(ui(page, "words")).toContainText("bicycle");
  await click(page, "invite");
  await btn(page, "Create invite link");
  const link = await page.locator("dialog input").inputValue();
  await btn(page, "Close");
  await other.goto(link);
  await expect(ui(other, "members")).toContainText("4 members");
  await record(other);
  await click(page, "broadcast");
  await expect(ui(page, "speaker")).toHaveText("Alex", { timeout: 15000 });
  await expect(ui(page,"cassette-length")).toContainText("1 segment");
  await click(page,"archive-link");
  await expect(page.locator(".archive-tile")).toHaveCount(2);
  await expect(page.locator(".archive-tile.archive-current")).toHaveCount(1);
  await btn(page,"Close");
  await click(page, "play");
  await expect(ui(page, "play")).toHaveText("PAUSE");
  await record(page, true);
  await other.reload();
  await expect(ui(other, "speaker")).toHaveText("Alex");
  await click(other, "inbox");
  await expect(other.locator("dialog audio")).toHaveAttribute("src", /^blob:/);
  await btn(other, "Close");
  // Actual sender-only reply deletion, through the existing Inbox UI.
  await click(page,"inbox");await expect(page.getByRole("button",{name:"Delete sent reply",exact:true})).toBeVisible();
  page.once("dialog",d=>d.accept());
  await btn(page,"Delete sent reply");
  await expect(page.getByText("No private replies yet.",{exact:true})).toBeVisible();
  await btn(page,"Close");
  await other.reload();await click(other,"inbox");
  await expect(other.getByText("No private replies yet.",{exact:true})).toBeVisible();
  await btn(other,"Close");
  await click(other, "settings");
  other.on("dialog", (d) => d.accept());
  await btn(other, "Delete");
  await expect(ui(other, "speaker")).toHaveText("Mum");
  await btn(other, "Close");
  const stationId=await other.evaluate(()=>localStorage.getItem("station"));
  await click(other,"members");await btn(other,"Leave station");
  await expect.poll(()=>other.evaluate(async(id)=>{
    const response=await fetch("/state",{headers:{"X-Freq":"1",Authorization:"Bearer "+localStorage.freqToken}});
    const result=await response.json();
    return result.stations.some((station:{id:string})=>station.id===id);
  },stationId)).toBe(false);
  await click(page, "eject");
  await expect(page.locator("dialog")).toContainText("Family Chaos FM");
  expect(errors).toEqual([]);
  await other.close();
});

test("denied microphone, retry, 15-second preview and discard", async ({
  page,
}) => {
  test.setTimeout(45000);
  await page.addInitScript(() => {
    const capture = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    let first = true;
    navigator.mediaDevices.getUserMedia = (opts) => {
      if (first) {
        first = false;
        return Promise.reject(new DOMException("Denied", "NotAllowedError"));
      }
      return capture(opts);
    };
  });
  await page.goto(origin);
  await expect(ui(page, "speaker")).toHaveText("Mum");
  await click(page, "record");
  await btn(page, "Start recording");
  await expect(page.getByRole("status")).toContainText("Allow microphone");
  await btn(page, "Start recording");
  await expect(page.getByText("0:15", { exact: true })).toBeVisible({
    timeout: 20000,
  });
  await page.getByRole("button", { name: /Stop/ }).click();
  const preview = page.locator("dialog audio");
  await preview.evaluate((n: HTMLAudioElement) => n.play());
  await expect
    .poll(() => preview.evaluate((n: HTMLAudioElement) => n.currentTime))
    .toBeGreaterThan(0.05);
  await btn(page, "Discard");
  await expect(preview).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Start recording" }),
  ).toBeVisible();
});

test("compact navigation, accessible sheets and consent with reduced motion", async ({ page }) => {
  test.setTimeout(30000);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(origin);
  await expect(ui(page, "speaker")).toHaveText("Mum");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const nav = ui(page, "nav");
  await expect(ui(page, "radio")).toHaveAttribute("aria-current", "page");
  expect(await nav.evaluate(n => getComputedStyle(n, "::before").transitionDuration)).toBe("0s");
  await click(page, "archive");
  await expect(ui(page, "archive")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Cassette archive" })).toBeVisible();
  await expect(page.locator("dialog")).toHaveAttribute("data-variant", "page");
  await click(page, "inbox");
  await expect(ui(page, "inbox")).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No private replies yet.", { exact: false })).toBeVisible();
  await click(page, "radio");
  await expect(page.locator("dialog")).not.toBeVisible();
  await expect(ui(page, "radio")).toHaveAttribute("aria-current", "page");
  await click(page, "settings");
  await page.getByLabel("FM frequency dial").fill("101.3");
  await expect(page.getByRole("spinbutton", {name: "FM frequency", exact: true})).toHaveValue("101.3");
  await btn(page, "Save settings");
  await expect(page.locator("dialog")).not.toBeVisible();
  await expect(ui(page, "digits")).toHaveAttribute("aria-label", "101.3");
  await click(page, "record");
  await btn(page, "Start recording");
  await expect(page.getByText("0:01", { exact: true })).toBeVisible();
  await btn(page, "Stop");
  await expect(page.locator("dialog .recording-preview-player")).toBeVisible();
  await expect(page.getByRole("checkbox", {name: /Allow Sarvam/})).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog")).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("independent hardware controls, polar dial, compact landscape and live LED", async ({page}) => {
  await page.addInitScript(()=>{
    const original=Intl.DateTimeFormat.prototype.resolvedOptions;
    Intl.DateTimeFormat.prototype.resolvedOptions=function(){return {...original.call(this),timeZone:"Asia/Calcutta"};};
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin);
  await expect(ui(page,"digits")).toHaveAttribute("aria-label","98.3");
  const qa=process.env.FREQ_QA_DIR;
  if(qa) await page.screenshot({animations:"disabled",path:qa+"/mobile-home.png"});
  await click(page,"station");
  await btn(page,"New station");
  await expect(page.getByLabel("Time zone",{exact:true})).toHaveValue("Asia/Kolkata");
  await page.getByLabel("Station name",{exact:true}).fill("Lake House");
  await page.getByLabel("FM frequency dial").fill("101.3");
  await btn(page,"Create station");
  await expect(ui(page,"digits")).toHaveAttribute("aria-label","101.3");
  const savedZone=await page.evaluate(async()=>{
    const response=await fetch("/state",{headers:{"X-Freq":"1",Authorization:"Bearer "+localStorage.freqToken}});
    const d=await response.json();return d.stations.find((s:{name:string})=>s.name==="Lake House").zone;
  });
  expect(savedZone).toBe("Asia/Kolkata");
  const dial=ui(page,"dial");
  await dial.focus(); await page.keyboard.press("Home");
  await expect(ui(page,"digits")).toHaveAttribute("aria-label","98.3");
  const r=await dial.boundingBox();
  if(!r) throw Error("Dial not visible");
  const x=r.x+r.width/2,y=r.y+r.height/2,R=Math.min(r.width,r.height)*.34;
  await page.mouse.move(x,y-R); await page.mouse.down();
  await page.mouse.move(x+R*.72,y-R*.72,{steps:6});
  await page.mouse.up();
  await expect(ui(page,"digits")).toHaveAttribute("aria-label","101.3");
  await expect(page.locator("dialog")).not.toBeVisible();
  await click(page,"settings");
  if(qa) await page.screenshot({animations:"disabled",path:qa+"/mobile-settings.png"});
  const knob=page.getByRole("button",{name:"Tune station frequency with arrows or drag"});
  await knob.focus(); await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("spinbutton",{name:"FM frequency",exact:true})).toHaveValue("101.4");
  await btn(page,"Save settings");
  await expect(ui(page,"digits")).toHaveAttribute("aria-label","101.4");
  await click(page,"record");
  if(qa) await page.screenshot({animations:"disabled",path:qa+"/mobile-recorder.png"});
  await btn(page,"Start recording");
  await expect(ui(page,"root")).toHaveAttribute("data-recording","true");
  await expect(ui(page,"record")).toHaveAttribute("aria-pressed","true");
  await expect(page.getByText("0:01",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Stop",exact:true}).click();
  await expect(ui(page,"root")).toHaveAttribute("data-recording","false");
  await btn(page,"Discard"); await page.keyboard.press("Escape");
  await expect(page.locator("dialog")).not.toBeVisible();
  await dial.focus(); await page.keyboard.press("Home");
  await expect(ui(page,"digits")).toHaveAttribute("aria-label","98.3");
  await dial.blur();
  for(const [width,height,name] of [[320,720,"narrow"],[844,390,"landscape"],[1440,900,"desktop"]] as const){
    await page.setViewportSize({width,height});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    const bounds=await dial.boundingBox(), plate=await ui(page,"case").boundingBox();
    expect(bounds && plate && bounds.x>=plate.x && bounds.x+bounds.width<=plate.x+plate.width+1).toBeTruthy();
    if(qa) await page.screenshot({animations:"disabled",path:qa+"/"+name+".png"});
  }
});

test("standalone host background stops microphone and retains the unshared preview", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin);
  await expect(ui(page,"speaker")).toHaveText("Mum");
  await click(page,"record");
  await btn(page,"Start recording");
  await expect(ui(page,"root")).toHaveAttribute("data-recording","true");
  await expect(page.getByText("0:01",{exact:true})).toBeVisible();
  await page.evaluate(()=>window.dispatchEvent(new Event("freq-host-hidden")));
  await expect(ui(page,"root")).toHaveAttribute("data-recording","false");
  await expect(page.locator("dialog .recording-preview-player")).toBeVisible();
  await expect(page.getByRole("checkbox",{name:/Allow Sarvam/})).not.toBeChecked();
  await btn(page,"Discard");
  await expect(page.locator("dialog audio")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog")).not.toBeVisible();
});


test("withdraw AI consent from the existing My recordings flow, with no live AI traffic",async({page})=>{
  test.setTimeout(45000);
  // Synthetic config capability only; actual API/SQLite/media remain the fixture.
  await page.route("**/config",route=>route.fulfill({json:{mode:"demo",url:"",key:"",ai_configured:true}}));
  await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
  await click(page,"record");await btn(page,"Start recording");
  await expect(page.locator("dialog").getByText("0:01",{exact:true}).last()).toBeVisible();
  await page.getByRole("button",{name:/Stop/}).click();
  await expect(page.locator("dialog .recording-preview-player")).toBeVisible();
  const consent=page.getByRole("checkbox",{name:/Allow Sarvam/});
  await expect(consent).not.toBeChecked();await consent.check();
  await btn(page,"Share with station");
  await expect(page.locator("dialog")).not.toBeVisible();
  await click(page,"settings");
  await page.getByRole("button",{name:/My recordings/}).click();
  await expect(page.getByRole("button",{name:"Withdraw AI consent",exact:true})).toBeVisible();
  page.once("dialog",d=>d.accept());
  await btn(page,"Withdraw AI consent");
  await expect(page.getByRole("button",{name:"Withdraw AI consent",exact:true})).toHaveCount(0);
  await expect(page.getByText("AI consent withdrawn",{exact:true})).toBeVisible();
  const consentValues=await page.evaluate(async()=>{
    const response=await fetch("/state",{headers:{"X-Freq":"1",Authorization:"Bearer "+localStorage.freqToken}});
    const state=await response.json();
    return state.stations.flatMap((s:{drops:Array<{consent:number}>})=>s.drops.map(d=>d.consent));
  });
  expect(consentValues).toContain(0);expect(consentValues).not.toContain(1);
});

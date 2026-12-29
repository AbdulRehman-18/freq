import {test,expect,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator(`[data-ui="${id}"]`);
const sheet=(p:Page)=>p.locator("dialog[open]");
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]}});
const sentinel={freqToken:"never-touch-token",station:"real-station-sentinel",invite:"fixtureInviteSentinelXYZ",freqResume:'{"account":"real-sentinel","station":"real-station-sentinel","episode":"private-sentinel","position":42}',freqCaptionLanguage:"hi-IN","sb-fake-auth-token":"existing-fixture-session"};
async function proof(page:Page,name:string){
 if(process.env.FREQ_SAMPLE_PROOF){await page.screenshot({path:process.env.FREQ_SAMPLE_PROOF+"/"+name+".png",animations:"disabled"});}
}
test("public sample plays real fictional cassette without auth, private storage, mic, writes or provider calls",async({page})=>{
 test.setTimeout(90000);
 const blocked:string[]=[],errors:string[]=[],audioRequests:string[]=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.addInitScript(values=>{
  for(const [key,value] of Object.entries(values))localStorage.setItem(key,value);
  const d=navigator.mediaDevices;
  if(d)Object.defineProperty(d,"getUserMedia",{value:async()=>{(window as any).__reviewerMicRequests=((window as any).__reviewerMicRequests||0)+1;throw new Error("Unexpected microphone request");}});
 },sentinel);
 await page.route("**/*",async route=>{
  const r=route.request(),u=new URL(r.url());
  if(u.origin!==origin||r.method()!=="GET"||!(u.pathname==="/"||u.pathname.startsWith("/assets/")||u.pathname.startsWith("/fonts/"))){blocked.push(r.method()+" "+u.pathname);return route.abort();}
  if(u.pathname.endsWith(".mp3")){audioRequests.push(u.pathname);expect(r.headers()["authorization"]).toBeUndefined();}
  return route.continue();
 });
 await page.goto(origin+"/?demo=sample");
 await expect(ui(page,"root")).toHaveAttribute("data-session","ready");
 await expect(page.getByLabel("Read-only sample station")).toBeVisible();
 await expect(ui(page,"station")).toHaveText("SAMPLE STATION");
 await expect(ui(page,"speaker")).toHaveText("Mum");
 await expect(ui(page,"seek")).toBeEnabled();
 await expect(ui(page,"case")).toHaveAttribute("data-hardware-renderer","webgl");
 await expect(ui(page,"door")).toHaveAttribute("data-hardware-renderer","webgl");
 await expect(ui(page,"play")).toHaveAttribute("aria-label","Play");
 expect(audioRequests).toEqual(["/fonts/reviewer-sample.25e27cfc8ee4.mp3"]);
 await proof(page,"sample-home-390");
 await ui(page,"play").click();
 await expect(ui(page,"play")).toHaveAttribute("aria-label","Pause");
 await expect.poll(async()=>Number(await ui(page,"seek").inputValue())).toBeGreaterThan(.1);
 await ui(page,"play").click();
 await expect(ui(page,"play")).toHaveAttribute("aria-label","Play");
 await ui(page,"cc").click();
 await expect(ui(page,"words")).toContainText("tomatoes");
 await ui(page,"next").click();
 await expect(ui(page,"speaker")).toHaveText("Dad");
 await expect(ui(page,"words")).toContainText("bicycle");
 await expect(ui(page,"next")).toBeDisabled();
 await ui(page,"words").scrollIntoViewIfNeeded();await proof(page,"sample-captions-390");
 await page.getByRole("button",{name:"Open Mum contributions",exact:true}).click();
 await expect(sheet(page)).toContainText("Mum");
 const result=sheet(page).locator("button").filter({hasText:"Dec 1, 2026"});await expect(result.first()).toBeVisible();
 await result.first().click();await expect(ui(page,"speaker")).toHaveText("Mum");
 await expect(ui(page,"play")).toHaveAttribute("aria-label","Play");
 await ui(page,"archive").click();await expect(sheet(page).locator(".archive-tile")).toHaveCount(1);
 await proof(page,"sample-archive-390");
 await sheet(page).locator(".archive-tile").click();
 for(const id of ["record","quick-record","settings"]){
  await ui(page,id).click();
  await expect(sheet(page).getByRole("heading",{name:"Sample preview"})).toBeVisible();
  await expect(sheet(page).getByRole("link",{name:"Open full FREQ."})).toHaveAttribute("href","/");
  await expect(sheet(page).getByText("Nothing is uploaded",{exact:false})).toBeVisible();
  await sheet(page).getByRole("button",{name:"Close",exact:true}).click();
 }
 await ui(page,"inbox").click();await expect(sheet(page)).toContainText("Private voice notes and replies");
 await sheet(page).getByRole("button",{name:"New private voice note",exact:true}).click();
 await expect(sheet(page).getByRole("heading",{name:"Sample preview"})).toBeVisible();
 await sheet(page).getByRole("button",{name:"Close",exact:true}).click();
 for(const size of [{width:320,height:720},{width:1440,height:900}]){
  await page.setViewportSize(size);await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
  await expect(page.getByLabel("Read-only sample station")).toBeVisible();await proof(page,"sample-home-"+size.width);
 }
 const storage=await page.evaluate(()=>Object.fromEntries(Object.keys(localStorage).map(k=>[k,localStorage.getItem(k)])));
 expect(storage).toEqual(sentinel);expect(await page.evaluate(()=>((window as any).__reviewerMicRequests||0))).toBe(0);
 expect(blocked).toEqual([]);expect(errors).toEqual([]);
 await expect(page.getByRole("link",{name:"Exit sample",exact:true})).toHaveAttribute("href","/");
});
test("hosted signed-out onboarding offers sample before requesting an email or touching an account",async({page})=>{
 let config=0,authWrites=0;
 await page.route("**/*",async route=>{
  const u=new URL(route.request().url());
  if(u.origin!==origin)return route.abort();
  if(u.pathname==="/config"){config++;return route.fulfill({json:{mode:"hosted",url:origin+"/",key:"fixture-publishable",ai_configured:false}});}
  if(u.pathname.includes("/auth/")&&route.request().method()!=="GET"){authWrites++;return route.abort();}
  return route.continue();
 });
 await page.goto(origin);
 const sample=page.getByRole("link",{name:"Listen to a sample station — no sign-in"});
 await expect(sample).toBeVisible();await proof(page,"sample-entry-390");
 await page.setViewportSize({width:320,height:720});await expect(sample).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 await proof(page,"sample-entry-320");
 await sample.click();await expect(page.getByLabel("Read-only sample station")).toBeVisible();
 expect(config).toBe(1);expect(authWrites).toBe(0);
 // An invitation takes precedence even if someone has appended the demo query.
 await page.goto(origin+"/?demo=sample#invite=FixtureInviteCode123456");
 await expect(page.getByRole("heading",{name:"Your family is waiting."})).toBeVisible();
 await expect(page.getByLabel("Read-only sample station")).toBeHidden();
 expect(config).toBe(2);expect(authWrites).toBe(0);
 expect(new URL(page.url()).search).toBe("");
 await page.reload();await expect(page.getByRole("heading",{name:"Your family is waiting."})).toBeVisible();
 expect(config).toBe(3);expect(authWrites).toBe(0);
});

// The radio may advance its scrubber several times each second, but the
// currently visible speaker/caption/duration must not be replaced on every tick.
test("stable playback copy does not churn while the fictional audio advances",async({page})=>{
  await page.route("**/*",async route=>{const r=route.request(),u=new URL(r.url());
    return u.origin===origin&&r.method()==="GET"&&(u.pathname==="/"||u.pathname.startsWith("/assets/")||u.pathname.startsWith("/fonts/"))?route.continue():route.abort();
  });
  await page.goto(origin+"/?demo=sample");
  await expect(ui(page,"seek")).toBeEnabled();
  await expect(ui(page,"speaker")).toHaveText("Mum");
  await ui(page,"play").click();
  await expect.poll(async()=>Number(await ui(page,"seek").inputValue())).toBeGreaterThan(.1);
  const metrics=await page.evaluate(async()=>{
    const ids=["speaker","words","duration","elapsed","details"] as const;
    const counts=Object.fromEntries(ids.map(id=>[id,0])) as Record<typeof ids[number],number>;
    const observers=ids.map(id=>{const observer=new MutationObserver(changes=>counts[id]+=changes.length);
      observer.observe(document.querySelector(`[data-ui="${id}"]`)!,{childList:true,subtree:true,characterData:true});return observer;});
    const seek=document.querySelector<HTMLInputElement>('[data-ui="seek"]')!;
    const start=Number(seek.value);await new Promise(resolve=>setTimeout(resolve,2300));
    const advanced=Number(seek.value)-start;for(const observer of observers)observer.disconnect();
    return {counts,advanced};
  });
  console.log("Stable playback mutation counts",JSON.stringify(metrics));
  expect(metrics.advanced).toBeGreaterThan(1);
  expect(metrics.counts.speaker).toBe(0);expect(metrics.counts.words).toBe(0);
  expect(metrics.counts.duration).toBe(0);expect(metrics.counts.details).toBe(0);
  expect(metrics.counts.elapsed).toBeLessThanOrEqual(4);
  await ui(page,"play").click();await ui(page,"next").click();
  await expect(ui(page,"speaker")).toHaveText("Dad");await expect(ui(page,"words")).toContainText("bicycle");
});

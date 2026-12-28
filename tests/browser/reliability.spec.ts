import {test,expect,type Page,type BrowserContext} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]}});

async function createStation(page:Page,name:string){
  await ui(page,"station").click();await btn(page,"New station").click();
  await page.getByLabel("Station name",{exact:true}).fill(name);
  await page.getByLabel("FM frequency dial").fill("103.3");
  await page.getByLabel("Daily broadcast",{exact:true}).fill("23:59");
  await btn(page,"Create station").click();
  await expect(ui(page,"lcd-station")).toHaveText(name);
  await expect(page.locator("dialog[open]")).toBeHidden();
}
async function captured(page:Page,reply=false){
  await ui(page,reply?"reply":"record").click();
  await btn(page,"Start recording").click();
  await expect(page.locator("dialog").getByText("0:01",{exact:true}).last()).toBeVisible();
  await btn(page,"Stop").click();
  await expect(page.locator("dialog .recording-preview-player")).toBeVisible();
}
const state=(page:Page)=>page.evaluate(async()=>{
  const r=await fetch("/state",{headers:{"X-Freq":"1",Authorization:"Bearer "+localStorage.freqToken}});
  if(!r.ok)throw Error("Fixture state failed");return r.json();
});

test("cold-start HTML and explicit audio retry recover without stale playback",async({page})=>{
  test.setTimeout(45000);
  let cfg=0,audioRequests=0;
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/config",r=>++cfg===1?r.fulfill({status:200,contentType:"text/html",body:"<html>Fixture cold start</html>"}):r.continue());
  await page.route("**/audio/*",r=>++audioRequests===1?r.fulfill({status:200,contentType:"text/html",body:"<html>Fixture not audio</html>"}):r.continue());
  await page.goto(origin);
  await expect(page.getByText("The radio server may be waking up.",{exact:false})).toBeVisible();
  await expect(ui(page,"main")).toBeHidden();await btn(page,"Try again").click();
  await expect(ui(page,"details")).toHaveText("Audio unavailable · tap Play");
  await expect(page.getByRole("alert")).toContainText("Cassette unavailable");
  expect(audioRequests).toBe(1);
  await ui(page,"play").click();
  await expect(ui(page,"seek")).toBeEnabled({timeout:15000});
  expect(audioRequests).toBe(2);
  await expect(ui(page,"play")).toHaveText("PLAY"); // Retry must not autoplay.
  await ui(page,"play").click();
  await expect(ui(page,"play")).toHaveText("PAUSE");
  await expect(ui(page,"elapsed")).not.toHaveText("0:00",{timeout:8000});
  await ui(page,"play").click();
  await expect(ui(page,"play")).toHaveText("PLAY");
  // A regenerated cassette retains its ID but changes revision; the old
  // position must not seek into a different set of authorized segments.
  const prior=await page.evaluate(()=>JSON.parse(localStorage.getItem("freqResume")||"null"));
  expect(prior.revision).toBeGreaterThan(0);
  expect(prior.position).toBeGreaterThan(0);
  await page.route("**/state",async r=>{
    const response=await r.fetch(),payload=await response.json();
    for(const station of payload.stations)for(const ep of station.episodes)if(ep.id===prior.episode)ep.revision+=1;
    return r.fulfill({response,json:payload});
  });
  await page.reload();
  await expect(ui(page,"seek")).toBeEnabled({timeout:15000});
  await expect(ui(page,"elapsed")).toHaveText("0:00");
  await expect(ui(page,"play")).toHaveText("PLAY");
  expect(errors).toEqual([]);
});

test("late audio error from an earlier station selection cannot corrupt the current cassette",async({page})=>{
  test.setTimeout(45000);
  let count=0,release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  await page.route("**/audio/*",async r=>{
    if(++count===1){await gate;return r.fulfill({status:503,json:{detail:"Old fixture request failed"}});}
    return r.continue();
  });
  try{
    await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
    await expect(ui(page,"details")).toHaveText("Loading cassette…");
    await createStation(page,"Synthetic quiet station");
    await ui(page,"dial").focus();await page.keyboard.press("Home");
    await expect(ui(page,"lcd-station")).toHaveText("Family Chaos FM");
    await expect(ui(page,"seek")).toBeEnabled({timeout:15000});
    expect(count).toBe(2);
  }finally{release();}
  await page.waitForTimeout(200);
  await expect(ui(page,"details")).not.toHaveText("Audio unavailable · tap Play");
  await expect(ui(page,"seek")).toBeEnabled();
  await ui(page,"play").click();await expect(ui(page,"play")).toHaveText("PAUSE");
});

test("archive exposes an older failed cassette and retries its exact episode ID",async({page})=>{
  let retries=0,ordinary=0;
  const fake="fixture-failed-old-episode";
  await page.route("**/state",async r=>{
    const response=await r.fetch(),payload=await response.json();
    payload.stations[0].episodes.push({id:fake,day:"2026-12-01",revision:2,status:retries?"queued":"failed",parts:[]});
    return r.fulfill({response,json:payload});
  });
  await page.route("**/episodes/"+fake+"/retry",r=>{
    retries++;return r.fulfill({json:fake});
  });
  await page.route("**/stations/*/episodes*",r=>{if(r.request().method()==="POST")ordinary++;return r.continue();});
  await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
  await ui(page,"archive").click();
  await expect(page.getByText("Unfinished broadcasts",{exact:true})).toBeVisible();
  await btn(page,"Retry Dec 1, 2026").click();
  await expect(page.getByText("Unfinished broadcasts",{exact:true})).toHaveCount(0);
  expect(retries).toBe(1);expect(ordinary).toBe(0);
});

test("two new isolated listeners create, invite, record, broadcast and reply with fake provider",async({browser,page})=>{
  test.skip(process.env.FREQ_MOCK_AI!=="1","Requires explicitly isolated fake-provider worker, not ordinary local server");
  test.setTimeout(90000);
  const guestContext:BrowserContext=await browser.newContext({viewport:{width:390,height:844},timezoneId:"UTC"});
  const guest=await guestContext.newPage();
  const errors:string[]=[];
  for(const p of [page,guest])p.on("pageerror",e=>errors.push(e.message));
  try{
    await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
    await createStation(page,"Fixture Family FM");
    const ownerState=await state(page);
    const sid=ownerState.stations.find((s:any)=>s.name==="Fixture Family FM").id;
    await ui(page,"invite").click();await btn(page,"Create invite link").click();
    const invite=await page.locator("dialog input[readonly]").inputValue();
    await btn(page,"Close").click();
    await guest.goto(origin);await expect(ui(guest,"speaker")).toHaveText("Mum");
    expect((await state(guest)).id).not.toBe(ownerState.id);
    await ui(guest,"station").click();await btn(guest,"Join a station").click();
    await guest.getByLabel("Invitation",{exact:true}).fill(invite);
    await btn(guest,"Join station").click();
    await expect(ui(guest,"lcd-station")).toHaveText("Fixture Family FM");
    await expect(ui(guest,"members")).toContainText("2 members");
    await captured(guest);
    const consent=guest.getByRole("checkbox",{name:/Allow Sarvam/});
    await expect(consent).toBeEnabled();await expect(consent).not.toBeChecked();await consent.check();
    // The confirmed upload succeeds while a subsequent state read fails.
    // The preview must close with a success receipt rather than reupload.
    let uploads=0,failRefresh=false,failedRead=false;
    await guest.route("**/stations/*/drops",async r=>{uploads++;const response=await r.fetch();failRefresh=true;await r.fulfill({response});});
    await guest.route("**/state",r=>{
      if(failRefresh){failRefresh=false;failedRead=true;return r.fulfill({status:503,json:{detail:"Fixture delayed state"}});}
      return r.continue();
    });
    await btn(guest,"Share with station").click();
    await expect(guest.locator("dialog[open]")).toBeHidden();
    await expect(guest.getByRole("status").filter({hasText:"Recording queued for the next broadcast"})).toBeVisible();
    expect(uploads).toBe(1);expect(failedRead).toBe(true);
    const guestState=await state(guest);
    expect(guestState.stations.find((s:any)=>s.id===sid).drops).toHaveLength(1);
    await page.reload();
    await expect(ui(page,"lcd-station")).toHaveText("Fixture Family FM");
    await ui(page,"broadcast").click();
    await expect(page.locator(".host-status")).toHaveText("Host included",{timeout:25000});
    await expect(ui(page,"speaker")).toHaveText("FREQ.");
    await expect(ui(page,"seek")).toBeEnabled();await expect(ui(page,"details")).toContainText("Host");
    if(process.env.FREQ_PHASE4_PROOF)await page.screenshot({path:process.env.FREQ_PHASE4_PROOF+"/mocked-host-390.png"});
    const aired=(await state(page)).stations.find((s:any)=>s.id===sid).episodes;
    expect(aired).toHaveLength(1);
    expect(aired[0].parts).toHaveLength(2);
    expect(aired[0].parts[0].id).toMatch(/^host-/);
    expect(aired[0].parts[0].end).toBeGreaterThan(0);
    expect(aired[0].parts[1].start).toBeCloseTo(aired[0].parts[0].end,6);
    expect(aired[0].parts[1].captions["en-IN"]).toBe("Fictional fixture transcript");
    await ui(page,"play").click();await expect(ui(page,"play")).toHaveText("PAUSE");
    await expect(ui(page,"details")).toContainText("Now playing · Host");
    await ui(page,"play").click();await ui(page,"next").click();
    await expect(ui(page,"reply")).toBeEnabled();
    await captured(page,true);
    await expect(page.getByRole("checkbox",{name:/Allow Sarvam/})).toHaveCount(0);
    await btn(page,"Send privately").click();
    await expect(page.locator("dialog[open]")).toBeHidden();
    await guest.reload();await expect(ui(guest,"lcd-station")).toHaveText("Fixture Family FM");
    await ui(guest,"inbox").click();
    await expect(guest.locator("dialog audio")).toHaveAttribute("src",/^blob:/);
    expect((await state(guest)).replies).toHaveLength(1);
    if(process.env.FREQ_PHASE4_PROOF)await guest.screenshot({path:process.env.FREQ_PHASE4_PROOF+"/mocked-private-reply-390.png"});
    expect(errors).toEqual([]);
  }finally{await guestContext.close();}
});

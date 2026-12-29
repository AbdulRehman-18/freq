import {test,expect,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]}});
async function proof(page:Page,name:string){
  const dir=process.env.FREQ_PHASE5_PROOF;
  if(dir){await page.waitForTimeout(400);await page.screenshot({path:dir+"/"+name+".png",animations:"disabled"});}
}
async function station(page:Page,name:string){
  await ui(page,"station").click();await btn(page,"New station").click();
  await page.getByLabel("Station name",{exact:true}).fill(name);
  await page.getByLabel("FM frequency dial").fill("104.1");
  await page.getByLabel("Daily broadcast",{exact:true}).fill("23:59");
  const header=page.locator("dialog .sheet-heading");
  await expect(header.getByRole("button",{name:"Create station",exact:true})).toBeVisible();
  const button=await btn(page,"Create station").boundingBox(),nav=await ui(page,"nav").boundingBox();
  expect(button&&nav&&button.y+button.height<nav.y).toBeTruthy();
  await proof(page,"01-new-station-"+page.viewportSize()?.width);
  await btn(page,"Create station").click();
  await expect(ui(page,"lcd-station")).toHaveText(name);
  await expect(page.locator("dialog[open]")).toBeHidden();
}
test("server-derived slot, accessible transport, compact create and actionable empty states",async({page})=>{
  test.setTimeout(45000);
  await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
  await expect(ui(page,"alarm")).toContainText("Next slot");
  await expect(page.locator(".schedule-countdown")).toContainText("In ");
  await expect(ui(page,"level")).toHaveAttribute("aria-valuetext","75 percent");
  await ui(page,"level").fill("32");await expect(ui(page,"level")).toHaveAttribute("aria-valuetext","32 percent");
  await ui(page,"mute").click();await expect(ui(page,"mute")).toHaveAttribute("aria-label","Unmute");
  await expect(ui(page,"level")).toHaveValue("0");
  await ui(page,"mute").click();await expect(ui(page,"level")).toHaveValue("32");
  await expect(ui(page,"mute")).toHaveAttribute("aria-pressed","false");
  await page.setViewportSize({width:320,height:720});
  for(const id of ["previous","next","eject","mute"]){
    // The existing tactile press/release animation temporarily scales an active button.
    await expect.poll(async()=>{const b=await ui(page,id).boundingBox();return !!b&&b.width>=43.9&&b.height>=43.9;},{message:`${id}: resting touch target`}).toBe(true);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await station(page,"Fixture Evening FM");
  await expect(ui(page,"alarm")).toContainText("23:59");
  await expect(ui(page,"alarm")).toContainText("UTC");
  await ui(page,"archive").click();
  await expect(page.getByText("Your first broadcast will appear here.",{exact:true})).toBeVisible();
  await expect(page.locator("dialog[open]").getByRole("button",{name:"Record a voice drop",exact:true})).toBeVisible();await proof(page,"02-empty-archive-320");
  await page.locator("dialog[open]").getByRole("button",{name:"Record a voice drop",exact:true}).click();
  await expect(page.getByText("To Fixture Evening FM · up to 60 seconds",{exact:true})).toBeVisible();
  await btn(page,"Close").click();
  await ui(page,"inbox").click();await expect(btn(page,"Back to radio")).toBeVisible();await proof(page,"03-empty-replies-320");
  await btn(page,"Back to radio").click();await expect(page.locator("dialog[open]")).toBeHidden();
  await page.setViewportSize({width:1440,height:900});
  await expect(ui(page,"alarm")).toContainText("Next slot");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(1440);
  await proof(page,"04-desktop");
});
test("real invite expiry, join error, confirmed share status and recipient preview",async({page,browser})=>{
  test.setTimeout(75000);
  const guest=await browser.newPage({viewport:{width:390,height:844},timezoneId:"UTC"});
  try{
    await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
    await station(page,"Fixture Listening FM");
    await ui(page,"invite").click();await expect(page.getByText("Link validity",{exact:true})).toBeVisible();
    await expect(page.getByText("No active links.",{exact:false})).toBeVisible();
    // A confirmed new link must remain copyable when a following state read fails.
    let writes=0,failRead=false,readFailed=false;
    await page.route("**/stations/*/invites",async r=>{
      if(r.request().method()!=="POST")return r.continue();
      writes++;const response=await r.fetch();failRead=true;await r.fulfill({response});
    });
    await page.route("**/state",r=>{
      if(failRead){failRead=false;readFailed=true;return r.fulfill({status:503,json:{detail:"Fixture unavailable"}});}
      return r.continue();
    });
    await btn(page,"Create invite link").click();
    const link=await page.getByLabel("Private invite link").inputValue();
    expect(link).toMatch(/^http:\/\/127\.0\.0\.1:4187\/#invite=/);expect(writes).toBe(1);
    await expect(page.getByText("Private link ready",{exact:true})).toBeVisible();
    await expect.poll(()=>readFailed).toBe(true);
    await btn(page,"Close").click();await page.reload();await expect(ui(page,"lcd-station")).toHaveText("Fixture Listening FM");
    await ui(page,"invite").click();
    await expect(page.getByText("5 uses left",{exact:false})).toBeVisible();
    await expect(page.getByText("Expires in",{exact:false})).toBeVisible();
    await proof(page,"05-active-invite-390"); // reopened view has no raw token
    await btn(page,"Close").click();
    await guest.goto(origin);await expect(ui(guest,"speaker")).toHaveText("Mum");
    await ui(guest,"station").click();await btn(guest,"Join a station").click();
    await guest.getByLabel("Invitation",{exact:true}).fill("invalid");await btn(guest,"Join station").click();
    await expect(guest.getByText("Use a valid FREQ. invitation link or code.")).toBeVisible();
    await guest.getByLabel("Invitation",{exact:true}).fill("FakeExpiredInvite_123456");await btn(guest,"Join station").click();
    await expect(guest.getByText("Ask the station owner for a new link.",{exact:false})).toBeVisible();
    await guest.getByLabel("Invitation",{exact:true}).fill(link);await btn(guest,"Join station").click();
    await expect(ui(guest,"lcd-station")).toHaveText("Fixture Listening FM");
    await expect(ui(guest,"members")).toHaveAttribute("aria-label","2 station members");
    await ui(guest,"settings").click();
    await expect(guest.locator("dialog[open]").getByRole("heading",{name:"Station details",exact:true})).toBeVisible();
    await expect(guest.locator("dialog[open]").getByText("Fixture Listening FM · 104.1 FM",{exact:true})).toBeVisible();
    await expect(guest.getByRole("button",{name:"Save settings",exact:true})).toHaveCount(0);
    await btn(guest,"Close").click();
    await ui(guest,"record").click();await expect(guest.getByText("To Fixture Listening FM · up to 60 seconds")).toBeVisible();
    await btn(guest,"Start recording").click();await guest.locator("dialog").getByText("0:01",{exact:true}).last().waitFor();
    await btn(guest,"Stop").click();await expect(guest.getByText("Recording preview · not shared yet")).toBeVisible();
    await expect(guest.getByRole("checkbox",{name:/Allow Sarvam/})).not.toBeChecked();
    await proof(guest,"06-record-preview-390");
    await btn(guest,"Share with station").click();await expect(guest.locator("dialog[open]")).toBeHidden();
    await page.reload();await expect(ui(page,"lcd-station")).toHaveText("Fixture Listening FM");
    await expect(page.locator(".member-face[data-pending=true]")).toHaveCount(1);
    await expect(page.locator(".member-face[data-pending=true]")).toContainText("Queued");
    await expect(ui(page,"schedule-meta")).toContainText("1 recording queued");
    await proof(page,"07-real-queued-status-390");
    await ui(page,"invite").click();await expect(page.getByText("4 uses left",{exact:false})).toBeVisible();
    await btn(page,"Close").click();
    await ui(page,"broadcast").click();await expect(page.locator(".host-status")).toHaveText("No host · AI off",{timeout:25000});
    await expect(page.locator(".member-face[data-pending=true]")).toHaveCount(0);
    await expect(page.locator(".schedule-countdown")).toContainText("In ");
    await ui(page,"profile").click();await btn(page,"Sign out").click();await expect(page.getByText("This is a local demo.",{exact:false})).toBeVisible();
    await btn(page,"Cancel").click();await expect(page.getByRole("heading",{name:"Profile"})).toBeVisible();
  }finally{await guest.close();}
});

import {test,expect,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]}});
async function shot(page:Page,name:string){if(process.env.FREQ_MEMORY_PROOF){await page.waitForTimeout(400);await page.screenshot({path:process.env.FREQ_MEMORY_PROOF+'/'+name+'.png',animations:"disabled"});}}
test("opted-in story uses real search API, timestamp seek, Prism review and revocation",async({page})=>{
  test.skip(process.env.FREQ_MOCK_AI!=="1"||process.env.FREQ_MOCK_MEMORY!=="1","Requires explicitly isolated fake-provider worker and API");test.setTimeout(90000);
  page.on("dialog",dialog=>void dialog.accept());
  await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
  await ui(page,"station").click();await btn(page,"New station").click();
  await page.getByLabel("Station name",{exact:true}).fill("Fixture Memory FM");await page.getByLabel("Daily broadcast",{exact:true}).fill("23:59");await btn(page,"Create station").click();await expect(ui(page,"lcd-station")).toHaveText("Fixture Memory FM");
  await ui(page,"record").click();await btn(page,"Start recording").click();await expect(btn(page,"Stop")).toBeVisible({timeout:10000});await expect.poll(async()=>{const value=(await page.locator("dialog .record-clock").textContent())||"";return /^0:[0-5][0-9]$/.test(value)&&value!=="0:00";},{timeout:10000,message:"Actual positive recording elapsed time"}).toBe(true);await btn(page,"Stop").click();
  const ai=page.getByRole("checkbox",{name:/Allow Sarvam/}),memory=page.getByRole("checkbox",{name:/Include this recording in Memory Finder/});
  await expect(memory).toBeDisabled();await expect(memory).not.toBeChecked();await ai.check();await expect(memory).toBeEnabled();await memory.check();await shot(page,"01-consent");
  await btn(page,"Share with station").click();await expect(page.locator("dialog[open]")).toBeHidden();await ui(page,"broadcast").click();await expect(page.locator(".host-status")).toHaveText("Host included",{timeout:30000});
  await ui(page,"settings").click();await btn(page,"My recordings (1)").click();await expect(page.getByText("Shared in Memory Finder",{exact:true})).toBeVisible();
  await expect(page.getByLabel("Story topic")).toHaveValue("uncategorized");await btn(page,"Suggest topic").click();await expect(page.getByLabel("Story topic")).toHaveValue("memories");await expect(page.getByText("Suggested: Memories.",{exact:false})).toBeVisible();await shot(page,"02-prism-suggestion");
  await btn(page,"Save topic").click();await expect(page.getByLabel("Story topic")).toHaveValue("memories");await btn(page,"Close").click();await page.locator("dialog[open]").waitFor({state:"hidden"});
  await ui(page,"archive").click();await btn(page,"Memory Finder").click();await page.getByLabel("Find a memory").fill("fictional");await btn(page,"Search by words").click();await expect(page.locator(".memory-results button")).toHaveCount(1);await expect(page.locator(".memory-status")).toContainText("Keyword matches");
  await page.getByLabel("Find a memory").fill("an old family anecdote");await btn(page,"Search by meaning").click();await expect(page.locator(".memory-status")).toContainText("Meaning and keyword matches");await expect(page.locator(".memory-results button")).toHaveCount(1);await expect(page.locator(".memory-results")).toContainText("Fictional fixture transcript");await expect(page.locator(".memory-results")).toContainText("Memories");await shot(page,"03-semantic-result");
  await page.setViewportSize({width:1440,height:900});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(1440);await expect(page.locator(".memory-results button")).toBeVisible();await shot(page,"05-wide-result");
  await page.setViewportSize({width:320,height:720});await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);await page.locator(".memory-results button").first().scrollIntoViewIfNeeded();await shot(page,"04-narrow-result");
  await page.locator(".memory-results button").click();await expect(page.locator("dialog[open]")).toBeHidden();await expect(ui(page,"speaker")).not.toHaveText("FREQ.");await expect(ui(page,"elapsed")).not.toHaveText("0:00");await expect(ui(page,"play")).toHaveText("PLAY");
  await ui(page,"settings").click();await btn(page,"My recordings (1)").click();await btn(page,"Remove from Memory Finder").click();await expect(page.getByText("Not shared in Memory Finder",{exact:true})).toBeVisible();await btn(page,"Close").click();await page.locator("dialog[open]").waitFor({state:"hidden"});
  await ui(page,"archive").click();await btn(page,"Memory Finder").click();await page.getByLabel("Find a memory").fill("fictional");await btn(page,"Search by words").click();await expect(page.locator(".memory-results button")).toHaveCount(0);await expect(page.locator(".memory-status")).toContainText("0 found");
});

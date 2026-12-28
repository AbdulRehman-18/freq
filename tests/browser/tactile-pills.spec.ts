import {test,expect,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator(`[data-ui="${id}"]`);
const btn=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
const sheet=(p:Page)=>p.locator("dialog[open]");
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]}});
async function proof(p:Page,name:string){if(process.env.FREQ_PILL_PROOF){await p.waitForTimeout(330);await p.screenshot({path:process.env.FREQ_PILL_PROOF+"/"+name+".png",animations:"disabled"});}}
async function dock(p:Page){
 await expect(ui(p,"nav")).toHaveCSS("border-radius","999px");
 await expect(ui(p,"quick-record")).toBeVisible();
 const layout=await p.evaluate(()=>{
  const r=(id:string)=>{const b=document.querySelector(`[data-ui="${id}"]`)!.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,w:b.width,h:b.height};};
  return {nav:r("nav"),record:r("quick-record"),tabs:["radio","inbox","archive"].map(r),w:innerWidth,h:innerHeight,scroll:document.documentElement.scrollWidth};
 });
 expect(layout.scroll).toBe(layout.w);expect(layout.nav.right).toBeLessThanOrEqual(layout.record.left-6);
 expect(layout.record.w).toBeGreaterThanOrEqual(55);expect(layout.record.h).toBeGreaterThanOrEqual(55);
 expect(layout.record.bottom).toBeLessThanOrEqual(layout.h);expect(layout.nav.left).toBeGreaterThan(0);
 for(const tab of layout.tabs){expect(tab.w).toBeGreaterThanOrEqual(44);expect(tab.h).toBeGreaterThanOrEqual(44);}
}
test("floating navigation retains all real routes and independent record action at 320/390/desktop",async({page})=>{
 await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
 await expect(ui(page,"case")).toHaveAttribute("data-hardware-renderer","webgl");
 await dock(page);await proof(page,"home-390");
 for(const id of ["archive","inbox","radio"]){
  await ui(page,id).click();await expect(ui(page,id)).toHaveAttribute("aria-current","page");
  await expect(ui(page,id)).toHaveAccessibleName(id==="inbox"?"Replies":id==="archive"?"Archive":"Radio");
  await dock(page);
 }
 await page.setViewportSize({width:320,height:720});await dock(page);await proof(page,"home-320");
 await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
 const bottomAccount=await page.locator(".account").boundingBox(),bottomDock=await page.locator(".navigation-dock").boundingBox();
 expect(bottomAccount!.y+bottomAccount!.height).toBeLessThanOrEqual(bottomDock!.y-4);
 await page.evaluate(()=>scrollTo(0,0));
 await ui(page,"quick-record").click();await expect(btn(page,"Start recording")).toBeVisible();await proof(page,"recorder-320");
 await btn(page,"Close").click();await expect(sheet(page)).toBeHidden();
 await page.setViewportSize({width:1440,height:900});await expect(ui(page,"quick-record")).toBeHidden();await expect(ui(page,"nav")).toBeVisible();await proof(page,"home-desktop");
});
test("actual recording preview waveform, custom play/seek, visible sticky actions and readable settings",async({page})=>{
 test.setTimeout(90000);
 await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
 await ui(page,"quick-record").click();await btn(page,"Start recording").click();
 await expect(sheet(page).getByText("0:01",{exact:true}).last()).toBeVisible();
 await page.waitForTimeout(550);await btn(page,"Stop").click();
 await expect(sheet(page).getByRole("group",{name:"Recording playback preview"})).toBeVisible();
 await expect(sheet(page).locator(".preview-wave i")).toHaveCount(28);
 const player=sheet(page).locator("audio");await expect(player).toHaveAttribute("src",/^blob:/);
 expect(await player.evaluate((a:HTMLAudioElement)=>a.paused)).toBe(true);
 await btn(page,"Play recording preview").click();await expect(btn(page,"Pause recording preview")).toBeVisible();
 await expect.poll(()=>player.evaluate((a:HTMLAudioElement)=>a.currentTime)).toBeGreaterThan(.1);
 await btn(page,"Pause recording preview").click();await expect(btn(page,"Play recording preview")).toBeVisible();
 const seek=sheet(page).getByRole("slider",{name:"Seek recording preview"});
 await expect(seek).toBeEnabled();expect((await seek.boundingBox())!.height).toBeGreaterThanOrEqual(44);await seek.fill("0.5");await expect.poll(()=>player.evaluate((a:HTMLAudioElement)=>a.currentTime)).toBeCloseTo(.5,1);
 for(const size of [{width:390,height:844},{width:320,height:720}]){
  await page.setViewportSize(size);await sheet(page).evaluate(e=>e.scrollTop=0);await page.waitForTimeout(150);
  const bounds=await btn(page,"Share with station").boundingBox();expect(bounds!.y).toBeGreaterThan(0);expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(size.height+.5);
  const discard=await btn(page,"Discard").boundingBox();expect(discard!.y+discard!.height).toBeLessThanOrEqual(size.height+.5);
  await proof(page,"preview-"+size.width);
  const consent=sheet(page).getByRole("checkbox",{name:/Allow Sarvam/});await expect(consent).not.toBeChecked();
  // All consent cards remain reachable above the sticky footer, without
  // touching real provider services or granting permission.
  await sheet(page).evaluate(e=>e.scrollTop=e.scrollHeight);await expect(sheet(page).getByRole("checkbox",{name:/Include this recording/})).toBeVisible();
 }
 await btn(page,"Discard").click();await expect(player).toHaveCount(0);await expect(btn(page,"Start recording")).toBeVisible();
 await btn(page,"Close").click();await expect(sheet(page)).toBeHidden();
 await ui(page,"settings").click();await expect(sheet(page).getByRole("heading",{name:"Your station"})).toBeVisible();
 const zone=page.getByRole("combobox",{name:"Time zone"});await expect(zone).toHaveValue("UTC");await expect(zone.locator("option:checked")).toHaveText("UTC");
 const bounds=await zone.boundingBox();expect(bounds!.width).toBeGreaterThan(210);expect(bounds!.height).toBeGreaterThanOrEqual(44);
 for(const label of ["Lower frequency","Raise frequency"]){const b=await btn(page,label).boundingBox();expect(b!.width).toBeGreaterThanOrEqual(44);expect(b!.height).toBeGreaterThanOrEqual(44);}
 const dial=await page.getByRole("slider",{name:"FM frequency dial"}).boundingBox();expect(dial!.height).toBeGreaterThanOrEqual(44);
 const screen=await page.locator(".frequency-screen").boundingBox(),stationName=await page.locator(".frequency-name").boundingBox();
 expect(stationName!.height).toBeGreaterThanOrEqual(11);expect(stationName!.y+stationName!.height).toBeLessThanOrEqual(screen!.y+screen!.height);
 await proof(page,"settings-320");await page.setViewportSize({width:390,height:844});await proof(page,"settings-390");
});

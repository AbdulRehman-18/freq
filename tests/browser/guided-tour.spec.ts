import {test,expect,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const guide=(p:Page)=>p.locator('dialog.freq-guide-layer[open]');
const btn=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]}});
async function start(page:Page){await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");}
async function fromSettings(page:Page){
  await ui(page,"settings").click();await page.locator('dialog[open]').getByRole('button',{name:"Quick guide",exact:true}).click();
  await expect(guide(page)).toBeVisible();await expect(guide(page)).toHaveAttribute("data-target","record");
}
async function fromProfile(page:Page){
  await ui(page,"profile").click();await page.locator('dialog[open]').getByRole('button',{name:"Quick guide",exact:true}).click();
  await expect(guide(page)).toBeVisible();await expect(guide(page)).toHaveAttribute("data-target","record");
}
const markers=(page:Page)=>page.evaluate(()=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith("freqGuide.v1.")).map(k=>[k,localStorage.getItem(k)])));
async function fit(page:Page,expected:string){
  await expect(guide(page)).toHaveAttribute("data-target",expected);
  await expect.poll(async()=>page.evaluate((which)=>{
    const t=document.querySelector('[data-ui="'+which+'"]')!.getBoundingClientRect(),s=document.querySelector('.freq-guide-spotlight')!.getBoundingClientRect(),c=document.querySelector('.freq-guide-card')!.getBoundingClientRect();
    const overlap=Math.max(0,Math.min(s.right,c.right)-Math.max(s.left,c.left))*Math.max(0,Math.min(s.bottom,c.bottom)-Math.max(s.top,c.top));
    return s.left<=t.left+1&&s.right>=t.right-1&&s.top<=t.top+1&&s.bottom>=t.bottom-1&&c.left>=0&&c.top>=0&&c.right<=innerWidth+1&&c.bottom<=innerHeight+1&&overlap<=1;
  },expected)).toBe(true);
}
test("guided real radio controls fit every viewport, no mic/play/mutation, keyboard focus, complete and reload",async({page})=>{
  test.setTimeout(50000);
  await page.addInitScript(()=>{const w=window as any;w.micRequests=0;const orig=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=(c)=>{w.micRequests++;return orig(c);};});
  const writes:string[]=[];page.on("request",r=>{if(r.method()!=="GET"&&r.method()!=="HEAD")writes.push(new URL(r.url()).pathname);});
  await start(page);await expect(guide(page)).toHaveCount(0);
  // Manual restart belongs to the existing native Settings controls.
  await fromSettings(page);const before=writes.length;
  await expect(ui(page,"main")).toBeVisible();await expect(ui(page,"root")).toHaveAttribute("inert","");await expect(btn(page,"Previous guide step")).toBeDisabled();
  await expect(page.getByRole("heading",{name:"Make a voice drop"})).toBeFocused();
  await expect(page.getByText("1 / 6",{exact:true})).toBeVisible();
  for(const width of [320,390,1440]){
    await page.setViewportSize({width,height:width===1440?900:720});await fit(page,"record");
    const card=(await guide(page).locator(".freq-guide-card").boundingBox())!;
    expect(card.width).toBeLessThanOrEqual(320);expect(card.height).toBeLessThan(205);
    for(const button of await guide(page).getByRole("button").all()){
      const bounds=(await button.boundingBox())!;expect(bounds.width).toBeGreaterThanOrEqual(44);expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
    if(process.env.FREQ_GUIDE_PROOF)await page.screenshot({path:process.env.FREQ_GUIDE_PROOF+"/record-"+width+".png",animations:"disabled"});
  }
  const box=(await ui(page,"record").boundingBox())!;
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
  await expect(guide(page)).toBeVisible();await expect(page.getByRole("button",{name:"Start recording",exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=> (window as any).micRequests)).toBe(0);await expect(ui(page,"play")).toHaveAttribute("aria-pressed","false");
  await page.keyboard.press("Tab");expect(await page.evaluate(()=>!!document.activeElement?.closest("dialog.freq-guide-layer"))).toBe(true);
  await page.setViewportSize({width:320,height:720});
  await btn(page,"Next guide step").click();await fit(page,"dial");await btn(page,"Previous guide step").click();await fit(page,"record");
  for(const target of ["dial","play","door","inbox","members"]){
    await btn(page,"Next guide step").click();await fit(page,target);
    if(process.env.FREQ_GUIDE_PROOF)await page.screenshot({path:process.env.FREQ_GUIDE_PROOF+"/"+target+"-320.png",animations:"disabled"});
  }
  await page.setViewportSize({width:320,height:568});await fit(page,"members");
  for(const target of ["inbox","door","play","dial","record"]){await btn(page,"Previous guide step").click();await fit(page,target);}
  for(const target of ["dial","play","door","inbox","members"]){await btn(page,"Next guide step").click();await fit(page,target);}
  await btn(page,"Finish guide").click();await expect(guide(page)).toHaveCount(0);await expect(ui(page,"root")).not.toHaveAttribute("inert","");
  await expect(ui(page,"settings")).toBeFocused();expect(writes.length).toBe(before);expect(await page.evaluate(()=> (window as any).micRequests)).toBe(0);
  const first=await markers(page);expect(Object.values(first)).toEqual(["done"]);expect(Object.keys(first)[0]).toMatch(/^freqGuide\.v1\.[0-9a-f]{64}$/);
  await page.reload();await expect(ui(page,"speaker")).toHaveText("Mum");await expect(guide(page)).toHaveCount(0);expect(await markers(page)).toEqual(first);
});
test("guide resumes pending step, Escape skips, replay and distinct local account do not inherit completion",async({page})=>{
  test.setTimeout(50000);
  await start(page);await fromProfile(page);await page.emulateMedia({reducedMotion:"reduce"});
  await btn(page,"Next guide step").click();await fit(page,"dial");const pending=await markers(page);expect(Object.values(pending)).toEqual(["pending:1"]);
  await page.reload();await expect(guide(page)).toHaveAttribute("data-target","dial");await expect(page.getByRole("heading",{name:"Tune your radio"})).toBeFocused();
  await page.keyboard.press("Escape");await expect(guide(page)).toHaveCount(0);expect(Object.values(await markers(page))).toEqual(["skipped"]);
  await page.reload();await expect(ui(page,"speaker")).toHaveText("Mum");await expect(guide(page)).toHaveCount(0);
  await fromProfile(page);await expect(guide(page)).toHaveAttribute("data-target","record");await btn(page,"Skip guide").click();
  const old=await markers(page);
  await ui(page,"profile").click();await page.locator('dialog[open]').getByRole("button",{name:"Sign out",exact:true}).click();
  await page.locator('dialog[open]').getByRole("button",{name:"Sign out",exact:true}).click();
  await expect(btn(page,"Start demo")).toBeVisible();await btn(page,"Start demo").click();
  await expect(guide(page)).toHaveAttribute("data-target","record");const fresh=await markers(page);
  expect(Object.keys(fresh)).toHaveLength(2);expect(Object.values(fresh).sort()).toEqual(["pending:0","skipped"]);
  expect(fresh[Object.keys(old)[0]]).toBe("skipped");
  await btn(page,"Skip guide").click();await expect(guide(page)).toHaveCount(0);
});

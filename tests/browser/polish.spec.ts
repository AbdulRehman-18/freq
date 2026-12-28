import {test,expect,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]}});
const start=async(p:Page)=>{await p.goto(origin);await expect(ui(p,"speaker")).toHaveText("Mum");};
test("Phase 6H stable real radio: precise key hit areas, now-playing, cassette-first archive and reduced motion",async({page})=>{
  await start(page);
  await expect(ui(page,"case")).toHaveAttribute("data-hardware-renderer","webgl",{timeout:20000});
  await expect(ui(page,"seek")).toBeEnabled();
  const home=await ui(page,"door").boundingBox();expect(home).not.toBeNull();
  for(const width of [390,320,1440]){
    await page.setViewportSize({width,height:width===1440?900:844});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
    if(width!==1440){
      for(const key of ["record","play"]){
        const hits=await ui(page,key).evaluate(e=>{
          const b=e.getBoundingClientRect(),x=b.x+b.width/2,c=b.y+b.height/2;
          return [-20,20].map(d=>e.contains(document.elementFromPoint(x,c+d)));
        });
        expect(hits).toEqual([true,true]);
      }
    }
  }
  await page.setViewportSize({width:390,height:844});
  const before=(await ui(page,"door").boundingBox())!.y;
  await ui(page,"play").click();await expect(ui(page,"details")).toContainText("Now playing");
  const after=(await ui(page,"door").boundingBox())!.y;expect(Math.abs(before-after)).toBeLessThanOrEqual(2);
  await expect(ui(page,"elapsed")).not.toHaveText("0:00");
  await ui(page,"play").click();await expect(ui(page,"details")).toContainText("Paused");
  await ui(page,"next").click();await expect(ui(page,"speaker")).toHaveText("Dad");await expect(ui(page,"next")).toBeDisabled();
  await ui(page,"previous").click();await expect(ui(page,"speaker")).toHaveText("Mum");
  await ui(page,"archive").click();
  const tile=page.locator(".archive-tile").first(),tools=page.locator(".archive-secondary");
  await expect(tile).toBeVisible();await expect(btn(page,"Editorial review")).toBeVisible();
  expect((await tile.boundingBox())!.y).toBeLessThan((await tools.boundingBox())!.y);
  expect((await tile.boundingBox())!.y).toBeLessThan(470);
  await btn(page,"Close").click();await expect(page.locator("dialog[open]")).toBeHidden();
  await page.emulateMedia({reducedMotion:"reduce"});
  await ui(page,"record").focus();await page.keyboard.press("Enter");
  await expect(btn(page,"Start recording")).toBeVisible();await page.keyboard.press("Escape");
  await expect(ui(page,"record")).toBeFocused();
});
test("Phase 6H explicit loading Play intent is cancelable; no playback on background or reload",async({page})=>{
  let release!:()=>void,gate=new Promise<void>(r=>release=r);
  await page.route("**/audio/*",async r=>{await gate;await r.continue();});
  await start(page);await expect(ui(page,"details")).toHaveText("Loading cassette…");
  await ui(page,"play").click();await expect(ui(page,"details")).toContainText("tap Play to cancel");
  await ui(page,"play").click();await expect(ui(page,"details")).toHaveText("Loading cassette…");
  release();await expect(ui(page,"seek")).toBeEnabled();await expect(ui(page,"play")).toHaveText("PLAY");
  gate=new Promise<void>(r=>release=r);await page.reload();await expect(ui(page,"details")).toHaveText("Loading cassette…");
  await ui(page,"play").click();await page.evaluate(()=>window.dispatchEvent(new Event("freq-host-hidden")));
  release();await expect(ui(page,"seek")).toBeEnabled();await expect(ui(page,"play")).toHaveText("PLAY");
  gate=new Promise<void>(r=>release=r);await page.reload();await expect(ui(page,"details")).toHaveText("Loading cassette…");
  await ui(page,"play").click();release();await expect(ui(page,"play")).toHaveText("PAUSE");await expect(ui(page,"details")).toContainText("Now playing");
  await ui(page,"play").click();await expect(ui(page,"play")).toHaveText("PLAY");
});
test("Phase 6H recorder keeps the same housing, cancels a late mic grant and retains preview on failed share",async({page})=>{
  await page.addInitScript(()=>{
    const w=window as any;w.micCalls=0;w.micTracks=[];w.delayMic=true;
    const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=async c=>{w.micCalls++;if(w.delayMic)await new Promise<void>(resolve=>w.releaseMic=resolve);const m=await original(c);w.micTracks.push(...m.getTracks());return m;};
  });
  await start(page);await ui(page,"record").click();await expect(btn(page,"Start recording")).toBeVisible();await page.waitForTimeout(360);
  expect(await page.evaluate(()=> (window as any).micCalls)).toBe(0);
  const initial=(await btn(page,"Start recording").boundingBox())!.y;
  await page.locator(".recorder-face").evaluate(e=>e.setAttribute("data-qa-same-housing","yes"));
  await btn(page,"Start recording").click({noWaitAfter:true});
  await expect(btn(page,"Cancel")).toBeVisible();await expect(page.locator(".recorder-face")).toHaveAttribute("data-qa-same-housing","yes");
  await btn(page,"Cancel").click();await expect(btn(page,"Start recording")).toBeVisible();
  await page.evaluate(()=>{const w=window as any;w.releaseMic();w.delayMic=false;});
  await expect.poll(()=>page.evaluate(()=>{const w=window as any;return w.micTracks.length>0&&w.micTracks.every((t:MediaStreamTrack)=>t.readyState==="ended");})).toBe(true);
  await btn(page,"Start recording").focus();await page.keyboard.press("Enter");await expect(btn(page,"Stop")).toBeVisible();
  await expect(page.locator(".recorder-face")).toHaveAttribute("data-qa-same-housing","yes");
  expect(Math.abs((await btn(page,"Stop").boundingBox())!.y-initial)).toBeLessThanOrEqual(3);
  await page.locator("dialog").getByText("0:01",{exact:true}).last().waitFor();await btn(page,"Stop").click();
  await expect(page.locator("dialog .recording-preview-player")).toBeVisible();await expect(page.getByRole("checkbox",{name:/Allow Sarvam/})).not.toBeChecked();
  let attempts=0,bodies:string[]=[];
  await page.route("**/stations/*/drops",async r=>{
    if(r.request().method()!=="POST")return r.continue();
    attempts++;const raw=r.request().postDataBuffer()?.toString("latin1")||"";
    const id=/name="request_id"\r?\n\r?\n([^\r\n]+)/.exec(raw)?.[1];bodies.push(id||"missing");
    if(attempts===1)return r.fulfill({status:503,json:{detail:"Fixture offline"}});
    return r.continue();
  });
  await btn(page,"Share with station").click();await expect(page.getByRole("alert").filter({hasText:"Your preview is still here"})).toBeVisible();await expect(page.locator("dialog .recording-preview-player")).toBeVisible();
  await expect(btn(page,"Share with station")).toBeEnabled();await btn(page,"Share with station").click();await expect(page.locator("dialog[open]")).toBeHidden();
  expect(attempts).toBe(2);expect(bodies[0]).not.toBe("missing");expect(bodies[0]).toEqual(bodies[1]);
});

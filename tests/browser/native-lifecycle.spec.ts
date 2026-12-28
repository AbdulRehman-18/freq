import {test,expect,type Page} from "@playwright/test";

test.use({viewport:{width:390,height:844},launchOptions:{args:[
  "--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream",
]}});
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(page:Page,id:string)=>page.locator('[data-ui="'+id+'"]');
const click=(page:Page,label:string)=>page.getByRole("button",{name:label,exact:true}).click();
const hostHidden=(page:Page)=>page.evaluate(()=>window.dispatchEvent(new Event("freq-host-hidden")));

test("background cancels pending microphone; late permission cannot start or stop another capture",async({page})=>{
  await page.addInitScript(()=>{
    const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const requests:Array<()=>Promise<void>>=[];
    const tracks:MediaStreamTrack[][]=[];
    (window as any).captureFixture={requests,tracks};
    navigator.mediaDevices.getUserMedia=options=>new Promise((resolve,reject)=>{
      const index=requests.length;
      requests.push(async()=>{
        try{
          const stream=await original(options);
          tracks[index]=stream.getTracks();resolve(stream);
        }catch(error){reject(error);}
      });
    });
  });
  await page.goto(origin);
  await expect(ui(page,"speaker")).toHaveText("Mum");
  let uploads=0;
  page.on("request",r=>{if(r.method()==="POST"&&r.url().includes("/drops"))uploads++;});
  await ui(page,"record").click();await click(page,"Start recording");
  await expect(page.getByText("Waiting for microphone…",{exact:true})).toBeVisible();
  await hostHidden(page);
  await expect(page.getByRole("button",{name:"Start recording",exact:true})).toBeVisible();
  await click(page,"Close");
  await expect(page.locator("dialog")).not.toBeVisible();
  // Open a new sheet; its live capture must survive the old permission callback.
  await ui(page,"record").click();await click(page,"Start recording");
  await expect.poll(()=>page.evaluate(()=>(window as any).captureFixture.requests.length)).toBe(2);
  await page.evaluate(()=>(window as any).captureFixture.requests[1]());
  await expect(page.getByRole("button",{name:"Stop",exact:true})).toBeVisible();
  await expect(ui(page,"record")).toHaveAttribute("aria-pressed","true");
  await page.evaluate(()=>(window as any).captureFixture.requests[0]());
  await expect.poll(()=>page.evaluate(()=>(window as any).captureFixture.tracks[0][0].readyState)).toBe("ended");
  expect(await page.evaluate(()=>(window as any).captureFixture.tracks[1][0].readyState)).toBe("live");
  await expect(ui(page,"record")).toHaveAttribute("aria-pressed","true");
  await expect(page.getByText("0:01",{exact:true}).last()).toBeVisible();
  await hostHidden(page);
  await expect(page.locator("dialog .recording-preview-player")).toBeVisible();
  expect(await page.evaluate(()=>(window as any).captureFixture.tracks[1][0].readyState)).toBe("ended");
  await expect(ui(page,"record")).toHaveAttribute("aria-pressed","false");
  await expect(page.getByRole("checkbox",{name:/Allow Sarvam/})).not.toBeChecked();
  const preview=page.locator("dialog audio");
  await preview.evaluate((a:HTMLAudioElement)=>a.play());
  await hostHidden(page);
  expect(await preview.evaluate((a:HTMLAudioElement)=>a.paused)).toBe(true);
  await click(page,"Discard");
  expect(uploads).toBe(0);
});

test("native background pauses actual playback and never resumes it automatically",async({page})=>{
  await page.goto(origin);
  await expect(ui(page,"speaker")).toHaveText("Mum");
  await ui(page,"play").click();
  await expect(ui(page,"elapsed")).toHaveText("0:01");
  await hostHidden(page);
  await expect(ui(page,"play")).toHaveAttribute("aria-pressed","false");
  const stopped=await ui(page,"elapsed").textContent();
  await page.waitForTimeout(1100);
  expect(await ui(page,"elapsed").textContent()).toBe(stopped);
  await ui(page,"play").click();
  await expect(ui(page,"play")).toHaveAttribute("aria-pressed","true");
});

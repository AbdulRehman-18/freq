import { test, expect } from "@playwright/test";
const origin=process.env.TEST_ORIGIN || "http://127.0.0.1:4187";
test.use({launchOptions:{args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]}});
test("real modeled hardware responds to tuning, recording, playback and stops idle work",async({page})=>{
  test.setTimeout(60000);
  const errors:string[]=[],raster:string[]=[];
  page.on("pageerror",error=>errors.push(error.message));page.on("request",request=>{if(request.url().includes("/fonts/concept/"))raster.push(request.url());});
  await page.setViewportSize({width:390,height:844});await page.goto(origin);
  const radio=page.locator('[data-ui=case]'),tape=page.locator('[data-ui=door]'),canvas=radio.locator("canvas"),tapeCanvas=tape.locator("canvas");
  await expect(radio).toHaveAttribute("data-hardware-renderer","webgl",{timeout:20000});await expect(tape).toHaveAttribute("data-hardware-renderer","webgl",{timeout:20000});
  const stats=await canvas.evaluate((c:HTMLCanvasElement)=>({triangles:Number(c.dataset.triangles),calls:Number(c.dataset.drawCalls),pixels:c.width*c.height}));
  expect(stats.triangles).toBeGreaterThan(1000);expect(stats.triangles).toBeLessThan(100000);expect(stats.calls).toBeLessThan(120);expect(stats.pixels).toBeLessThan(660000);
  await expect(page.locator('[data-ui=digits]')).toHaveAttribute("aria-label","98.3");
  const pixelsBefore=await canvas.evaluate((c:HTMLCanvasElement)=>c.toDataURL());
  await page.locator('[data-ui=settings]').click();const settings=page.locator('.frequency-hardware');await expect(settings).toHaveAttribute("data-hardware-renderer","webgl");
  await page.getByLabel("FM frequency dial").fill("101.3");await expect.poll(async()=>Number(await settings.locator("canvas").getAttribute("data-angle"))).toBeCloseTo(36,0);
  await page.getByRole("button",{name:"Save settings",exact:true}).click();await expect(page.locator('[data-ui=digits]')).toHaveAttribute("aria-label","101.3");
  await expect.poll(async()=>Number(await canvas.getAttribute("data-angle"))).toBeCloseTo(36,0);
  expect((await canvas.evaluate((c:HTMLCanvasElement)=>c.toDataURL()))!==pixelsBefore).toBe(true);
  await page.waitForTimeout(350);const idle=await canvas.getAttribute("data-frame");await page.waitForTimeout(450);expect(await canvas.getAttribute("data-frame")).toBe(idle);
  await page.locator('[data-ui=play]').click();await expect(page.locator('[data-ui=play]')).toHaveAttribute("aria-pressed","true");
  await expect.poll(async()=>Number(await tapeCanvas.getAttribute("data-reel"))).toBeGreaterThan(.15);
  await page.locator('[data-ui=play]').click();await expect(page.locator('[data-ui=play]')).toHaveAttribute("aria-pressed","false");
  const record=page.locator('[data-ui=record]');const bounds=await record.boundingBox();if(!bounds)throw Error("Missing Record target");
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);const beforePress=await canvas.evaluate((c:HTMLCanvasElement)=>c.toDataURL());
  await expect(canvas).toHaveAttribute("data-key-depth","0.280");await page.mouse.down();await expect(canvas).toHaveAttribute("data-key-depth","0.205");
  await expect.poll(async()=> (await canvas.evaluate((c:HTMLCanvasElement)=>c.toDataURL()))!==beforePress).toBe(true);await page.mouse.up();
  await expect(page.locator('.recorder-face')).toHaveAttribute("data-hardware-renderer","webgl");
  await page.getByRole("button",{name:"Start recording",exact:true}).click();await expect(page.locator('[data-ui=root]')).toHaveAttribute("data-recording","true");
  await page.getByRole("button",{name:"Stop",exact:true}).click();await expect(page.locator('dialog audio')).toBeVisible();
  await page.getByRole("button",{name:"Discard",exact:true}).click();await page.keyboard.press("Escape");
  await page.locator('[data-ui=archive]').click();await expect(page.locator('.archive-tile').first()).toHaveAttribute("data-hardware-renderer","webgl");
  expect(raster).toEqual([]);expect(errors).toEqual([]);
});
test("code-native fallback works without WebGL, reduced motion and narrow screens",async({page})=>{
  await page.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(this:HTMLCanvasElement,type:string,...args:unknown[]){if(type.startsWith("webgl"))return null;return Reflect.apply(original,this,[type,...args]);} as typeof original;});
  await page.emulateMedia({reducedMotion:"reduce"});await page.setViewportSize({width:320,height:720});await page.goto(origin);
  await expect(page.locator('[data-ui=case]')).toHaveAttribute("data-hardware-renderer","css");
  await expect(page.locator('[data-ui=digits]')).toHaveAttribute("aria-label","98.3");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await page.locator('[data-ui=settings]').click();await expect(page.locator('.frequency-hardware')).toHaveAttribute("data-hardware-renderer","css");
  await page.getByLabel("FM frequency dial").fill("103.1");await page.getByRole("button",{name:"Save settings",exact:true}).click();await expect(page.locator('[data-ui=digits]')).toHaveAttribute("aria-label","103.1");
  await page.locator('[data-ui=play]').click();await expect(page.locator('[data-ui=play]')).toHaveAttribute("aria-pressed","true");
});

test("upper radio has disjoint key seats and a physically turning front-facing indexed rotor",async({page})=>{
  test.setTimeout(60000);
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
  await page.setViewportSize({width:390,height:844});await page.goto(origin);
  const radio=page.locator('[data-ui=case]'),canvas=radio.locator('canvas'),dial=page.locator('[data-ui=dial]');
  await expect(radio).toHaveAttribute('data-hardware-renderer','webgl',{timeout:20000});
  await expect(page.locator('[data-ui=digits]')).toHaveAttribute('aria-label','98.3');
  const measurements=async()=>{const box=async(name:string)=>{const r=await page.locator(`[data-ui=${name}]`).boundingBox();if(!r)throw Error('Missing radio target '+name);return r};return {dial:await box('dial'),record:await box('record'),play:await box('play')}};
  const verify=(m:Awaited<ReturnType<typeof measurements>>)=>{expect(m.dial.y+m.dial.height).toBeLessThan(m.record.y);expect(m.dial.y+m.dial.height).toBeLessThan(m.play.y);expect(m.record.x+m.record.width).toBeLessThan(m.play.x)};
  const m=await measurements();verify(m);
  const centroid=()=>canvas.evaluate((c:HTMLCanvasElement)=>{const p=c.getContext('2d')!.getImageData(0,0,c.width,c.height).data;let n=0,sx=0,sy=0;for(let y=Math.floor(.08*c.height);y<.71*c.height;y++)for(let x=Math.floor(.64*c.width);x<.965*c.width;x++){let i=(y*c.width+x)*4;if(p[i]>175&&p[i+1]>53&&p[i+1]<175&&p[i+2]<55&&p[i]>1.35*p[i+1]){n++;sx+=x;sy+=y;}}return {n,x:sx/n,y:sy/n}});
  const qa=process.env.FREQ_FRONT_QA;
  if(qa){await radio.screenshot({path:qa+'/front-final-case-390.png'});await page.screenshot({path:qa+'/front-final-mobile.png'});}
  const before=await centroid(),b=m.dial,cx=b.x+b.width/2,cy=b.y+b.height/2,R=Math.min(b.width,b.height)*.37;
  await page.mouse.move(cx,cy-R);await page.mouse.down();for(let i=1;i<=12;i++){const a=Math.PI*i/24;await page.mouse.move(cx+R*Math.sin(a),cy-R*Math.cos(a));}
  await expect.poll(async()=>Number(await canvas.getAttribute('data-angle'))).toBeCloseTo(90,0);
  const after=await centroid();expect(before.n).toBeGreaterThan(10);expect(after.n).toBeGreaterThan(10);expect(after.x-before.x).toBeGreaterThan(25);expect(after.y-before.y).toBeGreaterThan(25);
  await expect(page.locator('[data-ui=digits]')).toHaveAttribute('aria-label','98.3');if(qa)await radio.screenshot({path:qa+'/front-final-turn-90.png'});
  await page.mouse.up();await expect.poll(async()=>Number(await canvas.getAttribute('data-angle'))).toBeCloseTo(0,0);
  await expect(page.locator('[data-ui=digits]')).toHaveAttribute('aria-label','98.3');
  await page.setViewportSize({width:320,height:720});await expect(radio).toHaveAttribute('data-hardware-renderer','webgl');verify(await measurements());
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);if(qa)await radio.screenshot({path:qa+'/front-final-case-320.png'});
  expect(errors).toEqual([]);
});

import {test,expect,type Page} from '@playwright/test';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:'UTC',launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
async function open(page:Page){await page.goto(origin);await expect(ui(page,'speaker')).toHaveText('Mum');await ui(page,'record').click();await btn(page,'Story coach').click();}
test('unconfigured story coach is honest and normal recording remains available',async({page})=>{
  test.skip(process.env.FREQ_MOCK_VOICE_COACH==='1','Ordinary fallback fixture');
  await open(page);await expect(page.getByText(/isn't configured here/)).toBeVisible();await expect(btn(page,'Start story coach')).toHaveCount(0);
  await btn(page,'Record normally').click();await expect(btn(page,'Start recording')).toBeVisible();
});
test('Voice Agents guarded SDK real mic frames, active session, privacy, explicit reconnect and teardown',async({page})=>{
  test.skip(process.env.FREQ_MOCK_VOICE_COACH!=='1','Guarded synthetic transport only');test.setTimeout(85000);
  await page.addInitScript(()=>{
    const w=window as any;w.coachTracks=[];w.coachRequests=0;w.coachPlayback=0;
    const start=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(...a){w.coachPlayback++;return start.apply(this,a as Parameters<typeof start>);};
    const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=async(c)=>{w.coachRequests++;const m=await original(c);w.coachTracks.push(...m.getTracks());return m;};
  });
  const requests:string[]=[];let socketCount=0;
  page.on('request',r=>{if(r.url().endsWith('/voice-coach/session'))requests.push(r.method());});
  page.on('websocket',w=>{if(w.url().includes('/voice-coach/socket?'))socketCount++;});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await open(page);await expect(page.getByText(/Offline synthetic test fixture/)).toBeVisible();
  const consent=page.getByRole('checkbox',{name:/I agree to send my live microphone/});
  await expect(consent).not.toBeChecked();await expect(btn(page,'Start story coach')).toBeDisabled();
  expect(await page.evaluate(()=> (window as any).coachRequests)).toBe(0);expect(requests).toEqual([]);
  await page.getByRole('combobox',{name:'Coaching language',exact:true}).selectOption('kn-IN');
  await consent.check();
  if(process.env.FREQ_VOICE_PROOF)await page.screenshot({path:process.env.FREQ_VOICE_PROOF+'/coach-consent-390.png',animations:'disabled'});
  await btn(page,'Start story coach').click();
  await expect(page.getByText('Tell me one little story from your day.',{exact:true})).toBeVisible({timeout:20000});
  await expect(page.getByRole('status').filter({hasText:/Listening|Coach speaking/})).toBeVisible();
  expect(requests).toEqual(['POST']);expect(socketCount).toBe(1);
  await expect.poll(()=>page.evaluate(()=> (window as any).coachPlayback)).toBeGreaterThan(0);
  await expect(btn(page,'Start story coach')).toBeHidden();
  if(process.env.FREQ_VOICE_PROOF){for(const width of [320,390,1440]){await page.setViewportSize({width,height:width===1440?900:844});await page.waitForTimeout(250);expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:process.env.FREQ_VOICE_PROOF+'/coach-live-'+width+'.png',animations:'disabled'});}await page.setViewportSize({width:390,height:844});}
  await btn(page,'End session').click();await expect(page.getByRole('status').filter({hasText:'Session ended'})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=> (window as any).coachTracks.every((t:MediaStreamTrack)=>t.readyState==='ended'))).toBe(true);
  await expect(consent).not.toBeChecked();await expect(page.getByText('Tell me one little story from your day.',{exact:true})).toHaveCount(0);
  await page.waitForTimeout(700);expect(socketCount).toBe(1);
  await consent.check();await btn(page,'Start story coach').click();
  await expect(page.getByText('Tell me one little story from your day.',{exact:true})).toBeVisible({timeout:20000});
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await expect(page.getByRole('status').filter({hasText:'Microphone is off'})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=> (window as any).coachTracks.every((t:MediaStreamTrack)=>t.readyState==='ended'))).toBe(true);
  expect(requests).toEqual(['POST','POST']);expect(socketCount).toBe(2);
  expect(errors).toEqual([]);
  await btn(page,'Record normally').click();await expect(btn(page,'Start recording')).toBeVisible();
});


test('Voice Agents denied or late microphone permission cannot reserve a session or leak a track',async({page})=>{
  test.skip(process.env.FREQ_MOCK_VOICE_COACH!=='1','Guarded synthetic transport only');
  await page.addInitScript(()=>{
    const w=window as any;w.coachTracks=[];w.coachMode='denied';
    const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=async(c)=>{
      if(w.coachMode==='denied')throw new DOMException('Denied','NotAllowedError');
      await new Promise<void>(resolve=>{w.releaseCoachMic=resolve;});
      const m=await original(c);w.coachTracks.push(...m.getTracks());return m;
    };
  });
  let grants=0;page.on('request',r=>{if(r.url().endsWith('/voice-coach/session'))grants++;});
  await open(page);
  const consent=page.getByRole('checkbox',{name:/I agree to send my live microphone/});
  await consent.check();await btn(page,'Start story coach').click();
  await expect(page.getByRole('status').filter({hasText:'Live coach unavailable'})).toBeVisible();
  expect(grants).toBe(0);await expect(consent).not.toBeChecked();
  await page.evaluate(()=>{(window as any).coachMode='late';});
  await consent.check();await btn(page,'Start story coach').click({noWaitAfter:true});
  await expect.poll(()=>page.evaluate(()=>!!(window as any).releaseCoachMic)).toBe(true);
  await btn(page,'End session').click();await page.evaluate(()=> (window as any).releaseCoachMic());
  await expect.poll(()=>page.evaluate(()=>{const t=(window as any).coachTracks;return t.length>0&&t.every((r:MediaStreamTrack)=>r.readyState==='ended');})).toBe(true);
  expect(grants).toBe(0);
});

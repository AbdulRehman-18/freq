import {test,expect,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator(`[data-ui="${id}"]`);
const btn=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
const sheet=(p:Page)=>p.locator("dialog[open]");
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]}});
async function state(p:Page){return p.evaluate(async()=>{
  const r=await fetch("/state",{headers:{"X-Freq":"1",Authorization:"Bearer "+localStorage.freqToken}});if(!r.ok)throw Error("fixture state failed");return r.json();
});}
async function rename(p:Page,name:string){await p.evaluate(async name=>{
  const f=new FormData();f.set("name",name);const r=await fetch("/profile",{method:"POST",headers:{"X-Freq":"1",Authorization:"Bearer "+localStorage.freqToken},body:f});if(!r.ok)throw Error("fixture profile failed");
},name);}
async function toneDrop(p:Page,station:string,early=false,freq=720,seconds=3.15){return p.evaluate(async({station,early,freq,seconds})=>{
  const rate=24000,n=Math.round(rate*seconds),buf=new ArrayBuffer(44+n*2),v=new DataView(buf);let put=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
  put(0,"RIFF");v.setUint32(4,36+n*2,true);put(8,"WAVEfmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);put(36,"data");v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(5000*Math.sin(2*Math.PI*freq*i/rate)),true);
  const f=new FormData();f.set("request_id",crypto.randomUUID());f.set("consent","false");f.set("early_listen",String(early));f.set("audio",new Blob([buf],{type:"audio/wav"}),"synthetic-tone.wav");
  const r=await fetch(`/stations/${station}/drops`,{method:"POST",headers:{"X-Freq":"1",Authorization:"Bearer "+localStorage.freqToken},body:f});if(!r.ok)throw Error("fixture audio upload failed");return r.json();
},{station,early,freq,seconds});}
async function record(p:Page,early:boolean){
  await ui(p,"record").click();await btn(p,"Start recording").click();await expect(sheet(p).getByText("0:01",{exact:true}).last()).toBeVisible();
  await p.getByRole("button",{name:/Stop/}).click();await expect(sheet(p).locator("audio")).toBeVisible();
  const opt=sheet(p).getByRole("checkbox",{name:/Let station members listen/});await expect(opt).not.toBeChecked();
  await expect(sheet(p).getByRole("checkbox",{name:/Allow Sarvam/})).not.toBeChecked();
  if(early)await opt.check();await btn(p,"Share with station").click();await expect(sheet(p)).toBeHidden();
}
const catchUp=(p:Page)=>p.evaluate(()=>window.dispatchEvent(new Event("online")));
async function openQueue(p:Page){await p.getByRole("button",{name:/View queued voice drops/}).click();await expect(p.getByRole("heading",{name:"Queued voice drops",exact:true})).toBeVisible();}
async function proof(p:Page,name:string){if(process.env.FREQ_V7_PROOF)await p.screenshot({path:process.env.FREQ_V7_PROOF+"/"+name+".png",animations:"disabled"});}

test("two distinct family accounts: author-only early sharing, revocation, exact daily cassette receipt and newest cassette selection",async({page,browser})=>{
  test.setTimeout(150000);
  const guestContext=await browser.newContext({viewport:{width:390,height:844},timezoneId:"UTC"});const guest=await guestContext.newPage();
  try{
    await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");await rename(page,"Fixture Owner");
    const ownerState=await state(page),sid=ownerState.stations[0].id;const old=ownerState.stations[0].episodes[0].id;
    await ui(page,"invite").click();await btn(page,"Create invite link").click();const link=await sheet(page).locator("input[readonly]").inputValue();await btn(page,"Close").click();
    await guest.goto(link);await expect(ui(guest,"members")).toContainText("4 members");await rename(guest,"Fixture Listener");expect((await state(guest)).id).not.toBe(ownerState.id);
    // Deliberately load the old tape. New work must not reset its selection.
    await ui(page,"archive-link").click();await sheet(page).locator(".archive-tile").first().click();await expect(sheet(page)).toBeHidden();await expect(ui(page,"speaker")).toHaveText("Mum");
    await record(guest,true);await toneDrop(page,sid,false,970,3.1);
    await catchUp(page);await expect(ui(page,"schedule-meta")).toContainText("2 recordings queued");await openQueue(page);
    await expect(sheet(page)).toContainText("2 queued · 2 available to you");await expect(sheet(page)).toContainText("Queued from:");await expect(sheet(page)).toContainText("Next scheduled broadcast");
    await expect(sheet(page)).toContainText("Private preview until broadcast");await btn(page,"Listen to Fixture Listener").click();
    const player=ui(page,"queued-player");await expect(player).toHaveAttribute("src",/^blob:/);await expect(player).toBeVisible();
    await player.evaluate((a:HTMLAudioElement)=>a.play());await expect.poll(()=>player.evaluate((a:HTMLAudioElement)=>a.currentTime)).toBeGreaterThan(0.02);await proof(page,"01-early-listen-390");
    // Revoking the author's grant clears the other session's active preview;
    // the author still possesses the queued recording for the scheduled show.
    await ui(guest,"settings").click();await expect(guest.getByRole("heading",{name:"My recordings"})).toBeVisible();
    await btn(guest,"Stop early listening").click();await expect(btn(guest,"Allow early listening")).toBeVisible();await catchUp(page);
    await expect(player).toBeHidden();await expect(player).not.toHaveAttribute("src",/^blob:/);await expect(btn(page,"Listen to Fixture Listener")).toHaveCount(0);
    await expect(sheet(page)).toContainText("1 more recording is queued");
    guest.once("dialog",d=>d.accept());await btn(guest,"Allow early listening").click();await expect(btn(guest,"Stop early listening")).toBeVisible();await catchUp(page);
    await expect(btn(page,"Listen to Fixture Listener")).toBeVisible();await btn(page,"Listen to Fixture Listener").click();await expect(player).toBeVisible();
    await page.evaluate(()=>window.dispatchEvent(new Event("freq-host-hidden")));await expect(player).toBeHidden();await expect(player).not.toHaveAttribute("src",/^blob:/);
    await btn(page,"Close").click();await expect(sheet(page)).toBeHidden();await btn(guest,"Close").click();
    const receiptPromise=page.waitForResponse(r=>r.url().includes(`/stations/${sid}/episodes?receipt=true`)&&r.request().method()==="POST");await ui(page,"broadcast").click();const created=await (await receiptPromise).json();
    expect(created.outcome).toBe("created");expect(created.id).not.toBe(old);expect(created.pending).toBe(0);
    await expect(page.getByText("New cassette ready",{exact:false})).toBeVisible({timeout:30000});await expect(ui(page,"speaker")).toHaveText("Mum");
    await proof(page,"02-new-cassette-390");await btn(page,"Open newest cassette").click();await expect(ui(page,"speaker")).toHaveText("Fixture Listener");await expect(ui(page,"cassette-length")).toContainText("2 segments");await expect(ui(page,"seek")).toBeEnabled();
    await ui(page,"next").click();await expect(ui(page,"speaker")).toHaveText("Fixture Owner");await expect(ui(page,"next")).toBeDisabled();await ui(page,"previous").click();await expect(ui(page,"speaker")).toHaveText("Fixture Listener");
    // The actual two-source audio and manifest are shared identically.
    const onTape=(await state(page)).stations.find((x:any)=>x.id===sid);const listenerTape=(await state(guest)).stations.find((x:any)=>x.id===sid);
    expect(onTape.episodes[0].parts.map((x:any)=>x.name)).toEqual(["Fixture Listener","Fixture Owner"]);expect(listenerTape.episodes[0].parts).toEqual(onTape.episodes[0].parts);expect(listenerTape.early_listens).toEqual([]);
    // New recordings made after that broadcast stay queued, not lost or
    // rebroadcast. An explicit grant makes only that new voice available.
    await toneDrop(page,sid,false,510,2.2);await record(guest,true);await catchUp(page);await expect(ui(page,"schedule-meta")).toContainText("2 recordings queued");await expect(ui(page,"broadcast")).toHaveText("Today's cassette");
    const reusedPromise=page.waitForResponse(r=>r.url().includes(`/stations/${sid}/episodes?receipt=true`)&&r.request().method()==="POST");await ui(page,"broadcast").click();const reused=await(await reusedPromise).json();expect(reused.outcome).toBe("reused");expect(reused.id).toBe(created.id);expect(reused.pending).toBe(2);expect(reused.next_broadcast.day>reused.day).toBe(true);
    await expect(page.getByRole("status").filter({hasText:"Today's cassette has already aired."})).toBeVisible();await proof(page,"03-next-slot-390");
    await openQueue(guest);await expect(sheet(guest)).toContainText("2 queued · 1 available to you");await expect(sheet(guest)).toContainText("1 more recording is queued");await expect(btn(guest,"Listen to Fixture Owner")).toHaveCount(0);
    await guest.setViewportSize({width:320,height:720});await expect.poll(()=>guest.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);await proof(guest,"04-queue-320");
    await btn(guest,"Close").click();
    expect((await state(page)).stations.find((x:any)=>x.id===sid).episodes).toHaveLength(2);
  }finally{await guestContext.close();}
});

test("one voice cassette disables terminal Next before and after playback",async({page})=>{
  test.setTimeout(50000);await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");
  await ui(page,"station").click();await btn(page,"New station").click();await page.getByLabel("Station name",{exact:true}).fill("Single Voice Fixture");await page.getByLabel("FM frequency dial").fill("99.5");await page.getByLabel("Daily broadcast",{exact:true}).fill("23:59");await btn(page,"Create station").click();await expect(ui(page,"lcd-station")).toHaveText("Single Voice Fixture");await expect(sheet(page)).toBeHidden();
  const sid=(await state(page)).stations.find((x:any)=>x.name==="Single Voice Fixture").id;await toneDrop(page,sid,false,660,2.1);await catchUp(page);await expect(ui(page,"schedule-meta")).toContainText("1 recording queued");await ui(page,"broadcast").click();
  await expect(ui(page,"cassette-length")).toContainText("1 segment",{timeout:30000});await expect(ui(page,"seek")).toBeEnabled();await expect(ui(page,"next")).toBeDisabled();await ui(page,"next").evaluate(b=>(b as HTMLButtonElement).click());await expect(ui(page,"elapsed")).toHaveText("0:00");
  await ui(page,"play").click();await expect(ui(page,"play")).toHaveText("PAUSE");await expect(ui(page,"play")).toHaveText("PLAY",{timeout:10000});await expect(ui(page,"next")).toBeDisabled();await ui(page,"next").evaluate(b=>(b as HTMLButtonElement).click());await expect(ui(page,"elapsed")).not.toHaveText("0:00");
});

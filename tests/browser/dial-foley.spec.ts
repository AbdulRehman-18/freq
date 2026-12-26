import {test,expect} from '@playwright/test';
import {detentSamples,DETENT_SECONDS,DETENT_MIN_INTERVAL_MS} from '../../frontend/dial-foley';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
test.use({launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}});

test('original foley buffers are bounded short non-looping noise, with distinct variations',()=>{
  for(const sampleRate of [44100,48000]){
    const a=detentSamples(sampleRate,0x6251aa1),b=detentSamples(sampleRate,0x4127de3);
    expect(a.length/sampleRate).toBeCloseTo(DETENT_SECONDS,3);expect(a.every(Number.isFinite)).toBe(true);
    const peak=Math.max(...a.map(Math.abs));expect(peak).toBeLessThan(.71);expect(peak).toBeGreaterThan(.65);
    expect(a).not.toEqual(b);expect(Math.abs(a[0])).toBeLessThan(.02);expect(Math.abs(a[a.length-1])).toBeLessThan(.02);
    const energy=a.reduce((sum,x)=>sum+x*x,0),attack=a.slice(0,Math.ceil(sampleRate*.008)).reduce((sum,x)=>sum+x*x,0);
    expect(attack/energy).toBeGreaterThan(.95);
  }
});

test('trusted dial turns schedule quiet short real Web Audio only while moving',async({page})=>{
  test.setTimeout(60000);
  await page.addInitScript(()=>{
    const log={starts:[] as {time:number;duration:number;peak:number;loop:boolean;gain:number}[],stops:0};
    Object.defineProperty(window,'__dialFoleyLog',{value:log});let recentGain:GainNode|undefined;
    const origGain=AudioContext.prototype.createGain,origStart=AudioBufferSourceNode.prototype.start,origStop=AudioBufferSourceNode.prototype.stop;
    AudioContext.prototype.createGain=function(){const g=origGain.call(this);recentGain=g;return g;};
    AudioBufferSourceNode.prototype.start=function(...args:Parameters<AudioBufferSourceNode['start']>){
      if(this.buffer&&this.buffer.duration>.018&&this.buffer.duration<.022){let peak=0;for(const x of this.buffer.getChannelData(0))peak=Math.max(peak,Math.abs(x));log.starts.push({time:performance.now(),duration:this.buffer.duration,peak,loop:this.loop,gain:recentGain?.gain.value??-1});}
      return origStart.apply(this,args);
    };
    AudioBufferSourceNode.prototype.stop=function(...args:Parameters<AudioBufferSourceNode['stop']>){if(this.buffer&&this.buffer.duration>.018&&this.buffer.duration<.022)log.stops++;return origStop.apply(this,args);};
  });
  const log=()=>page.evaluate(()=> (window as typeof window & {__dialFoleyLog:{starts:{time:number;duration:number;peak:number;loop:boolean;gain:number}[];stops:number}}).__dialFoleyLog);
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:390,height:844});await page.goto(origin);
  const dial=page.locator('[data-ui=dial]'),radio=page.locator('[data-ui=case]');
  await expect(radio).toHaveAttribute('data-hardware-renderer','webgl',{timeout:20000});
  expect((await log()).starts).toHaveLength(0);
  const arc=async(steps:number,delay=0)=>{const b=await dial.boundingBox();if(!b)throw Error('Dial absent');const cx=b.x+b.width/2,cy=b.y+b.height/2,r=Math.min(b.width,b.height)*.37;await page.mouse.move(cx,cy-r);await page.mouse.down();for(let i=1;i<=steps;i++){const a=i*Math.PI/(2*steps);await page.mouse.move(cx+r*Math.sin(a),cy-r*Math.cos(a));if(delay)await page.waitForTimeout(delay);}await page.mouse.up();};
  // Holding/tapping or sub-detent jitter does not create sound.
  const box=await dial.boundingBox();if(!box)throw Error('Dial absent');const cx=box.x+box.width/2,cy=box.y+box.height/2,r=Math.min(box.width,box.height)*.37;
  await page.mouse.move(cx,cy-r);await page.mouse.down();await page.waitForTimeout(50);
  await page.mouse.move(cx+r*Math.sin(.05),cy-r*Math.cos(.05));expect((await log()).starts).toHaveLength(0);
  // Keep the drag active while moving through real detents; observe actual
  // native AudioBufferSourceNode starts, not a fake sound callback.
  for(let i=1;i<=5;i++){const a=i*Math.PI/10;await page.mouse.move(cx+r*Math.sin(a),cy-r*Math.cos(a));await page.waitForTimeout(88);}
  await expect.poll(async()=> (await log()).starts.length).toBeGreaterThanOrEqual(2);
  const started=await log();expect(started.starts.length).toBeLessThanOrEqual(2);
  for(const s of started.starts){expect(s.duration).toBeCloseTo(DETENT_SECONDS,3);expect(s.peak).toBeLessThan(.71);expect(s.loop).toBe(false);expect(s.gain).toBeGreaterThan(0);expect(s.gain).toBeLessThanOrEqual(.121);}
  for(let i=1;i<started.starts.length;i++)expect(started.starts[i].time-started.starts[i-1].time).toBeGreaterThanOrEqual(DETENT_MIN_INTERVAL_MS-5);
  await page.mouse.up();const quiet=(await log()).starts.length;await page.waitForTimeout(420);expect((await log()).starts).toHaveLength(quiet);
  await dial.focus();await page.keyboard.down("ArrowRight");await page.waitForTimeout(120);await page.keyboard.up("ArrowRight");
  await expect.poll(async()=> (await log()).starts.length).toBe(quiet+1);
  // Fast turning is capped, and pointer cancellation doesn't queue a late sound.
  await page.mouse.move(cx,cy-r);await page.mouse.down();for(let i=1;i<=24;i++){const a=i*Math.PI/48;await page.mouse.move(cx+r*Math.sin(a),cy-r*Math.cos(a));}
  const priorCancel=(await log()).starts.length;await dial.dispatchEvent('pointercancel',{pointerId:1});await page.mouse.up();await page.waitForTimeout(240);expect((await log()).starts).toHaveLength(priorCancel);
  // Existing volume/mute and family playback suppress dial SFX, without changing
  // content playback or the selected station.
  await page.locator('[data-ui=mute]').click();const muted=(await log()).starts.length;await arc(9,30);expect((await log()).starts).toHaveLength(muted);
  await page.locator('[data-ui=mute]').click();await page.locator('[data-ui=play]').click();await expect(page.locator('[data-ui=play]')).toHaveAttribute('aria-pressed','true');const playing=(await log()).starts.length;
  await arc(9,30);expect((await log()).starts).toHaveLength(playing);await page.locator('[data-ui=play]').click();
  await page.locator('[data-ui=record]').click();await page.getByRole('button',{name:'Start recording',exact:true}).click();await expect(page.locator('[data-ui=root]')).toHaveAttribute('data-recording','true');const recording=(await log()).starts.length;
  await page.waitForTimeout(250);expect((await log()).starts).toHaveLength(recording);await page.getByRole('button',{name:'Stop',exact:true}).click();await page.getByRole('button',{name:'Discard',exact:true}).click();await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
  console.log('Real dial foley verified:',JSON.stringify({firstGesture:started.starts,starts:(await log()).starts.length,stops:(await log()).stops}));
});

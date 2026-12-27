/** Original dry, unpitched mechanical detent: one contact transient, no
 * secondary thumps, reverb, oscillators, loops, music or external samples. */
export const DETENT_SECONDS=.010;
export const DETENT_MIN_INTERVAL_MS=65;
export function detentSamples(sampleRate:number,seed:number){
  const size=Math.ceil(sampleRate*DETENT_SECONDS),out=new Float32Array(size);
  let rng=seed|0,fast=0,slow=0,peak=0;
  const coefficient=(hz:number)=>1-Math.exp(-2*Math.PI*hz/sampleRate);
  const a=coefficient(8400),b=coefficient(2800);
  for(let i=0;i<size;i++){
    rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;
    const noise=(rng>>>0)/2147483648-1,t=i/sampleRate;
    fast+=a*(noise-fast);slow+=b*(noise-slow);
    const end=Math.max(0,Math.min(1,(DETENT_SECONDS-t)/.0015));
    const envelope=(1-Math.exp(-t*12000))*Math.exp(-t*650)*end;
    const x=(fast-slow)*envelope;out[i]=x;peak=Math.max(peak,Math.abs(x));
  }
  const scale=peak>0?.70/peak:1;for(let i=0;i<size;i++)out[i]*=scale;
  return out;
}

/** Only a real rotary detent requests the tick. Fast turns discard backlog;
 * pointer release/cancellation or muted/recording/playing state cancels it. */
export class DialFoley {
  private ctx?:AudioContext;
  private buffers:AudioBuffer[]=[];
  private next=0;
  private active=false;
  private pending=false;
  private last=-Infinity;
  private voice?:{source:AudioBufferSourceNode;gain:GainNode};
  private sleep=0;
  private resuming=false;
  constructor(private volume:()=>number){}
  /** Wake audio inside a trusted gesture; never plays on its own. */
  prime(){
    if(!(this.volume()>0))return;
    window.clearTimeout(this.sleep);this.sleep=0;
    try{
      if(!this.ctx||this.ctx.state==='closed'){
        const C=window.AudioContext||(window as typeof window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
        if(!C)return;
        this.ctx=new C();this.buffers=[0x6251aa1,0x4127de3,0x5afc827].map(seed=>{
          const pcm=detentSamples(this.ctx!.sampleRate,seed),buf=this.ctx!.createBuffer(1,pcm.length,this.ctx!.sampleRate);buf.copyToChannel(pcm,0);return buf;
        });
      }
      if(this.ctx.state!=='running'&&!this.resuming){
        this.resuming=true;this.ctx.resume().catch(()=>{}).finally(()=>{
          this.resuming=false;
          const wanted=this.pending;this.pending=false;
          if(wanted&&this.active&&this.ctx?.state==='running')this.step();
          if(!this.active)this.scheduleSleep();
        });
      }
      if(!this.active&&this.ctx.state==="running")this.scheduleSleep();
    }catch{/* A blocked sound must not block operating the radio. */}
  }
  begin(){this.end();this.active=true;this.prime();}
  step(){
    if(!this.active)return;
    if(!(this.volume()>0)){this.pending=false;this.stopVoice();return;}
    if(!this.ctx||this.ctx.state!=='running'||!this.buffers.length){this.pending=true;this.prime();return;}
    const now=performance.now();if(now-this.last<DETENT_MIN_INTERVAL_MS)return;
    this.pending=false;this.last=now;this.play();
  }
  private play(){
    const ctx=this.ctx,vol=this.volume();if(!ctx||ctx.state!=='running'||!(vol>0)||!this.active)return;
    this.stopVoice();
    try{
      const source=ctx.createBufferSource(),gain=ctx.createGain();
      source.buffer=this.buffers[this.next++%this.buffers.length];source.loop=false;
      // Default 75% volume gives about -25.6 dBFS peak. A dry contact
      // tick only; no low thump, tail, multiple impacts or room sound.
      gain.gain.value=.10*Math.min(1,vol);
      source.connect(gain);gain.connect(ctx.destination);
      const voice={source,gain};this.voice=voice;
      source.onended=()=>{source.disconnect();gain.disconnect();if(this.voice===voice)this.voice=undefined;};
      source.start();
    }catch{/* Silence is preferable to interrupting the radio. */}
  }
  private stopVoice(){
    const voice=this.voice,ctx=this.ctx;this.voice=undefined;if(!voice||!ctx)return;
    try{const t=ctx.currentTime;voice.gain.gain.cancelScheduledValues(t);voice.gain.gain.setTargetAtTime(0,t,.001);voice.source.stop(t+.003);}catch{/* Already ended. */}
  }
  private scheduleSleep(){
    window.clearTimeout(this.sleep);if(!this.ctx||this.ctx.state==='closed')return;
    this.sleep=window.setTimeout(()=>{this.sleep=0;if(!this.active&&this.ctx?.state==='running')this.ctx.suspend().catch(()=>{});},350);
  }
  end(){this.active=false;this.pending=false;this.stopVoice();this.scheduleSleep();}
  silence(){this.end();}
}

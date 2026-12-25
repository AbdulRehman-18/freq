/** Original unpitched mechanical foley. No fetched or prerecorded audio.
 * A short dry contact click and a grainy, damped friction slip are made from
 * filtered noise, with three reproducible variations to avoid a robotic tick. */
export function detentSamples(sampleRate:number,seed:number){
  const size=Math.ceil(sampleRate*.058),out=new Float32Array(size);
  let rng=seed|0,fast=0,low=0,contact=0,grain=0,peak=0;
  const coefficient=(hz:number)=>1-Math.exp(-2*Math.PI*hz/sampleRate);
  const a=coefficient(1750),b=coefficient(175),c=coefficient(4800),g=coefficient(84);
  for(let i=0;i<size;i++){
    rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;
    const white=(rng>>>0)/2147483648-1,t=i/sampleRate;
    fast+=a*(white-fast);low+=b*(white-low);contact+=c*(white-contact);grain+=g*(white-grain);
    const tail=Math.min(1,Math.max(0,(.058-t)/.009));
    const stroke=(1-Math.exp(-t*740))*Math.exp(-t*48)*tail;
    const grit=.60+.40*Math.min(1,Math.abs(grain)*7);
    const slip=.72+.24*Math.exp(-Math.pow((t-.017)/.0035,2))+.20*Math.exp(-Math.pow((t-.034)/.0045,2));
    const latch=Math.exp(-t*240)*Math.min(1,t*1800)*tail;
    const x=(fast-low)*stroke*grit*slip*.72+(white-contact)*latch*.31;
    out[i]=x;peak=Math.max(peak,Math.abs(x));
  }
  // Quiet gain is handled by the player; each finite buffer is safely bounded.
  const scale=peak>0?.79/peak:1;for(let i=0;i<size;i++)out[i]*=scale;
  return out;
}

/** Gesture-gated tactile sound. No oscillator, microphone, loop, timers that
 * schedule audio, or autoplay. Old friction tails stop when the hand leaves. */
export class DialFoley {
  private ctx?:AudioContext;
  private buffers:AudioBuffer[]=[];
  private next=0;
  private active=false;
  private angularTravel=0;
  private last=-Infinity;
  private voice?:{source:AudioBufferSourceNode;gain:GainNode};
  private sleep=0;
  private resuming=false;
  constructor(private volume:()=>number){}
  /** Called only inside a trusted pointer/touch gesture. Never plays a sound. */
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
        this.resuming=true;this.ctx.resume().catch(()=>{}).finally(()=>{this.resuming=false;if(!this.active)this.scheduleSleep();});
      }
      if(!this.active&&this.ctx.state==="running")this.scheduleSleep();
    }catch{/* The dial remains usable when the browser blocks audio. */}
  }
  begin(){this.end();this.active=true;this.angularTravel=0;this.prime();}
  turn(degrees:number){
    if(!this.active||!Number.isFinite(degrees))return;
    if(!(this.volume()>0)){this.angularTravel=0;this.stopVoice();return;}
    this.angularTravel=Math.min(13,this.angularTravel+Math.min(36,Math.abs(degrees)));
    if(this.angularTravel<11||!this.ctx||this.ctx.state!=='running'||!this.buffers.length)return;
    const now=performance.now();if(now-this.last<78)return;
    // Discard backlog; fast/rough dragging never queues a burst after release.
    this.angularTravel=0;this.last=now;this.play();
  }
  private play(){
    const ctx=this.ctx,vol=this.volume();if(!ctx||ctx.state!=='running'||!(vol>0)||!this.active)return;
    this.stopVoice();
    try{
      const source=ctx.createBufferSource(),gain=ctx.createGain();
      source.buffer=this.buffers[this.next++%this.buffers.length];source.loop=false;
      // At default 75% volume the peak is around -22 dBFS before device level.
      gain.gain.value=.14*Math.min(1,vol);
      source.connect(gain);gain.connect(ctx.destination);
      const voice={source,gain};this.voice=voice;
      source.onended=()=>{source.disconnect();gain.disconnect();if(this.voice===voice)this.voice=undefined;};
      source.start();
    }catch{/* No sound is preferable to interrupting the radio. */}
  }
  private stopVoice(){
    const voice=this.voice,ctx=this.ctx;this.voice=undefined;if(!voice||!ctx)return;
    try{const t=ctx.currentTime;voice.gain.gain.cancelScheduledValues(t);voice.gain.gain.setTargetAtTime(0,t,.001);voice.source.stop(t+.004);}catch{/* Already ended. */}
  }
  private scheduleSleep(){
    window.clearTimeout(this.sleep);if(!this.ctx||this.ctx.state==='closed')return;
    this.sleep=window.setTimeout(()=>{this.sleep=0;if(!this.active&&this.ctx?.state==='running')this.ctx.suspend().catch(()=>{});},350);
  }
  end(){this.active=false;this.angularTravel=0;this.stopVoice();this.scheduleSleep();}
  /** Immediate suppression for playback, mute, recording, or foreground loss. */
  silence(){this.end();}
}

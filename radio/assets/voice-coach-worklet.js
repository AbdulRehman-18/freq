// FREQ Voice Coach capture. No recording or persistent storage; 16kHz mono PCM
// delivered in small batches through the explicitly authorized session.
class FreqCoachCapture extends AudioWorkletProcessor {
  constructor(){super();this.phase=0;this.sum=0;this.count=0;this.chunk=new Int16Array(320);this.i=0;}
  process(inputs) {
    const channel=inputs[0]?.[0];
    if (!channel) return true;
    for(const sample of channel){
      this.sum+=sample;this.count++;this.phase+=16000;
      if(this.phase>=sampleRate){
        this.phase-=sampleRate;
        const v=Math.max(-1,Math.min(1,this.sum/this.count));
        this.chunk[this.i++]=v<0?Math.round(v*32768):Math.round(v*32767);
        this.sum=0;this.count=0;
        if(this.i===320){
          const buffer=new ArrayBuffer(640), dv=new DataView(buffer);
          for(let n=0;n<320;n++)dv.setInt16(n*2,this.chunk[n],true);
          this.port.postMessage(buffer,[buffer]);this.i=0;
        }
      }
    }
    return true;
  }
}
registerProcessor("freq-coach-capture",FreqCoachCapture);

import {ConversationAgent} from "./vendor/sarvam-voice/conversation";
import {AgentState,InteractionType,type AsyncAudioInterface,type AudioData} from "./vendor/sarvam-voice/types";

class CoachAudio implements AsyncAudioInterface {
  private context?:AudioContext;
  private stream?:MediaStream;
  private node?:AudioWorkletNode;
  private input?:MediaStreamAudioSourceNode;
  private gain?:GainNode;
  private outputGain?:GainNode;
  private playing=new Set<AudioBufferSourceNode>();
  private next=0;
  private ended=false;
  private pending=0;
  constructor(private readonly fail:()=>void){}
  async prepare(){
    if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext)throw new Error("Microphone not supported in this browser.");
    const ctx=this.context=new AudioContext();
    if(!ctx.audioWorklet)throw new Error("Live audio is unavailable here. Record normally.");
    const resume=ctx.resume().catch(()=>{});
    const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(this.ended){stream.getTracks().forEach(t=>t.stop());return false;}
    this.stream=stream;
    for(const track of stream.getTracks())track.onended=track.onmute=()=>this.fail();
    await resume;
    if(this.ended||ctx.state!=="running")throw new Error("Audio could not start. Record normally or retry.");
    await ctx.audioWorklet.addModule("/fonts/voice-coach-worklet.js");
    return !this.ended;
  }
  async start(cb:(audio:AudioData,frames:number)=>Promise<void>){
    const ctx=this.context,stream=this.stream;
    if(this.ended||!ctx||!stream)throw new Error("Microphone grant ended");
    const source=this.input=ctx.createMediaStreamSource(stream);
    const node=this.node=new AudioWorkletNode(ctx,"freq-coach-capture");
    const muted=this.gain=ctx.createGain();muted.gain.value=0;
    node.port.onmessage=e=>{
      if(this.ended||!(e.data instanceof ArrayBuffer)||e.data.byteLength!==640)return;
      if(this.pending>=6){this.fail();return;}
      this.pending++;
      void cb(new Uint8Array(e.data),320).catch(()=>this.fail()).finally(()=>{this.pending--;});
    };
    source.connect(node);node.connect(muted);muted.connect(ctx.destination);
    const output=this.outputGain=ctx.createGain();output.gain.value=.8;output.connect(ctx.destination);
  }
  async output(bytes:AudioData,sampleRate=16000){
    const ctx=this.context;
    if(this.ended||!ctx||!this.outputGain||!bytes.length||bytes.length%2||sampleRate!==16000)return;
    if(this.next-ctx.currentTime>3){this.fail();return;}
    const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
    const buffer=ctx.createBuffer(1,bytes.length/2,16000),v=buffer.getChannelData(0);
    for(let i=0;i<v.length;i++)v[i]=dv.getInt16(i*2,true)/32768;
    const source=ctx.createBufferSource();source.buffer=buffer;source.connect(this.outputGain);
    this.playing.add(source);source.onended=()=>{this.playing.delete(source);source.disconnect();};
    const when=Math.max(ctx.currentTime+.025,this.next);this.next=when+buffer.duration;source.start(when);
  }
  interrupt(){for(const source of this.playing){try{source.stop();source.disconnect();}catch{}}this.playing.clear();this.next=0;}
  async stop(){
    if(this.ended)return;this.ended=true;
    for(const track of this.stream?.getTracks()||[]){track.onended=track.onmute=null;track.stop();}
    this.stream=undefined;
    this.node?.port.close();this.node?.disconnect();this.input?.disconnect();this.gain?.disconnect();
    this.interrupt();this.outputGain?.disconnect();
    await this.context?.close().catch(()=>{});this.context=undefined;
  }
}

type CoachState="connecting"|"listening"|"speaking"|"ended"|"error";
export class VoiceCoach {
  private audio:CoachAudio;
  private agent?:ConversationAgent;
  private active=true;
  private timer?:number;
  private connectionTimer?:number;
  constructor(private change:(state:CoachState)=>void,private prompt:(text:string)=>void){
    this.audio=new CoachAudio(()=>this.stop("error"));
  }
  async start(grant:()=>Promise<{grant:string;seconds:number}>){
    try{
      if(!await this.audio.prepare()||!this.active)return;
      const ticket=await grant();
      if(!this.active)return;
      if(typeof ticket.grant!=="string"||!/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(ticket.grant)||ticket.seconds!==60)throw new Error("Session unavailable");
      this.agent=new ConversationAgent({
        apiKey:"",baseUrl:location.origin+"/voice-coach/sdk/",customHeaders:{"X-Freq-Coach":ticket.grant},
        config:{org_id:"freq",workspace_id:"freq",app_id:"freq",version:1,user_identifier:"freq",user_identifier_type:"custom",interaction_type:InteractionType.CALL,input_sample_rate:16000,output_sample_rate:16000},
        audioInterface:this.audio,
        stateCallback:(state:AgentState)=>{
          if(!this.active)return;
          if(state===AgentState.LISTENING||state===AgentState.SPEAKING){
            clearTimeout(this.connectionTimer);
            this.change(state===AgentState.LISTENING?"listening":"speaking");
          }else if(state===AgentState.ERROR)this.stop("error");
        },
        transcriptCallback:async(msg)=>{if(this.active&&msg.role==="bot")this.prompt(msg.content.slice(0,300));},
        endCallback:async()=>this.stop("ended"),
      });
      this.connectionTimer=window.setTimeout(()=>this.stop("error"),20000);
      this.timer=window.setTimeout(()=>this.stop("ended"),ticket.seconds*1000);
      await this.agent.start();
      if(!this.active)await this.agent.stop();
    }catch{this.stop("error");}
  }
  stop(state:CoachState="ended"){
    if(!this.active)return;this.active=false;
    clearTimeout(this.timer);clearTimeout(this.connectionTimer);
    void this.audio.stop();void this.agent?.stop().catch(()=>{});
    this.prompt("");this.change(state);
  }
}

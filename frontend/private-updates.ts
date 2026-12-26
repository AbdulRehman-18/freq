/** Realtime carries only an invalidation hint. REST owns all actual state. */
export function privateTopic(id:string){
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)?"freq:user:"+id:undefined;
}
export function isRefreshSignal(payload:unknown):boolean{
  return !!payload&&typeof payload==="object"&&!Array.isArray(payload)&&Object.keys(payload).length===1&&Object.hasOwn(payload,"type")&&(payload as {type?:unknown}).type==="refresh";
}
type Clock={now:()=>number;set:(fn:()=>void,ms:number)=>number;clear:(id:number)=>void};
/** One in-flight REST refresh, bounded coalescing, no forgotten invalidations,
 * no stale timer or response scheduling work after the account is stopped. */
export class RefreshQueue{
  private timer:number|undefined;
  private due=Infinity;
  private run:object|undefined;
  private dirty=false;
  private last=-Infinity;
  private epoch=0;
  constructor(private clock:Clock,private active:()=>boolean,private read:(invalidated:boolean)=>Promise<void>,private delay:()=>number){}
  request(urgent=false){
    if(!this.active())return;
    if(urgent)this.dirty=true;
    if(this.run)return;
    const now=this.clock.now();
    const next=this.dirty?Math.max(now+180,this.last+700):now+this.delay();
    if(this.timer!==undefined&&this.due<=next)return;
    if(this.timer!==undefined)this.clock.clear(this.timer);
    const epoch=this.epoch;this.due=next;
    this.timer=this.clock.set(()=>{if(epoch!==this.epoch)return;this.timer=undefined;this.due=Infinity;void this.flush();},Math.max(0,next-now));
  }
  stop(){
    ++this.epoch;if(this.timer!==undefined)this.clock.clear(this.timer);this.timer=undefined;this.due=Infinity;this.run=undefined;this.dirty=false;this.last=-Infinity;
  }
  private async flush(){
    if(!this.active()||this.run)return;
    const token={},epoch=this.epoch;this.run=token;this.last=this.clock.now();
    const invalidated=this.dirty;this.dirty=false;
    try{await this.read(invalidated);}catch{/* App-specific error handler owns presentation. */}
    finally{if(epoch===this.epoch&&this.run===token){this.run=undefined;this.request();}}
  }
}

// A small, native modal coachmark layer. Actual controls remain visible but
// inert: a tutorial never starts media, submits a form or changes a station.
export type GuideStep = {target:HTMLElement;title:string;copy:string;round?:boolean};
export type GuideResult = "done"|"skipped"|"interrupted";
export type GuideProgress = {kind:"pending";step:number}|{kind:"done"|"skipped"};

export async function guideScopeKey(mode:"hosted"|"demo",id:string):Promise<string|undefined>{
  if(!id)return;
  try{
    // Only an opaque server identity, never a bearer token, email or name.
    const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("freq-guide-v1:"+mode+":"+id));
    return "freqGuide.v1."+Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
  }catch{return undefined;}
}
export function parseGuideProgress(raw:string|null):GuideProgress|undefined{
  if(raw==="done"||raw==="skipped")return {kind:raw};
  const match=/^pending:([0-5])$/.exec(raw||"");
  return match?{kind:"pending",step:Number(match[1])}:undefined;
}
export const serializeGuideProgress=(p:GuideProgress)=>p.kind==="pending"?"pending:"+p.step:p.kind;
const node=<K extends keyof HTMLElementTagNameMap>(tag:K,cls:string,text="")=>{
  const n=document.createElement(tag);if(cls)n.className=cls;n.textContent=text;return n;
};
const btn=(label:string,cls:string,run:()=>void)=>{
  const b=node("button",cls,label);b.type="button";b.onclick=run;return b;
};
const clamp=(n:number,lo:number,hi:number)=>Math.min(Math.max(n,lo),Math.max(lo,hi));
const arrow=(direction:"back"|"next"|"done")=>{
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 20 20");svg.setAttribute("width","18");svg.setAttribute("height","18");svg.setAttribute("aria-hidden","true");svg.setAttribute("focusable","false");
  const path=document.createElementNS("http://www.w3.org/2000/svg","path");
  path.setAttribute("d",direction==="back"?"M12.5 4.5 7 10l5.5 5.5":direction==="next"?"M7.5 4.5 13 10l-5.5 5.5":"m4.5 10 3.5 3.5 7.5-7.5");
  path.setAttribute("fill","none");path.setAttribute("stroke","currentColor");path.setAttribute("stroke-width","2");path.setAttribute("stroke-linecap","round");path.setAttribute("stroke-linejoin","round");svg.append(path);return svg;
};

export class GuidedTour {
  private modal=node("dialog","freq-guide-layer");
  private spotlight=node("div","freq-guide-spotlight");
  private card=node("section","freq-guide-card");
  private tip=node("div","freq-guide-tip");
  private heading=node("h2","freq-guide-heading");
  private copy=node("p","freq-guide-copy");
  private counter=node("span","freq-guide-counter");
  private progress=node("div","freq-guide-progress");
  private previous:HTMLButtonElement;
  private next:HTMLButtonElement;
  private skip:HTMLButtonElement;
  private index=0;
  private raf=0;
  private observer?:ResizeObserver;
  private active=false;
  private wasInert=false;
  private motion?:Animation;
  private focusMotion?:Animation;
  private readonly initialScroll=window.scrollY;
  constructor(private steps:GuideStep[],private onStep:(index:number)=>void,
    private onFinish:(result:GuideResult)=>void,private restore:HTMLElement,private app:HTMLElement){
    this.modal.setAttribute("aria-labelledby","freq-guide-heading");
    this.modal.setAttribute("aria-describedby","freq-guide-copy freq-guide-counter freq-guide-safety");
    this.modal.setAttribute("aria-modal","true");
    this.modal.dataset.ui="guided-tour";
    this.heading.id="freq-guide-heading";this.heading.tabIndex=-1;
    this.copy.id="freq-guide-copy";this.counter.id="freq-guide-counter";
    this.counter.setAttribute("aria-live","polite");
    this.spotlight.setAttribute("aria-hidden","true");this.tip.setAttribute("aria-hidden","true");
    this.progress.setAttribute("aria-hidden","true");
    const top=node("div","freq-guide-top"),meta=node("div","freq-guide-meta");
    meta.append(node("span","freq-guide-kicker","Radio guide"),this.counter);
    this.skip=btn("Skip","freq-guide-skip",()=>this.finish("skipped"));
    this.skip.ariaLabel="Skip guide";top.append(meta,this.skip);
    const body=node("div","freq-guide-body");body.append(this.heading,this.copy);
    const safety=node("p","freq-guide-safety","Tour only. Controls cannot activate until you exit the guide.");safety.id="freq-guide-safety";
    const controls=node("div","freq-guide-controls");
    this.previous=btn("","freq-guide-back",()=>this.show(this.index-1));
    this.previous.ariaLabel="Previous guide step";this.previous.append(arrow("back"));
    this.next=btn("Next","freq-guide-next",()=>this.index===this.steps.length-1?this.finish("done"):this.show(this.index+1));
    this.next.ariaLabel="Next guide step";
    controls.append(this.previous,this.progress,this.next);
    this.card.append(top,body,safety,controls);
    this.modal.append(this.spotlight,this.tip,this.card);
    this.modal.addEventListener("cancel",e=>{e.preventDefault();this.finish("skipped");});
    this.modal.addEventListener("close",()=>{if(this.active)this.finish("interrupted",false);});
  }
  start(index=0){
    if(!this.steps.length||this.active||!this.steps.every(s=>s.target.isConnected))return false;
    document.body.append(this.modal);
    try{this.modal.showModal();}catch{this.modal.remove();return false;}
    this.active=true;
    // Native showModal gives a focus trap; explicit inert also removes the
    // underlying application from accessibility navigation on older hosts.
    this.wasInert=this.app.inert;this.app.inert=true;
    window.addEventListener("resize",this.schedule);
    window.addEventListener("scroll",this.schedule,true);
    window.visualViewport?.addEventListener("resize",this.schedule);
    window.visualViewport?.addEventListener("scroll",this.schedule);
    this.observer=new ResizeObserver(this.schedule);
    void document.fonts?.ready.then(()=>this.schedule());
    this.show(clamp(index,0,this.steps.length-1));return this.active;
  }
  private bounds(){
    const v=window.visualViewport,style=getComputedStyle(this.modal);
    const left=(v?.offsetLeft||0)+Math.max(12,parseFloat(style.paddingLeft)||0);
    const top=(v?.offsetTop||0)+Math.max(12,parseFloat(style.paddingTop)||0);
    const right=(v?.offsetLeft||0)+(v?.width||innerWidth)-Math.max(12,parseFloat(style.paddingRight)||0);
    const bottom=(v?.offsetTop||0)+(v?.height||innerHeight)-Math.max(12,parseFloat(style.paddingBottom)||0);
    return {left,top,right,bottom};
  }
  private show(index:number){
    if(!this.active||index<0||index>=this.steps.length)return;
    const step=this.steps[index];
    if(!step.target.isConnected||step.target.getBoundingClientRect().width<=0){this.finish("interrupted",false);return;}
    this.index=index;this.modal.dataset.step=String(index+1);this.modal.dataset.target=step.target.dataset.ui||"";
    this.counter.textContent=(index+1)+" / "+this.steps.length;
    this.heading.textContent=step.title;this.copy.textContent=step.copy;
    this.previous.disabled=index===0;const last=index===this.steps.length-1;
    this.next.replaceChildren(node("span","",last?"Done":"Next"),arrow(last?"done":"next"));
    this.next.ariaLabel=last?"Finish guide":"Next guide step";
    this.progress.replaceChildren(...this.steps.map((_,i)=>node("span",i===index?"current":i<index?"seen":"")));
    this.spotlight.dataset.round=String(!!step.round);
    this.observer?.disconnect();this.observer?.observe(step.target);
    // On mobile the real controls below the fold are scrolled into view first.
    const r=step.target.getBoundingClientRect(),b=this.bounds();
    if(r.top<b.top+6||r.bottom>b.bottom-6)step.target.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
    this.place();if(!this.active)return;this.onStep(index);
    this.motion?.cancel();this.focusMotion?.cancel();
    if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
      // Move into the final anchor-relative position, never across an unrelated control.
      const side=this.card.dataset.side,offset=side==="above"?"0,5px":side==="left"?"5px,0":side==="right"?"-5px,0":"0,-5px";
      this.motion=this.card.animate([{opacity:0.65,transform:`translate(${offset})`},{opacity:1,transform:"translate(0,0)"}],{duration:210,easing:"cubic-bezier(.2,.78,.26,1)",fill:"none"});
      this.focusMotion=this.spotlight.animate([{borderColor:"#ffe1ba"},{borderColor:"#f7a24d"}],{duration:260,easing:"ease-out",fill:"none"});
    }
    this.heading.focus({preventScroll:true});
  }
  private schedule=()=>{
    if(!this.active||this.raf)return;
    this.raf=requestAnimationFrame(()=>{this.raf=0;this.place();});
  };
  private place(){
    if(!this.active)return;
    const target=this.steps[this.index].target,r=target.getBoundingClientRect(),b=this.bounds();
    if(!target.isConnected||r.width<=0||r.height<=0||r.right<b.left||r.left>b.right||r.bottom<0||r.top>innerHeight){
      // A station/session change cannot leave a coachmark on a stale element.
      this.finish("interrupted",false);return;
    }
    const pad=7,gap=13;
    const x=clamp(r.left-pad,0,innerWidth),y=clamp(r.top-pad,0,innerHeight);
    const w=Math.max(1,Math.min(innerWidth,r.right+pad)-x),h=Math.max(1,Math.min(innerHeight,r.bottom+pad)-y);
    Object.assign(this.spotlight.style,{left:x+"px",top:y+"px",width:w+"px",height:h+"px"});
    const cw=Math.min(320,b.right-b.left),available=Math.max(120,b.bottom-b.top);
    this.card.style.width=cw+"px";
    this.card.style.maxHeight=available+"px";
    const ch=this.card.getBoundingClientRect().height;
    const below=b.bottom-(y+h+gap),above=y-gap-b.top;
    const leftRoom=x-gap-b.left,rightRoom=b.right-(x+w+gap);
    let cx=clamp(x+w/2-cw/2,b.left,b.right-cw),cy=0,side:"above"|"below"|"left"|"right"|"compact"="compact";
    if(below>=ch){cy=y+h+gap;side="below";}
    else if(above>=ch){cy=y-gap-ch;side="above";}
    else if(rightRoom>=cw||leftRoom>=cw){
      side=rightRoom>=cw?"right":"left";cx=side==="right"?x+w+gap:x-gap-cw;
      cy=clamp(y+h/2-ch/2,b.top,b.bottom-ch);
    }else{
      // Compact landscape/zoom can scroll inside the card. Keep controls usable.
      const room=Math.max(120,above,below);
      this.card.style.maxHeight=Math.min(available,room)+"px";
      const actual=this.card.getBoundingClientRect().height;
      cy=below>=above?clamp(y+h+gap,b.top,b.bottom-actual):clamp(y-gap-actual,b.top,b.bottom-actual);
    }
    this.card.style.left=cx+"px";this.card.style.top=cy+"px";this.card.dataset.side=side;
    // A tiny pointer joins the popover to its true anchor without covering it.
    const actual=this.card.getBoundingClientRect().height;
    this.tip.hidden=side==="compact";this.tip.dataset.side=side;
    if(side==="above"||side==="below"){
      const tx=clamp(x+w/2-6,cx+16,cx+cw-28),ty=side==="below"?cy-8:cy+actual;
      Object.assign(this.tip.style,{left:tx+"px",top:ty+"px"});
    }else if(side==="left"||side==="right"){
      const ty=clamp(y+h/2-6,cy+16,cy+actual-28),tx=side==="right"?cx-8:cx+cw;
      Object.assign(this.tip.style,{left:tx+"px",top:ty+"px"});
    }
  }
  finish(result:GuideResult,focus=true){
    if(!this.active)return;
    this.active=false;cancelAnimationFrame(this.raf);this.raf=0;this.motion?.cancel();this.focusMotion?.cancel();
    this.observer?.disconnect();
    this.app.inert=this.wasInert;
    window.removeEventListener("resize",this.schedule);
    window.removeEventListener("scroll",this.schedule,true);
    window.visualViewport?.removeEventListener("resize",this.schedule);
    window.visualViewport?.removeEventListener("scroll",this.schedule);
    if(this.modal.open)this.modal.close();
    this.modal.remove();
    if(focus&&this.restore.isConnected){
      window.scrollTo({top:this.initialScroll,behavior:"instant"});
      this.restore.focus({preventScroll:true});
    }
    this.onFinish(result);
  }
}

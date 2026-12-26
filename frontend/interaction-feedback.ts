/** Tactile feedback for the application's actual semantic controls. Never
 * intercept activation, synthesize clicks, or change button geometry. A short
 * minimum press dwell lets a quick tap register visibly before its release. */
const PRESS_DWELL=95;
type PressState={since:number;release?:number};
export function installPressFeedback(root:HTMLElement){
  const states=new Map<HTMLButtonElement,PressState>();
  const pointers=new Map<number,HTMLButtonElement>();
  const keys=new Map<string,HTMLButtonElement>();
  const button=(target:EventTarget|null)=>{
    if(!(target instanceof Element))return;
    const b=target.closest<HTMLButtonElement>("button");
    return b&&root.contains(b)&&!b.disabled?b:undefined;
  };
  function begin(b:HTMLButtonElement){
    const previous=states.get(b);
    if(previous?.release!==undefined)window.clearTimeout(previous.release);
    states.set(b,{since:performance.now()});b.dataset.pressFeedback="down";
  }
  function end(b:HTMLButtonElement,immediate=false){
    const state=states.get(b);if(!state)return;
    if(state.release!==undefined)window.clearTimeout(state.release);
    const finish=()=>{if(states.get(b)!==state)return;states.delete(b);delete b.dataset.pressFeedback;};
    const delay=immediate?0:Math.max(0,PRESS_DWELL-(performance.now()-state.since));
    if(delay)state.release=window.setTimeout(finish,delay);else finish();
  }
  function cancel(){
    for(const b of states.keys())end(b,true);
    pointers.clear();keys.clear();
  }
  root.addEventListener("pointerdown",e=>{
    if(e.button!==0||!e.isPrimary)return;
    const b=button(e.target);if(!b)return;
    pointers.set(e.pointerId,b);begin(b);
  },true);
  function pointerEnd(e:PointerEvent,immediate=false){
    const b=pointers.get(e.pointerId);if(!b)return;
    pointers.delete(e.pointerId);end(b,immediate);
  }
  document.addEventListener("pointerup",e=>pointerEnd(e),true);
  document.addEventListener("pointercancel",e=>pointerEnd(e,true),true);
  root.addEventListener("lostpointercapture",e=>pointerEnd(e as PointerEvent),true);
  root.addEventListener("pointerout",e=>{
    const b=pointers.get(e.pointerId);
    if(b&&e.target instanceof Node&&b.contains(e.target)&&!(e.relatedTarget instanceof Node&&b.contains(e.relatedTarget)))pointerEnd(e,true);
  },true);
  root.addEventListener("keydown",e=>{
    if(e.repeat||![" ","Enter"].includes(e.key))return;
    const b=button(e.target);if(!b)return;
    keys.set(e.key,b);begin(b);
  },true);
  document.addEventListener("keyup",e=>{
    const b=keys.get(e.key);if(b){keys.delete(e.key);end(b);}
  },true);
  root.addEventListener("focusout",e=>{
    const b=e.target instanceof HTMLButtonElement?e.target:undefined;if(!b)return;
    for(const [k,held] of keys)if(held===b){keys.delete(k);end(b,true);}
  },true);
  // Assistive-technology activation can arrive without pointer/key events.
  root.addEventListener("click",e=>{
    const b=button(e.target);
    if(e.isTrusted&&e.detail===0&&b&&!states.has(b)){begin(b);end(b);}
  },true);
  window.addEventListener("blur",cancel);
  window.addEventListener("pagehide",cancel);
  window.addEventListener("freq-host-hidden",cancel);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)cancel();});
}

/** A read-only reviewer station from the project's existing fictional seed.
 *  No Auth client, user storage, recording, provider calls or backend state. */
export const SAMPLE_EPISODE="sample-cassette";
export function isReviewerPreview(location:Pick<Location,"pathname"|"search"|"hash">){
  // A callback or invitation always retains the regular auth path.
  return location.pathname==="/"&&location.search==="?demo=sample"&&location.hash==="";
}
export function memoryPreferences():Pick<Storage,"getItem"|"setItem"|"removeItem">{
  const values=new Map<string,string>();
  return {getItem:key=>values.get(key)??null,setItem:(key,value)=>{values.set(key,String(value));},removeItem:key=>{values.delete(key);}};
}
export function reviewerState(){
  const mum={id:"sample-mum",name:"Mum"},dad={id:"sample-dad",name:"Dad"},listener={id:"sample-listener",name:"Listener"};
  return {...listener,server_now:Date.now()/1000,replies:[],private_voices:[],stations:[{
    id:"sample-station",name:"Family Chaos FM",owner:mum.id,freq:"98.3",zone:"UTC",alarm:"20:00",lang:"en-IN",
    members:[mum,dad,listener],pending:0,drops:[],early_listens:[],links:[],
    episodes:[{id:SAMPLE_EPISODE,day:"2026-12-01",edition:1,revision:1,status:"ready",parts:[
      {id:"sample-mum-drop",name:mum.name,author:mum.id,start:0,end:8.953666666666667,captions:{"en-IN":"We picked the first tomatoes from the garden this morning. There were exactly three. Your dad wants to make tomato soup, so I told him to wait until next week."}},
      {id:"sample-dad-drop",name:dad.name,author:dad.id,start:8.953666666666667,end:17.375375,captions:{"en-IN":"I finally fixed the bicycle! I rode it all the way down to the lake. Next time you’re here, let’s go together. I’ll bring the sandwiches."}}
    ]}]
  }]};
}
export async function reviewerAudio(){
  const response=await fetch("/fonts/reviewer-sample.25e27cfc8ee4.mp3",{method:"GET",credentials:"omit",redirect:"error",cache:"force-cache",signal:AbortSignal.timeout(15000)});
  if(!response.ok||!response.headers.get("content-type")?.toLowerCase().startsWith("audio/"))throw new Error("Sample unavailable");
  const blob=await response.blob();
  if(!blob.size||blob.size>250000)throw new Error("Invalid sample asset");
  return blob;
}

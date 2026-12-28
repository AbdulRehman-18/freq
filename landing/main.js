"use strict";
const screens={
  radio:{title:"Your radio.",caption:"A real tuning dial, familiar voices and one place to listen.",alt:"The FREQ. radio interface with its FM tuner, family members, cassette and transport."},
  record:{title:"Record a little moment.",caption:"A real voice meter and simple recording controls, before you choose to share.",alt:"The FREQ. recording panel, ready to record a voice drop."},
  captions:{title:"Follow the words.",caption:"Listen to the original and read whatever captions are available for that segment.",alt:"The FREQ. cassette open with the available English captions from a fictional recording."},
  archive:{title:"Keep every edition.",caption:"Dated cassettes preserve the voices and moments you can revisit.",alt:"The FREQ. cassette archive showing a dated fictional episode."},
  private:{title:"Just for someone.",caption:"Choose a family member for a private voice note that never enters a broadcast.",alt:"The FREQ. private voice-note recipient selection panel."}
};
const tour={
  record:{step:"01 — RECORD",heading:"Thirty seconds can mean a lot.",text:"A garden story. An update from work. Something funny that happened on the way home. Tap Record, listen back, and choose what to share.",bullets:["Up to 60 seconds per recording","Language choice and explicit consent","No microphone access until you start"]},
  radio:{step:"02 — BROADCAST",heading:"Everyone has a place on air.",text:"Set the evening broadcast time for your family. FREQ. assembles shared original voices into an episode, with optional available narration. More shared voices can form an additional edition.",bullets:["Scheduled station-local broadcast","Manual additional same-day editions","Original recordings, not cloned voices"]},
  captions:{step:"03 — LISTEN",heading:"Hear the voice. Follow the story.",text:"Tune into a cassette and move from speaker to speaker. Turn on captions and select the language actually available for the segment.",bullets:["Real speaker and segment timeline","Pause, seek and skip without losing your place","Optional translated captions when processed"]},
  private:{step:"04 — REPLY",heading:"Some things are just between you.",text:"Reply to a precise moment in a conversation or send a private voice note to one family member. It stays out of your shared show.",bullets:["Choose a single recipient","Timestamped episode replies","No AI processing of private voices"]},
  archive:{step:"05 — KEEP",heading:"Yesterday, on a cassette.",text:"Every episode becomes a dated cassette. Pick a show, hear individual contributions again and revisit the moments you want to keep.",bullets:["Separate editions, even on the same day","Browse by cassette or family member","Optional author-approved story search"]}
};
const byId=id=>document.getElementById(id);
function reveal(image){
  if(window.matchMedia("(prefers-reduced-motion: reduce)").matches||typeof image.animate!=="function")return;
  const selected=image.src;
  image.decode().then(()=>{
    if(image.src!==selected)return;
    image.getAnimations().forEach(animation=>animation.cancel());
    image.animate([{opacity:.70},{opacity:1}],{duration:180,easing:"ease-out"});
  }).catch(()=>{});
}
function setupTabs(selector,key,select){
  const tabs=Array.from(document.querySelectorAll(selector));
  function activate(tab,focus=false){
    if(!tab)return;
    for(const button of tabs){
      const on=button===tab;
      button.setAttribute("aria-selected",String(on));
      button.tabIndex=on?0:-1;
    }
    select(tab.dataset[key],tab);
    if(focus)tab.focus();
  }
  for(const tab of tabs){
    tab.addEventListener("click",()=>activate(tab));
    tab.addEventListener("keydown",event=>{
      const i=tabs.indexOf(tab);
      const next=event.key==="ArrowRight"||event.key==="ArrowDown"?(i+1)%tabs.length:event.key==="ArrowLeft"||event.key==="ArrowUp"?(i+tabs.length-1)%tabs.length:event.key==="Home"?0:event.key==="End"?tabs.length-1:-1;
      if(next!==-1){event.preventDefault();activate(tabs[next],true);}
    });
  }
}
setupTabs("[data-gallery]","gallery",(key,tab)=>{
  const s=screens[key];
  const img=byId("gallery-image");
  const order=["radio","record","captions","archive","private"], labels={radio:"Radio",record:"Record",captions:"Captions",archive:"Archive",private:"Private"};
  const i=order.indexOf(key);
  const previous=key==="radio"?"record":order[(i+order.length-1)%order.length];
  const next=key==="radio"?"archive":order[(i+1)%order.length];
  img.src="assets/"+key+"-phone.png";img.alt=s.alt;
  byId("gallery-left").src="assets/"+previous+"-phone.png";
  byId("gallery-right").src="assets/"+next+"-phone.png";
  byId("gallery-left-caption").textContent=labels[previous];
  byId("gallery-center-caption").textContent=labels[key];
  byId("gallery-right-caption").textContent=labels[next];
  byId("gallery-title").textContent=s.title;byId("gallery-caption").textContent=s.caption;
  byId("gallery-panel").setAttribute("aria-labelledby",tab.id);reveal(img);
});
setupTabs("[data-tour]","tour",(key,tab)=>{
  const t=tour[key], image=byId("tour-image");
  byId("tour-step").textContent=t.step;byId("tour-heading").textContent=t.heading;byId("tour-text").textContent=t.text;
  const list=byId("tour-list");list.replaceChildren(...t.bullets.map(text=>{const li=document.createElement("li");li.textContent=text;return li;}));
  image.loading="eager";image.src="assets/"+key+"-phone.png";image.alt=screens[key].alt;
  byId("tour-panel").setAttribute("aria-labelledby",tab.id);reveal(image);
});
for(const link of document.querySelectorAll(".mobile-nav nav a"))link.addEventListener("click",()=>{link.closest("details").open=false;});
document.addEventListener("keydown",event=>{if(event.key==="Escape"){const menu=document.querySelector(".mobile-nav[open]");if(menu){menu.open=false;menu.querySelector("summary").focus();}}});

// Progressive, one-shot reveals only for product media below the first fold.
// Nothing starts hidden; disabling JS or motion leaves every section readable.
const motionPreference=window.matchMedia("(prefers-reduced-motion: reduce)");
if("IntersectionObserver" in window&&!motionPreference.matches){
  const activeReveals=new Set();
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting)continue;
      observer.unobserve(entry.target);
      if(motionPreference.matches||typeof entry.target.animate!=="function")continue;
      const animation=entry.target.animate(
        [{opacity:.72,transform:"translateY(13px)"},{opacity:1,transform:"translateY(0)"}],
        {duration:320,easing:"cubic-bezier(.2,.72,.32,1)"}
      );
      activeReveals.add(animation);
      animation.finished.then(()=>activeReveals.delete(animation),()=>activeReveals.delete(animation));
    }
  },{threshold:.18});
  for(const element of document.querySelectorAll(".gallery-portrait,.feature-art,.story-stage,.tour-device")){
    if(element.getBoundingClientRect().top>window.innerHeight*.94)observer.observe(element);
  }
  motionPreference.addEventListener?.("change",event=>{
    if(event.matches){observer.disconnect();for(const animation of activeReveals)animation.cancel();activeReveals.clear();}
  });
}

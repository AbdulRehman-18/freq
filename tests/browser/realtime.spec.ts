import {test,expect,type Page,type WebSocketRoute} from '@playwright/test';
import {readFileSync} from 'node:fs';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
const A='a3409651-17b3-4578-8f71-394e5c4f7b30',B='b3409651-17b3-4578-8f71-394e5c4f7b30';
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const person=(id:string)=>({id,name:id===A?'Fixture Listener':'Fixture Member'});
const session=(id:string)=>{
  const epoch=Math.floor(Date.now()/1000),b=(o:object)=>Buffer.from(JSON.stringify(o)).toString('base64url');
  return {access_token:b({alg:'HS256',typ:'JWT'})+'.'+b({sub:id,aud:'authenticated',exp:epoch+3600,iat:epoch})+'.fixture',token_type:'bearer',expires_in:3600,expires_at:epoch+3600,refresh_token:'fixture-refresh',user:{id,aud:'authenticated',role:'authenticated',email:'listener@example.invalid',created_at:'2026-12-25T00:00:00Z',app_metadata:{},user_metadata:{},identities:[]}};
};
function station(name='Fixture Family'){return {id:'fixture-station',owner:A,name,freq:'98.3',zone:'UTC',alarm:'20:00',lang:'en-IN',members:[person(A),person(B)],episodes:[],pending:0,drops:[],links:[]};}
const letter={id:'fixture-private-reply',sender:B,from_name:'Fixture Member',to_name:'Fixture Listener',day:'2026-12-25',pos:1,episode:'fixture-episode',source:'fixture-drop',station:'fixture-station'};
const uiAudio=readFileSync('samples/mum.mp3');

test('real SDK private channel, coalesced REST, reconnect, reply removal and background cleanup',async({browser})=>{
  test.setTimeout(45000);
  const errors:string[]=[];
  async function listener(id:string){
    const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'UTC'}),p=await context.newPage();
    const auth=session(id),key='sb-'+new URL(origin).hostname.split('.')[0]+'-auth-token';
    const snapshot={...person(id),stations:[station()],replies:[] as typeof letter[]};
    let reads=0,joins=0,leaves=0,connection:WebSocketRoute|undefined,joinRef:string|null=null;
    const wanted='realtime:freq:user:'+id;
    const hint=(payload:unknown={type:'refresh'})=>{if(!connection)throw new Error('No synthetic connection');connection.send(JSON.stringify([joinRef,null,wanted,'broadcast',{type:'broadcast',event:'refresh',payload}]));};
    p.on('pageerror',e=>errors.push(e.message));
    await p.addInitScript(({key,auth})=>localStorage.setItem(key,JSON.stringify(auth)),{key,auth});
    await p.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();
      if(url.pathname==='/config')return route.fulfill({json:{mode:'hosted',url:origin,key:'sb_publishable_fixture',ai_configured:false,realtime_configured:true}});
      if(url.pathname==='/state'){
        expect(req.headers()['authorization']).toBe('Bearer '+auth.access_token);reads++;return route.fulfill({json:snapshot});
      }
      if(url.pathname==='/auth/v1/user')return route.fulfill({json:auth.user});
      if(url.pathname==='/auth/v1/token')return route.fulfill({json:auth});
      if(url.pathname==='/audio/'+letter.id){expect(id).toBe(A);expect(snapshot.replies.length).toBe(1);return route.fulfill({contentType:'audio/mpeg',body:uiAudio});}
      if(url.pathname==='/'){
        const actual=await route.fetch();return route.fulfill({response:actual,headers:{...actual.headers(),'content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self' blob:; connect-src 'self' "+origin.replace('http:','ws:')}});
      }
      return route.continue();
    });
    await p.routeWebSocket(/\/realtime\/v1\/websocket/,ws=>{
      connection=ws;
      ws.onMessage(raw=>{
        const message=JSON.parse(raw.toString());
        // The pinned Supabase implementation uses Phoenix protocol v2.
        expect(Array.isArray(message)).toBe(true);
        const [j,ref,topic,event,payload]=message;
        if(event==='phx_join'){
          joins++;joinRef=j;expect(topic).toBe(wanted);expect(payload.config.private).toBe(true);expect(payload.config.postgres_changes).toEqual([]);
          expect(payload.access_token).toBe(auth.access_token);
        }else if(event==='phx_leave')leaves++;
        else expect(['heartbeat','access_token']).toContain(event);
        if(ref)ws.send(JSON.stringify([j,ref,topic,'phx_reply',{status:'ok',response:{postgres_changes:[]}}]));
      });
    });
    await p.goto(origin);await expect(ui(p,'root')).toHaveAttribute('data-session','ready');
    await expect(ui(p,'root')).toHaveAttribute('data-realtime','live',{timeout:15000});
    await expect.poll(()=>reads).toBeGreaterThanOrEqual(2);
    return {context,p,snapshot,hint,reads:()=>reads,joins:()=>joins,leaves:()=>leaves,disconnect:()=>connection?.close({code:1012,reason:'Fixture reconnect'})};
  }
  const first=await listener(A),second=await listener(B);
  try{
    await first.p.bringToFront();await expect(ui(first.p,'lcd-station')).toHaveText('Fixture Family');
    await first.p.waitForTimeout(1000);
    const before=first.reads(),other=second.reads();
    const stableMember=first.p.getByRole('button',{name:'Open Fixture Member contributions',exact:true});
    await stableMember.focus();await expect(stableMember).toBeFocused();
    await stableMember.evaluate(e=>e.setAttribute('data-qa-node','stable'));
    first.snapshot.stations=[station('Updated family')];
    first.hint({type:'refresh',extra:'malformed fixture only'});await first.p.waitForTimeout(400);expect(first.reads()).toBe(before);
    for(let i=0;i<15;i++)first.hint();
    await expect(ui(first.p,'lcd-station')).toHaveText('Updated family',{timeout:3000});
    await expect(stableMember).toBeFocused();await expect(stableMember).toHaveAttribute('data-qa-node','stable');
    await first.p.waitForTimeout(900);expect(first.reads()-before).toBeLessThanOrEqual(2);expect(second.reads()).toBe(other);
    first.snapshot.stations=[{...station('Renamed member update'),members:[person(A),{id:B,name:'Renamed Fixture Member'}]}];first.hint();
    const renamed=first.p.getByRole('button',{name:'Open Renamed Fixture Member contributions',exact:true});
    await expect(renamed).toBeVisible();await expect(renamed).toBeFocused();
    await ui(first.p,'inbox').click();await expect(first.p.getByText('No private replies yet.')).toBeVisible();
    first.snapshot.replies=[letter];first.hint();
    const card=first.p.locator('.reply-card');await expect(card).toContainText('From Fixture Member');
    const player=card.locator('audio');await expect(player).toHaveAttribute('src',/^blob:/);
    const url=await player.getAttribute('src');first.snapshot.stations=[station('Another update')];first.hint();
    await expect(ui(first.p,'lcd-station')).toHaveText('Another update');await expect(player).toHaveAttribute('src',url!);
    first.snapshot.replies=[];first.hint();await expect(card).toHaveCount(0);await expect(first.p.getByText('No private replies yet.')).toBeVisible();
    await first.p.getByRole('button',{name:'Close',exact:true}).click();
    const joined=first.joins();first.disconnect();
    await expect(ui(first.p,'root')).toHaveAttribute('data-realtime','polling');
    first.snapshot.stations=[station('After reconnect')];
    await expect.poll(first.joins,{timeout:15000}).toBeGreaterThan(joined);
    await expect(ui(first.p,'root')).toHaveAttribute('data-realtime','live');await expect(ui(first.p,'lcd-station')).toHaveText('After reconnect');
    await first.p.evaluate(()=>window.dispatchEvent(new Event('freq-host-background')));
    await expect(ui(first.p,'root')).toHaveAttribute('data-realtime','paused');
    const pausedReads=first.reads(),pausedJoins=first.joins();await first.p.waitForTimeout(900);expect(first.reads()).toBe(pausedReads);
    first.snapshot.stations=[];
    await first.p.evaluate(()=>window.dispatchEvent(new Event('freq-host-active')));
    await expect.poll(first.joins,{timeout:10000}).toBeGreaterThan(pausedJoins);
    await expect(ui(first.p,'lcd-station')).toHaveText('Choose a station');
    await expect(ui(first.p,'schedule-members').locator('.member-face')).toHaveCount(0);
    expect(await first.p.locator('audio').evaluateAll(nodes=>nodes.every(n=>(n as HTMLAudioElement).paused))).toBe(true);
    await expect(ui(second.p,'lcd-station')).toHaveText('Fixture Family');
    expect(errors).toEqual([]);
  }finally{await first.context.close();await second.context.close();}
});

import {test,expect,type Page} from '@playwright/test';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true});
async function capture(page:Page,name:string){
  if(!process.env.FREQ_UX_PROOF_DIR)return;
  await page.waitForTimeout(460);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
  await page.screenshot({path:process.env.FREQ_UX_PROOF_DIR+'/'+name+'.png',animations:'disabled'});
}
async function captureSizes(page:Page,stem:string){
  if(!process.env.FREQ_UX_PROOF_DIR)return;
  const original=page.viewportSize();
  if(!original)return;
  for(const size of [{width:320,height:720},{width:1440,height:900}]){
    if(original.width===size.width)continue;
    await page.setViewportSize(size);await capture(page,stem+"-"+size.width);
  }
  await page.setViewportSize(original);
}
const mockUUID='a3409651-17b3-4578-8f71-394e5c4f7b30';
const newSession=()=>{
  const epoch=Math.floor(Date.now()/1000),user={id:mockUUID,aud:'authenticated',role:'authenticated',email:'listener@example.invalid',created_at:'2026-12-25T00:00:00Z',app_metadata:{},user_metadata:{},identities:[]};
  const b=(o:object)=>Buffer.from(JSON.stringify(o)).toString('base64url');
  return {access_token:b({alg:'HS256',typ:'JWT'})+'.'+b({sub:mockUUID,aud:'authenticated',exp:epoch+3600,iat:epoch})+'.fixture',token_type:'bearer',expires_in:3600,expires_at:epoch+3600,refresh_token:'fixture-refresh',user};
};
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']}});
test('first paint does not reveal disconnected/private radio; ready demo restores actual app',async({page})=>{
  test.setTimeout(45000);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  await page.route('**/assets/radio.*.js',async route=>{await gate;await route.continue();});
  try{
    await page.goto(origin,{waitUntil:'commit'});
    await expect(ui(page,'session-shell')).toBeVisible({timeout:10000});
    await expect(ui(page,'header')).toBeHidden();
    await expect(ui(page,'main')).toBeHidden();
    await expect(ui(page,'boot-wordmark')).toHaveCSS('animation-name','freq-logo-tune');
    await expect(ui(page,'boot-wordmark')).toHaveCSS('animation-duration','0.365s');
    const animation=await ui(page,'boot-wordmark').evaluate(node=>node.getAnimations().map(anim=>({duration:anim.effect?.getTiming().duration,frames:(anim.effect as KeyframeEffect)?.getKeyframes().length})));
    expect(animation.some(a=>a.duration===365&&a.frames===3)).toBeTruthy();
    await capture(page,'01-first-paint-390');
    expect(await ui(page,'root').getAttribute('data-session')).toBe('boot');
  }finally{release();}
  await expect(ui(page,'speaker')).toHaveText('Mum',{timeout:25000});
  await expect(ui(page,'root')).toHaveAttribute('data-session','ready');
  await expect(ui(page,'session-shell')).toBeHidden();
  await capture(page,'02-home-390');
  await captureSizes(page,'02-home');
  await page.setViewportSize({width:1440,height:900});await capture(page,'03-home-1440');
});

test('hosted welcome, OTP transport error/retry, station creation, guide, resume and real local signout presentation',async({page})=>{
  test.setTimeout(60000);
  let name='Listener',otpCalls=0,verifyCalls=0,logoutCalls=0,profileCalls=0,stationCalls=0;
  const auth=newSession();
  let stations:any[]=[];
  // Reproduce a CRA/mobile-emulation-style unsupported device zone without
  // reading the owner's actual location. Date formatting itself is intact.
  await page.addInitScript(()=>{
    const original=Intl.DateTimeFormat.prototype.resolvedOptions;
    Intl.DateTimeFormat.prototype.resolvedOptions=function(){return {...original.call(this),timeZone:'Etc/Unknown'};};
    // Isolated clipboard stub: never inspect or alter the owner's OS clipboard.
    let tries=0;
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:async()=>{
      const attempt=++tries;
      if(attempt===1)throw new DOMException('Fixture denied','NotAllowedError');
      return attempt===2?'not a code':'123456';
    }}});
  });
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    // Only local fixture API and mocked auth transport. No actual OTP/email or
    // external account, no real credentials or model requests.
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/config')return route.fulfill({json:{mode:'hosted',url:origin,key:'sb_publishable_fixture',ai_configured:false}});
    if(url.pathname==='/auth/v1/otp'){
      otpCalls++;
      return otpCalls===1?route.fulfill({status:429,json:{code:'over_email_send_rate_limit',msg:'Fixture rate limit'}}):route.fulfill({status:200,json:{}});
    }
    if(url.pathname==='/auth/v1/verify'){
      verifyCalls++;
      expect(request.postDataJSON()).toMatchObject({email:'listener@example.invalid',token:'123456',type:'email'});
      return route.fulfill({status:200,json:auth});
    }
    if(url.pathname==='/auth/v1/logout'){logoutCalls++;return route.fulfill({status:204,body:''});}
    if(url.pathname==='/auth/v1/token')return route.fulfill({status:200,json:auth});
    if(url.pathname==='/state'){
      if(request.headers()['authorization']!=='Bearer '+auth.access_token)return route.fulfill({status:401,json:{detail:'Sign in to continue'}});
      return route.fulfill({json:{id:mockUUID,name,stations,replies:[]}});
    }
    if(url.pathname==='/profile'){
      profileCalls++;name='Fixture Listener';return route.fulfill({json:null});
    }
    if(url.pathname==='/stations'&&request.method()==='POST'){
      stationCalls++;const p=request.postDataJSON();
      expect(p.zone).toBe('Asia/Kolkata');
      stations=[{id:'fixture-station',owner:mockUUID,name:p.name,freq:Number(p.freq).toFixed(1),zone:p.zone,alarm:p.alarm,lang:p.lang,members:[{id:mockUUID,name}],episodes:[],pending:0,drops:[],links:[]}];
      return route.fulfill({json:'fixture-station'});
    }
    return route.continue();
  });
  await page.goto(origin);
  await expect(page.getByRole('heading',{name:'The little things.',exact:true})).toBeVisible({timeout:20000});
  await expect(ui(page,'main')).toBeHidden();
  expect(otpCalls).toBe(0);
  await capture(page,'A01-intro-voice-390');
  await page.setViewportSize({width:320,height:720});await capture(page,'A02-intro-voice-320');
  await page.setViewportSize({width:1440,height:900});await capture(page,'A03-intro-voice-1440');
  await page.setViewportSize({width:390,height:844});
  // Horizontal gesture follows the actual editorial illustration, with the
  // equally accessible Next/Previous/pager alternatives.
  const art=page.locator('.story-art');const rect=(await art.boundingBox())!;
  await page.mouse.move(rect.x+rect.width*.72,rect.y+rect.height*.5);await page.mouse.down();
  await page.mouse.move(rect.x+rect.width*.36,rect.y+rect.height*.5,{steps:7});await page.mouse.up();
  await expect(page.getByRole('heading',{name:'One family. One frequency.',exact:true})).toBeVisible();
  await capture(page,'A04-intro-radio-390');await captureSizes(page,'B01-intro-radio');
  await btn(page,'Previous step').click();await expect(page.getByRole('heading',{name:'The little things.',exact:true})).toBeVisible();
  await btn(page,'Next').click();await btn(page,'Next').click();
  await expect(page.getByRole('heading',{name:'Keep it close.',exact:true})).toBeVisible();
  await capture(page,'A05-intro-private-390');await captureSizes(page,'B02-intro-private');
  expect(otpCalls).toBe(0);
  await btn(page,'Get started').click();
  expect(await page.evaluate(()=>localStorage.getItem('freqIntroSeen'))).toBe('1');
  await expect(page.getByRole('heading',{name:'On the same frequency.'})).toBeVisible({timeout:20000});
  await capture(page,'04-welcome-390');
  await page.setViewportSize({width:320,height:720});await capture(page,'05-welcome-320');
  await page.setViewportSize({width:1440,height:900});await capture(page,'A06-welcome-1440');
  await page.setViewportSize({width:390,height:844});
  await expect(ui(page,'main')).toBeHidden();
  await page.getByLabel('Email address').fill('listener@example.invalid');
  await btn(page,'Send sign-in code').click();
  await expect(page.getByRole('alert')).toContainText('Too many attempts');
  await btn(page,'Send sign-in code').click();
  await expect(page.getByRole('heading',{name:'Check your inbox.'})).toBeVisible();
  await capture(page,'06-email-sent-390');await captureSizes(page,'B03-email-sent');
  await expect(page.getByRole('button',{name:/Resend in/})).toBeDisabled();
  await expect(page.getByText('Sign-in code sent',{exact:true})).toBeVisible();
  const otpField=page.getByLabel('Verification code');
  await expect(otpField).toHaveAttribute('autocomplete','one-time-code');
  await expect(otpField).toHaveAttribute('inputmode','numeric');
  await btn(page,'Paste code').click();
  await expect(page.getByRole('alert')).toContainText('Paste is unavailable');
  await expect(otpField).toHaveValue('');
  await btn(page,'Paste code').click();
  await expect(page.getByRole('alert')).toContainText('Copy just the verification code');
  await expect(otpField).toHaveValue('');
  await btn(page,'Paste code').click();
  await expect(otpField).toHaveValue('123456');
  expect(verifyCalls).toBe(0);expect(otpCalls).toBe(2);
  await btn(page,'Verify code').click();
  await expect(page.getByRole('heading',{name:'Make it your family’s.'})).toBeVisible({timeout:15000});
  await capture(page,'07-first-station-390');await captureSizes(page,'B04-first-station');
  await btn(page,'Create a station').click();
  await expect(page.getByLabel('Time zone',{exact:true})).toHaveValue('UTC');
  await expect(page.getByText('Device time zone unavailable. UTC is selected; you can change it.')).toBeVisible();
  await capture(page,'08-create-390');
  await page.setViewportSize({width:320,height:720});await capture(page,'A07-create-320');
  await page.setViewportSize({width:1440,height:900});await capture(page,'A08-create-1440');
  await page.setViewportSize({width:390,height:844});
  await page.getByLabel('Your display name').fill('Fixture Listener');
  await page.getByLabel('Station name').fill('Fixture Radio');
  await page.getByLabel('Broadcast language').selectOption('kn-IN');
  await page.getByLabel('Time zone',{exact:true}).selectOption('Asia/Kolkata');
  await btn(page,'Create station').click();
  await expect(page.locator('dialog.freq-guide-layer[open]')).toBeVisible({timeout:15000});
  await expect(page.getByRole('heading',{name:'Make a voice drop',exact:true})).toBeVisible();
  await expect(ui(page,'main')).toBeVisible();
  await capture(page,'09-guide-390');await captureSizes(page,'B05-guide');
  await btn(page,'Skip guide').click();await expect(page.locator('dialog.freq-guide-layer[open]')).toHaveCount(0);
  await expect(ui(page,'lcd-station')).toHaveText('Fixture Radio',{timeout:10000});
  expect(stationCalls).toBe(1);expect(profileCalls).toBe(1);expect(otpCalls).toBe(2);expect(verifyCalls).toBe(1);
  await page.reload();
  await expect(ui(page,'lcd-station')).toHaveText('Fixture Radio',{timeout:15000});
  await expect(ui(page,'root')).toHaveAttribute('data-session','ready');
  await expect(ui(page,'play')).not.toHaveAttribute('aria-pressed','true');
  await expect(ui(page,'cassette-date')).toHaveText('No cassette loaded');
  await expect(ui(page,'cassette-length')).toHaveText('—');
  await expect(ui(page,'speaker')).toHaveText('Ready to record');
  await ui(page,'archive-link').click();
  await expect(page.getByText('Your first broadcast will appear here.')).toBeVisible();
  await expect(page.locator('.archive-tile')).toHaveCount(0);
  await btn(page,'Close').click();
  await ui(page,'members').click();await page.locator('dialog').getByRole('button',{name:'My profile',exact:true}).click();
  await btn(page,'Sign out').click();
  await expect(page.getByRole('heading',{name:'Sign out',exact:true})).toBeVisible();
  await capture(page,'10-sign-out-390');
  await btn(page,'Cancel').click();
  await expect(page.getByRole('heading',{name:'Profile'})).toBeVisible();
  await btn(page,'Sign out').click();await btn(page,'Sign out').click();
  await expect(page.getByRole('heading',{name:'On the same frequency.'})).toBeVisible({timeout:15000});
  await expect(ui(page,'main')).toBeHidden();
  await expect(ui(page,'lcd-station')).not.toHaveText('Fixture Radio');
  expect(logoutCalls).toBe(1);
  expect(await page.evaluate(()=>localStorage.getItem('freqResume'))).toBeNull();
  expect(errors).toEqual([]);
});
test('actual local station invitation, modal drag, back and reduced motion',async({browser,page})=>{
  test.setTimeout(60000);
  await page.goto(origin);await expect(ui(page,'speaker')).toHaveText('Mum',{timeout:25000});
  await ui(page,'members').click();await page.locator('dialog').getByRole('button',{name:'Invite family',exact:true}).click();await capture(page,'A09-invite-390');await captureSizes(page,'B06-invite');await btn(page,'Create invite link').click();
  const invite=await page.getByLabel('Private invite link').inputValue();
  await btn(page,'Close').click();await expect(page.locator('dialog[open]')).toBeHidden();
  const friend=await browser.newPage({viewport:{width:320,height:720},timezoneId:"UTC"});
  try{
    await friend.goto(origin);await expect(ui(friend,'speaker')).toHaveText('Mum',{timeout:25000});
    await ui(friend,'station').click();await btn(friend,'Join a station').click();
    await capture(friend,'11-join-320');
    await friend.getByLabel('Invitation',{exact:true}).fill(invite);await btn(friend,'Join station').click();
    await expect(ui(friend,'members')).toHaveAttribute('aria-label','4 station members',{timeout:15000});
    expect(await friend.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
    await friend.emulateMedia({reducedMotion:'reduce'});
    await ui(friend,'station').click();await btn(friend,'Join a station').click();
    await btn(friend,'Back').click();await expect(friend.getByRole('heading',{name:'Stations',exact:true})).toBeVisible();
    await friend.keyboard.press('Escape');await expect(friend.locator('dialog[open]')).toBeHidden();
  }finally{await friend.close();}
  await ui(page,'settings').click();await capture(page,'12-settings-390');
  await page.setViewportSize({width:320,height:720});await capture(page,'A10-settings-320');
  await page.setViewportSize({width:1440,height:900});await capture(page,'A11-settings-1440');
  await page.setViewportSize({width:390,height:844});
  await btn(page,'Close').click();await expect(page.locator('dialog[open]')).toBeHidden();
  await ui(page,'record').click();await expect(btn(page,'Start recording')).toBeVisible();
  await capture(page,'13-record-390');
  const grip=page.locator('.sheet-grip');await expect(grip).toBeVisible();
  await page.waitForTimeout(320);
  const box=(await grip.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2+155,{steps:9});await page.mouse.up();
  await expect(page.locator('dialog[open]')).toBeHidden({timeout:5000});
  await ui(page,'members').click();await page.locator('dialog').getByRole('button',{name:'My profile',exact:true}).click();await capture(page,'14-profile-390');await captureSizes(page,'B07-profile');
  await btn(page,'Quick guide').click();
  await expect(page.getByRole('heading',{name:'Make a voice drop',exact:true})).toBeVisible();
  await expect(ui(page,'main')).toBeVisible();
  await btn(page,'Skip guide').click();
  await expect(ui(page,'speaker')).toHaveText('Mum',{timeout:10000});
  await expect(ui(page,'root')).toHaveAttribute('data-session','ready');
  await ui(page,'members').click();await page.locator('dialog').getByRole('button',{name:'My profile',exact:true}).click();await btn(page,'Sign out').click();await btn(page,'Sign out').click();
  await expect(page.getByRole('heading',{name:'Tune into something closer.'})).toBeVisible();
  await expect(ui(page,'main')).toBeHidden();
  await btn(page,'Start demo').click();await expect(ui(page,'speaker')).toHaveText('Mum',{timeout:25000});
});

test('offline boot retry and local authorized playback position restore',async({page})=>{
  test.setTimeout(55000);
  let configCalls=0;
  await page.route('**/config',async route=>{
    if(++configCalls===1)return route.fulfill({status:503,json:{detail:'Fixture offline'}});
    return route.continue();
  });
  await page.goto(origin);
  await expect(page.getByRole('heading',{name:'You’re off the air.'})).toBeVisible({timeout:15000});
  await expect(ui(page,'main')).toBeHidden();
  await capture(page,'15-offline-retry-390');
  await btn(page,'Try again').click();
  await expect(ui(page,'speaker')).toHaveText('Mum',{timeout:25000});
  await ui(page,'play').click();await expect(ui(page,'elapsed')).not.toHaveText('0:00',{timeout:8000});
  await ui(page,'play').click();
  const before=await ui(page,'elapsed').textContent();
  await page.reload();await expect(ui(page,'speaker')).toHaveText('Mum',{timeout:25000});
  await expect(ui(page,'elapsed')).toHaveText(before!,{timeout:10000});
  await expect(ui(page,'play')).not.toHaveAttribute('aria-pressed','true');
});

test('new hosted invitation remains prefilled and only redeems after listener approves join',async({page})=>{
  test.setTimeout(40000);
  const auth=newSession(),code='FixtureInvitationCode_123456';
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined}));
  let name='Listener',redeemed=0;
  let stations:unknown[]=[];
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin!==origin)return route.abort();
    if(u.pathname==='/config')return route.fulfill({json:{mode:'hosted',url:origin,key:'sb_publishable_fixture',ai_configured:false}});
    if(u.pathname==='/auth/v1/otp')return route.fulfill({json:{}});
    if(u.pathname==='/auth/v1/verify')return route.fulfill({json:auth});
    if(u.pathname==='/state'){
      if(req.headers()['authorization']!=='Bearer '+auth.access_token)return route.fulfill({status:401,json:{detail:'Sign in to continue'}});
      return route.fulfill({json:{id:mockUUID,name,stations,replies:[]}});
    }
    if(u.pathname==='/profile'){name='Synthetic Friend';return route.fulfill({json:null});}
    if(u.pathname==='/invites/redeem'){
      expect(req.postData()).toContain(code);redeemed++;
      stations=[{id:'invited-station',owner:'fixture-host',name:'Fixture Family FM',freq:'96.2',zone:'UTC',alarm:'20:00',lang:'hi-IN',members:[{id:mockUUID,name}],episodes:[],pending:0,drops:[],links:[]}];
      return route.fulfill({json:'invited-station'});
    }
    return route.continue();
  });
  await page.goto(origin+'/#invite='+code);
  await expect(page.getByRole('heading',{name:'Your family is waiting.'})).toBeVisible({timeout:15000});
  await page.getByLabel('Email address').fill('listener@example.invalid');
  await btn(page,'Send sign-in code').click();
  await expect(btn(page,'Paste code')).toHaveCount(0);
  await page.getByLabel('Verification code').fill('123456');
  await btn(page,'Verify code').click();
  await expect(page.getByRole('heading',{name:'Join the family.'})).toBeVisible({timeout:10000});
  await expect(page.getByLabel('Invitation',{exact:true})).toHaveValue(code);
  expect(redeemed).toBe(0);await capture(page,'16-invited-join-390');
  await page.getByLabel('Your display name').fill('Synthetic Friend');
  await btn(page,'Join station').click();await expect(page.getByRole('heading',{name:'Make a voice drop',exact:true})).toBeVisible();
  await btn(page,'Skip guide').click();await expect(ui(page,'lcd-station')).toHaveText('Fixture Family FM');
  expect(redeemed).toBe(1);
  // A returning hosted account opens the invitation as a fresh document,
  // retaining the existing browser session (as with an external link).
  await page.goto("about:blank");
  await page.goto(origin+'/#invite='+code);
  await expect(page.getByRole('heading',{name:'Join the family.'})).toBeVisible({timeout:15000});
  expect(redeemed).toBe(1);
  await btn(page,'Back').click();
  await expect(ui(page,'lcd-station')).toHaveText('Fixture Family FM');
  expect(redeemed).toBe(1);
  expect(await page.evaluate(()=>localStorage.getItem('invite'))).toBeNull();
});

test('intro skip persists and reduced-motion mode does not animate logo or story cards',async({page})=>{
  test.setTimeout(30000);
  await page.emulateMedia({reducedMotion:'reduce'});
  let otp=0;
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    if(u.pathname==='/config')return route.fulfill({json:{mode:'hosted',url:origin,key:'sb_publishable_fixture',ai_configured:false}});
    if(u.pathname==='/auth/v1/otp'){otp++;return route.fulfill({json:{}});}
    return route.continue();
  });
  await page.goto(origin);
  await expect(page.getByRole('heading',{name:'The little things.',exact:true})).toBeVisible({timeout:15000});
  await expect(page.locator('.story-note').first()).toHaveCSS('animation-name','none');
  await btn(page,'Skip').click();
  await expect(page.getByRole('heading',{name:'On the same frequency.'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'On the same frequency.'})).toBeVisible({timeout:15000});
  expect(otp).toBe(0);
});


test('approved black radio layout has full physical cassette, separate transport, floating navigation and real archive',async({page})=>{
  test.setTimeout(50000);
  await page.goto(origin);
  await expect(ui(page,'speaker')).toHaveText('Mum',{timeout:25000});
  await expect(ui(page,'lcd-station')).toHaveText('Family Chaos FM');
  await expect(ui(page,'station')).toHaveText('PRIVATE STATION');
  await expect(ui(page,'profile')).toHaveAccessibleName('Profile');
  const door=ui(page,'door'),deck=ui(page,'player');
  await expect(ui(page,'cassette-card').locator('[data-ui=door]')).toBeVisible();
  await expect(deck).toBeVisible();await expect(deck.locator('[data-ui=door]')).toHaveCount(0);
  await expect(ui(page,'station-hero')).toHaveCount(0);
  await expect(ui(page,'recent-list')).toHaveCount(0);
  await expect(ui(page,'deck-play')).toHaveCount(0);
  await expect(door).toHaveAttribute('data-hardware-renderer','webgl');
  const cassette=(await door.boundingBox())!;
  expect(cassette.width).toBeGreaterThan(280);expect(cassette.width/cassette.height).toBeCloseTo(411/112,1);
  const stats=await door.locator('canvas').evaluate(c=>({triangles:Number(c.dataset.triangles),draws:Number(c.dataset.drawCalls)}));
  expect(stats.triangles).toBeGreaterThan(1000);expect(stats.triangles).toBeLessThan(100000);expect(stats.draws).toBeLessThan(150);
  console.log('Approved full-width cassette mesh budget',stats);
  await expect(ui(page,'cassette-length')).toContainText('2 segments');
  await ui(page,'play').click();await expect(ui(page,'play')).toHaveAttribute('aria-pressed','true');
  await expect(ui(page,'elapsed')).not.toHaveText('0:00');
  await expect.poll(async()=>Number(await door.locator('canvas').getAttribute('data-reel'))).toBeGreaterThan(.15);
  await ui(page,'play').click();await expect(ui(page,'play')).toHaveAttribute('aria-pressed','false');
  await ui(page,'next').click();await expect(ui(page,'speaker')).toHaveText('Dad');
  await ui(page,'previous').click();await expect(ui(page,'speaker')).toHaveText('Mum');
  await ui(page,'level').fill('40');await expect(ui(page,'level')).toHaveValue('40');
  await ui(page,'mute').click();await expect(ui(page,'level')).toHaveValue('0');
  // Unmuting now restores the listener's last nonzero volume.
  await ui(page,'mute').click();await expect(ui(page,'level')).toHaveValue('40');
  await capture(page,'C01-approved-radio-390');
  await page.setViewportSize({width:320,height:720});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
  const layout=await page.evaluate(()=>{
    const ids=['previous','next','eject','volume'];
    return ids.map(id=>{const rect=document.querySelector('[data-ui='+id+']')!.getBoundingClientRect();return [rect.left,rect.right,rect.width];});
  });
  for(let i=0;i<layout.length-1;i++)expect(layout[i][1]).toBeLessThanOrEqual(layout[i+1][0]+0.5);
  await expect(ui(page,'level')).toBeVisible();
  await capture(page,'C02-approved-radio-320');
  await expect(ui(page,'nav').locator('svg')).toHaveCount(4);
  await expect(ui(page,'nav').getByRole('button',{name:'Profile',exact:true})).toBeVisible();
  await expect(ui(page,'nav')).not.toHaveCSS('backdrop-filter','none');
  await expect(ui(page,'nav')).toHaveCSS('border-radius','999px');
  await expect(ui(page,'quick-record')).toBeVisible();
  await ui(page,'archive-link').click();
  await expect(page.getByRole('heading',{name:'Cassette archive'})).toBeVisible();
  await expect(ui(page,'archive')).toHaveAttribute('aria-current','page');
  const full=page.locator('.archive-tile').first();await expect(full).toHaveAttribute('data-hardware-renderer','webgl');
  const bounds=(await full.boundingBox())!;expect(bounds.width/bounds.height).toBeCloseTo(411/112,1);
  // The approved archive retains the upper radio, not the Home cassette
  // and transport underneath it.
  await expect(ui(page,'case')).toBeVisible();
  await expect(deck).toBeHidden();
  await expect(ui(page,'cassette-card')).toBeHidden();
  await capture(page,'C03-archive-tab-320');
  await ui(page,'inbox').click();await expect(ui(page,'inbox')).toHaveAttribute('aria-current','page');
  await capture(page,'C04-replies-tab-320');
  await ui(page,'radio').click();await expect(ui(page,'radio')).toHaveAttribute('aria-current','page');
  await expect(deck).toBeVisible();
  await ui(page,'profile').click();await expect(page.getByRole('heading',{name:'Profile'})).toBeVisible();await page.keyboard.press('Escape');
  await ui(page,'members').click();
  await expect(page.locator('dialog').getByRole('button',{name:'Invite family',exact:true})).toBeVisible();await expect(page.locator('dialog').getByRole('button',{name:'My profile',exact:true})).toBeVisible();await page.keyboard.press('Escape');
});

test('incomplete hosted configuration never downgrades to seeded demo',async({page})=>{
  let accounts=0;
  await page.route('**/config',r=>r.fulfill({json:{mode:'hosted',url:'',key:'',ai_configured:false}}));
  await page.route('**/state',r=>{accounts++;return r.abort();});
  await page.goto(origin);
  await expect(page.getByRole('heading',{name:'You’re off the air.'})).toBeVisible({timeout:15000});
  await expect(ui(page,'main')).toBeHidden();
  expect(accounts).toBe(0);
  expect(await page.evaluate(()=>localStorage.getItem('freqToken'))).toBeNull();
});

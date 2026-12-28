import {test,expect,type Page} from '@playwright/test';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:'UTC',launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
async function createRecording(page:Page){
  await page.goto(origin);await expect(ui(page,'speaker')).toHaveText('Mum');
  await ui(page,'record').click();await btn(page,'Start recording').click();await expect(btn(page,'Stop')).toBeVisible();
  await expect.poll(async()=>{const t=await page.locator('dialog .record-clock').textContent();return !!t&&/^0:[0-5][0-9]$/.test(t)&&t!=='0:00';},{timeout:10000}).toBe(true);
  await btn(page,'Stop').click();await expect(page.locator('dialog .recording-preview-player')).toBeVisible();
  await expect(page.getByRole('checkbox',{name:/Allow Sarvam to process/})).not.toBeChecked();
  await btn(page,'Share with station').click();await expect(page.locator('dialog[open]')).toBeHidden();
}
async function openNote(page:Page){
  await ui(page,'settings').click();await btn(page,'My recordings (1)').click();await btn(page,'Private note').click();
  await expect(page.getByLabel('Your private note',{exact:true})).toBeEnabled();
}
async function noteState(page:Page){return page.evaluate(async()=>{
 const headers={'X-Freq':'1',Authorization:'Bearer '+localStorage.freqToken};const r=await fetch('/state',{headers}),state=await r.json();const drop=state.stations.find((s:{id:string})=>s.id===localStorage.station)?.drops[0]||state.stations.flatMap((s:{drops:unknown[]})=>s.drops)[0];
 const response=await fetch('/drops/'+drop.id+'/private-note',{headers});return {note:await response.json(),state:JSON.stringify(state)};
});}

test('author-only private note manual fallback works without provider and survives reload',async({page})=>{
 test.skip(process.env.FREQ_MOCK_DICTATE==='1','Ordinary offline fallback fixture');test.setTimeout(60000);
 await createRecording(page);await openNote(page);
 const draft=page.getByLabel('Your private note',{exact:true});await expect(btn(page,'Draft with Dictate')).toBeDisabled();
 await expect(page.getByRole('status').filter({hasText:'Dictate unavailable here'})).toBeVisible();
 await draft.fill('A manual private family memory.');await btn(page,'Save private note').click();await expect(page.getByRole('status').filter({hasText:'Private note saved. Only you can read it.'})).toBeVisible();
 const saved=await noteState(page);expect(saved.note.text).toBe('A manual private family memory.');expect(saved.state).not.toContain('A manual private family memory.');
 await page.reload();await expect(ui(page,'speaker')).toHaveText('Mum');await openNote(page);await expect(draft).toHaveValue('A manual private family memory.');
 page.once('dialog',d=>void d.accept());await btn(page,'Delete private note').click();await expect(draft).toHaveValue('');await expect(page.getByRole('status').filter({hasText:'Private note deleted.'})).toBeVisible();
 expect((await noteState(page)).note).toEqual({version:null,text:''});
});

test('explicit Dictate clip produces reviewable unsaved note, editable save and revocation',async({page})=>{
 test.skip(process.env.FREQ_MOCK_DICTATE!=='1'||process.env.FREQ_MOCK_MEMORY!=='1','Requires guarded offline Dictate transport');test.setTimeout(65000);
 await createRecording(page);await openNote(page);
 const consent=page.getByRole('checkbox',{name:/Allow Sarvam Dictate/}),draft=page.getByLabel('Your private note',{exact:true});
 await expect(consent).not.toBeChecked();await expect(btn(page,'Draft with Dictate')).toBeDisabled();await consent.check();await expect(btn(page,'Draft with Dictate')).toBeEnabled();
 await btn(page,'Draft with Dictate').click();await expect(draft).toHaveValue('A polished fictional garden note.',{timeout:10000});await expect(consent).not.toBeChecked();
 await expect(page.getByRole('status').filter({hasText:'nothing has been saved yet'})).toBeVisible();
 const before=await noteState(page);expect(before.note.text).toBe('');expect(before.note.version).toBeTruthy();expect(before.state).not.toContain('polished fictional');
 await page.getByText('Review raw transcript',{exact:true}).click();await expect(page.getByText('um, a fictional garden note',{exact:true})).toBeVisible();
 if(process.env.FREQ_DICTATE_PROOF){for(const width of [390,320,1440]){await page.setViewportSize({width,height:width===1440?900:844});await page.waitForTimeout(350);await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:process.env.FREQ_DICTATE_PROOF+'/private-note-'+width+'.png',animations:'disabled'});}await page.setViewportSize({width:390,height:844});}
 await draft.fill('My edited fictional memory.');await btn(page,'Save private note').click();await expect(page.getByRole('status').filter({hasText:'Private note saved. Only you can read it.'})).toBeVisible();
 await page.reload();await expect(ui(page,'speaker')).toHaveText('Mum');await openNote(page);await expect(draft).toHaveValue('My edited fictional memory.');
 page.once('dialog',d=>void d.accept());await btn(page,'Delete private note').click();await expect(draft).toHaveValue('');expect((await noteState(page)).note).toEqual({version:null,text:''});
});

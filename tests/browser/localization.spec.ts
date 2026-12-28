import {test,expect,type Page} from '@playwright/test';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:'UTC',launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
async function createRecording(page:Page){
  await page.goto(origin);await expect(ui(page,'speaker')).toHaveText('Mum');
  await ui(page,'record').click();await btn(page,'Start recording').click();await expect(btn(page,'Stop')).toBeVisible();
  await expect.poll(async()=>{const t=await page.locator('dialog .record-clock').textContent();return !!t&&/^0:[0-5][0-9]$/.test(t)&&t!=='0:00';},{timeout:10000}).toBe(true);
  await page.waitForTimeout(1100);
  await btn(page,'Stop').click();await expect(page.locator('dialog .recording-preview-player')).toBeVisible();
  await expect(page.getByRole('checkbox',{name:/Allow Sarvam to process/})).not.toBeChecked();
  await btn(page,'Share with station').click();await expect(page.locator('dialog[open]')).toBeHidden();
}
async function openLocalization(page:Page){
  await ui(page,'settings').click();await btn(page,'My recordings (1)').click();await btn(page,'Localize recording').click();
}
test('localized recording is clearly unavailable without provider and preserves original',async({page})=>{
  test.skip(process.env.FREQ_MOCK_DUBBING==='1','Ordinary fallback fixture');
  await createRecording(page);await openLocalization(page);
  await expect(page.getByRole('status').filter({hasText:'Content Studio is unavailable'})).toBeVisible();
  await expect(btn(page,'Create localized copy')).toBeDisabled();
  await expect(page.getByRole('checkbox',{name:/This recording contains only my own voice/})).not.toBeChecked();
});
test('Content Studio explicit consent creates one private localized copy for review and sharing',async({page})=>{
  test.skip(process.env.FREQ_MOCK_DUBBING!=='1'||process.env.FREQ_MOCK_MEMORY!=='1','Requires guarded offline Content Studio transport');test.setTimeout(90000);
  await createRecording(page);await openLocalization(page);
  await expect(page.getByRole('status').filter({hasText:'Choose one language'})).toBeVisible();
  await page.getByRole('combobox',{name:'Target language',exact:true}).selectOption('hi-IN');
  const own=page.getByRole('checkbox',{name:/This recording contains only my own voice/});
  const consent=page.getByRole('checkbox',{name:/I permit Sarvam Content Studio/});
  await expect(own).not.toBeChecked();await expect(consent).not.toBeChecked();
  await own.check();await expect(btn(page,'Create localized copy')).toBeDisabled();
  await consent.check();await expect(btn(page,'Create localized copy')).toBeEnabled();
  if(process.env.FREQ_DUBBING_PROOF)await page.screenshot({path:process.env.FREQ_DUBBING_PROOF+'/consent-390.png',animations:'disabled'});
  await btn(page,'Create localized copy').click();
  await expect(page.getByRole('status').filter({hasText:'Translation is being prepared'})).toBeVisible();
  await page.reload();await expect(ui(page,'speaker')).toHaveText('Mum');await openLocalization(page);
  await expect(btn(page,'Load localized audio')).toBeVisible({timeout:35000});
  await expect(btn(page,'Share localized copy')).toBeDisabled();
  await btn(page,'Load localized audio').click();const player=page.locator('dialog audio');
  await expect(player).toBeVisible();
  await expect.poll(()=>player.evaluate((n:HTMLAudioElement)=>n.duration),{timeout:10000}).toBeGreaterThan(1);
  expect(await player.evaluate((n:HTMLAudioElement)=>n.paused)).toBe(true);
  await page.getByText('Review translated captions',{exact:true}).click();await expect(page.getByText('Fictional localized words.',{exact:true})).toBeVisible();
  if(process.env.FREQ_DUBBING_PROOF){for(const width of [320,390,1440]){await page.setViewportSize({width,height:width===1440?900:844});await page.waitForTimeout(350);await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:process.env.FREQ_DUBBING_PROOF+'/review-'+width+'.png',animations:'disabled'});}await page.setViewportSize({width:390,height:844});}
  await page.getByRole('checkbox',{name:/I have listened to and reviewed/}).check();
  page.once('dialog',d=>void d.accept());await btn(page,'Share localized copy').click();await expect(btn(page,'Make private')).toBeVisible();
  page.once('dialog',d=>void d.accept());await btn(page,'Make private').click();await expect(btn(page,'Share localized copy')).toBeVisible();
  page.once('dialog',d=>void d.accept());await btn(page,'Delete localized copy').click();
  await expect(page.getByRole('status').filter({hasText:'Choose one language'})).toBeVisible();
  await page.reload();await expect(ui(page,'speaker')).toHaveText('Mum');await ui(page,'settings').click();await expect(btn(page,'My recordings (1)')).toBeVisible();
});

import {test,expect,type Page} from '@playwright/test';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:'UTC',launchOptions:{args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
async function openLetters(p:Page){
  await ui(p,'archive').click();await btn(p,'Family letters').click();await expect(btn(p,'Write a letter')).toBeVisible();
}
async function ready(p:Page){await p.goto(origin);await expect(ui(p,'speaker')).toHaveText('Mum');}
async function getLetters(p:Page){
  return p.evaluate(async()=>{
    const h={'X-Freq':'1',Authorization:'Bearer '+localStorage.freqToken};
    const state=await (await fetch('/state',{headers:h})).json();
    const active=state.stations.find((s:{id:string})=>s.id===localStorage.station)||state.stations[0];
    return await (await fetch('/stations/'+active.id+'/letters',{headers:h})).json();
  });
}
test('manual family letter stays private, survives reload, shares reviewed text and can be removed',async({page})=>{
  test.skip(process.env.FREQ_MOCK_DOCUMENT==='1','Ordinary offline fixture');
  await ready(page);await openLetters(page);await btn(page,'Write a letter').click();
  await page.getByLabel('Letter title').fill('Fictional recipe');
  await page.getByLabel('Letter text').fill('A fictional, handwritten memory.');
  await btn(page,'Save privately').click();await expect(page.getByRole('status').filter({hasText:'Private draft saved'})).toBeVisible();
  const first=await getLetters(page);expect(first[0].title).toBe('Fictional recipe');expect(first[0].shared).toBe(false);expect(first[0].body).toBeUndefined();
  await page.reload();await expect(ui(page,'speaker')).toHaveText('Mum');await openLetters(page);
  await page.getByRole('button',{name:/Fictional recipe/}).click();
  await expect(page.getByLabel('Letter text')).toHaveValue('A fictional, handwritten memory.');
  page.once('dialog',d=>void d.accept());await btn(page,'Share with family').click();
  await expect(page.getByRole('status').filter({hasText:'Shared text is visible'})).toBeVisible();expect((await getLetters(page))[0].shared).toBe(true);
  page.once('dialog',d=>void d.accept());await btn(page,'Make private').click();await expect(page.getByRole('status').filter({hasText:'Private draft saved'})).toBeVisible();
  page.once('dialog',d=>void d.accept());await btn(page,'Delete letter').click();await expect(page.getByRole('status').filter({hasText:'No letters yet'})).toBeVisible();
});
test('Document AI one-page permission, durable status, editable private result and confirmed sharing',async({page})=>{
  test.skip(process.env.FREQ_MOCK_DOCUMENT!=='1'||process.env.FREQ_MOCK_MEMORY!=='1','Requires guarded offline Document AI transport');test.setTimeout(80000);
  await ready(page);await openLetters(page);await btn(page,'Scan a photo').click();
  const consent=page.getByRole('checkbox',{name:/I have permission/});
  await expect(consent).not.toBeChecked();await expect(btn(page,'Scan privately')).toBeDisabled();
  await expect(page.getByText('8-day retention window',{exact:false})).toBeVisible();
  // Genuine synthetic still image; the fixture response itself is mocked, not live OCR.
  const buffer=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAe0lEQVR4nO3PQQ0AIBDAsPOvEAk8kYAIHg3Jkgno5uz1dcMFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjx2AXyCAoaWwH9qAAAAAElFTkSuQmCC','base64');
  await page.getByLabel('Photo (JPEG or PNG, up to 4 MB)').setInputFiles({name:'fictional-photo.png',mimeType:'image/png',buffer});
  await page.getByLabel('Document language').selectOption('en-IN');await page.getByLabel('Type of writing').selectOption('handwritten');
  await expect(btn(page,'Scan privately')).toBeDisabled();await consent.check();await expect(btn(page,'Scan privately')).toBeEnabled();
  if(process.env.FREQ_DOCUMENT_PROOF)await page.screenshot({path:process.env.FREQ_DOCUMENT_PROOF+'/letter-consent-390.png',animations:'disabled'});
  await btn(page,'Scan privately').click();
  await expect(page.getByRole('status').filter({hasText:/photo is being read|Scan ready/})).toBeVisible({timeout:15000});
  await expect(page.getByLabel('Letter text')).toHaveValue('Fictional family recipe\n\nAdd fresh herbs and stir slowly.',{timeout:30000});
  await expect(page.getByRole('status').filter({hasText:'nothing is shared yet'})).toBeVisible();expect((await getLetters(page))[0].shared).toBe(false);
  if(process.env.FREQ_DOCUMENT_PROOF){for(const width of [390,320,1440]){await page.setViewportSize({width,height:width===1440?900:844});await page.waitForTimeout(350);await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:process.env.FREQ_DOCUMENT_PROOF+'/letter-review-'+width+'.png',animations:'disabled'});}await page.setViewportSize({width:390,height:844});}
  await page.getByLabel('Letter title').fill('Reviewed family recipe');await page.getByLabel('Letter text').fill('Reviewed fictional recipe.');
  await btn(page,'Save privately').click();await expect(page.getByRole('status').filter({hasText:'Private draft saved'})).toBeVisible();
  await page.reload();await expect(ui(page,'speaker')).toHaveText('Mum');await openLetters(page);
  await page.getByRole('button',{name:/Reviewed family recipe/}).click();await expect(page.getByLabel('Letter text')).toHaveValue('Reviewed fictional recipe.');
  page.once('dialog',d=>void d.accept());await btn(page,'Share with family').click();await expect(page.getByRole('status').filter({hasText:'Shared text is visible'})).toBeVisible();
  expect((await getLetters(page))[0].shared).toBe(true);
  page.once('dialog',d=>void d.accept());await btn(page,'Delete letter').click();await expect(page.getByRole('status').filter({hasText:'No letters yet'})).toBeVisible();
});

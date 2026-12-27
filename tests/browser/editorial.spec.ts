import {test,expect,type Page} from '@playwright/test';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true});
test.use({viewport:{width:390,height:844},timezoneId:'UTC',launchOptions:{args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
async function open(page:Page){
  await page.goto(origin);await expect(page.locator('[data-ui=speaker]')).toHaveText('Mum');
  await page.locator('[data-ui=archive]').click();await btn(page,'Editorial review').click();
  await expect(btn(page,'Use fictional example')).toBeEnabled();
}
test('Cowork manual review has separate permission, exact source report and invalidation; no remote request',async({page})=>{
  test.skip(process.env.FREQ_MOCK_COWORK==='1','Ordinary local fixture');
  const external:string[]=[];page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(origin))external.push(r.url())});
  await open(page);
  await expect(page.getByText(/Not configured here/)).toBeVisible();await expect(btn(page,'Run fictional Cowork review')).toBeHidden();
  await btn(page,'Use fictional example').click();await expect(page.getByLabel('Approved source text')).toHaveValue(/three herbs/);
  const first=page.getByRole('checkbox',{name:/Every author/}),second=page.getByRole('checkbox',{name:/I removed/});
  await expect(first).not.toBeChecked();await expect(second).not.toBeChecked();await expect(btn(page,'Prepare review packet')).toBeDisabled();
  await first.check();await second.check();await btn(page,'Prepare review packet').click();
  await expect(page.getByText(/Packet ready/)).toBeVisible();
  const prompt=await page.getByLabel('Review packet',{exact:true}).inputValue();
  expect(prompt).toContain('We sold every plant.');
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:()=>Promise.reject(new Error("Synthetic clipboard unavailable"))}}));
  await btn(page,'Copy review packet').click();
  await expect(page.getByLabel('Review packet',{exact:true})).toBeVisible();
  const selected=await page.getByLabel('Review packet',{exact:true}).evaluate((e:HTMLTextAreaElement)=>e.selectionEnd-e.selectionStart);
  expect(selected).toBe(prompt.length);
  await page.getByText('Inspect review packet',{exact:true}).click();
  const packet=prompt.match(/"packet_id":"([0-9a-f]{64})"/)![1];
  const json={packet_id:packet,summary:'The proposed sale is unsupported.',issues:[{category:'unsupported_claim',severity:'review',evidence:'We sold every plant.',note:'The source does not mention a sale.'}]};
  await page.getByLabel('Cowork JSON report').fill(JSON.stringify({...json,packet_id:'wrong'}));await btn(page,'Validate pasted review').click();
  await expect(page.getByText(/Invalid or mismatched review/)).toBeVisible();
  await page.getByLabel('Cowork JSON report').fill(JSON.stringify(json));await btn(page,'Validate pasted review').click();
  await expect(page.getByText('The proposed sale is unsupported.',{exact:true})).toBeVisible();
  await expect(page.getByText('Nothing was edited, saved or published.',{exact:false})).toBeVisible();
  if(process.env.FREQ_COWORK_PROOF){for(const width of [320,390,1440]){
    await page.setViewportSize({width,height:width===1440?900:844});await page.waitForTimeout(250);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
    await page.getByText('Advisory review',{exact:true}).scrollIntoViewIfNeeded();
    await page.screenshot({path:process.env.FREQ_COWORK_PROOF+'/review-'+width+'.png',animations:'disabled'});
  }}
  await page.getByLabel('Proposed caption').fill('Changed fictional proposal.');
  await expect(first).not.toBeChecked();await expect(second).not.toBeChecked();await expect(page.getByLabel('Review packet',{exact:true})).toBeHidden();
  await expect(page.getByText('The proposed sale is unsupported.',{exact:true})).toHaveCount(0);
  expect(external).toEqual([]);
});
test('Cowork guarded fixture uses immutable text only with separate confirmation',async({page})=>{
  test.skip(process.env.FREQ_MOCK_COWORK!=='1','Guarded synthetic fixture');
  await open(page);await expect(page.getByText('Offline synthetic test fixture only.',{exact:true})).toBeVisible();
  await page.getByLabel('Approved source text').fill('This different, unsent draft must never enter the fixture.');
  const checkbox=page.getByRole('checkbox',{name:/I authorize this separate fictional/});
  await expect(btn(page,'Run fictional Cowork review')).toBeDisabled();await checkbox.check();
  const call=page.waitForRequest(r=>r.url().endsWith('/editorial/fixture')&&r.method()==='POST');
  await btn(page,'Run fictional Cowork review').click();
  const data=(await call).postDataJSON();expect(Object.keys(data).sort()).toEqual(['consent','request_id']);
  await expect(page.getByText(/Offline synthetic Cowork transport fixture: report verified/)).toBeVisible();
  await expect(page.getByText('The proposed sale is unsupported.',{exact:true})).toBeVisible();
  await expect(checkbox).not.toBeChecked();await expect(btn(page,'Run fictional Cowork review')).toBeDisabled();
});

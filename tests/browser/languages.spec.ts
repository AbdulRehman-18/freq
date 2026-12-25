import {test,expect} from '@playwright/test';
import profiles from '../../shared/languages.json';
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4187';
const codes=Object.keys(profiles);
test.use({launchOptions:{args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}});
test('all language choices are real; unavailable captions stay honest and spoken language persists through upload',async({page})=>{
  test.setTimeout(60000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:320,height:720});await page.addInitScript(()=>localStorage.setItem('freqCaptionLanguage','ta-IN'));await page.goto(origin);
  const ui=(id:string)=>page.locator(`[data-ui=${id}]`);await expect(ui('speaker')).toHaveText('Mum');
  await ui('cc').click();const captions=page.getByLabel('Caption language',{exact:true});await expect(captions).toBeVisible();
  expect(await captions.locator('option').evaluateAll(options=>options.map(o=>(o as HTMLOptionElement).value))).toEqual(codes);
  await expect(captions).toHaveValue('ta-IN');await expect(ui('words')).toContainText('Tamil');await expect(ui('words')).toContainText('were not generated');await expect(ui('words')).toContainText('English caption');
  await captions.selectOption('en-IN');await expect(ui('words')).not.toContainText('were not generated');await expect(ui('words')).toContainText('tomatoes');
  await ui('station').click();await page.getByRole('button',{name:'New station',exact:true}).click();
  const target=page.getByRole('combobox',{name:'Broadcast language',exact:true});await expect(target).toBeVisible();
  expect(await target.locator('option').evaluateAll(options=>options.map(o=>(o as HTMLOptionElement).value))).toEqual(codes);
  await page.getByLabel('Station name',{exact:true}).fill('Fictional Odia radio');await target.selectOption('od-IN');await page.getByRole('button',{name:'Create station',exact:true}).click();
  await expect(ui('lcd-station')).toHaveText('Fictional Odia radio');await ui('settings').click();await expect(page.getByRole('combobox',{name:'Broadcast language',exact:true})).toHaveValue('od-IN');
  const qa=process.env.FREQ_LANG_QA;if(qa){await page.setViewportSize({width:390,height:844});await page.screenshot({path:qa+'/language-settings-390.png'});}
  await page.getByRole('button',{name:'Close',exact:true}).click();await ui('record').click();await page.getByRole('button',{name:'Start recording',exact:true}).click();await expect(ui('root')).toHaveAttribute('data-recording','true');await page.waitForTimeout(850);await page.getByRole('button',{name:'Stop',exact:true}).click();
  const spoken=page.getByRole('combobox',{name:'Spoken language',exact:true});await expect(spoken).toHaveValue('od-IN');expect(await spoken.locator('option').evaluateAll(options=>options.map(o=>(o as HTMLOptionElement).value))).toEqual(codes);
  await spoken.selectOption('pa-IN');await expect(page.getByRole('checkbox',{name:/Allow Sarvam/})).not.toBeChecked();if(qa)await page.screenshot({path:qa+'/language-record-390.png'});
  await page.getByRole('button',{name:'Share with station',exact:true}).click();await expect(page.locator('dialog')).not.toBeVisible();await ui('broadcast').click();await expect(ui('speaker')).toHaveText('Alex',{timeout:15000});
  if(await ui('root').getAttribute('data-captions')!=='true')await ui('cc').click();await expect(ui('words')).toContainText('Captions unavailable');
  await page.setViewportSize({width:320,height:720});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);expect(errors).toEqual([]);
});

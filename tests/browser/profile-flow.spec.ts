import {expect,test,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(p:Page,id:string)=>p.locator('[data-ui="'+id+'"]');
const sheet=(p:Page)=>p.locator('dialog[open]');
const button=(p:Page,name:string)=>sheet(p).getByRole("button",{name,exact:true});
async function proof(p:Page,name:string){
  if(process.env.FREQ_FLOW_PROOF)await p.screenshot({path:process.env.FREQ_FLOW_PROOF+"/"+name+".png",animations:"disabled"});
}
test.use({viewport:{width:390,height:844},reducedMotion:"reduce",launchOptions:{args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]}});
test("new reviewer sees four labeled destinations and a real read-only profile, without touching an account",async({page})=>{
  const unexpected:string[]=[];await page.route("**/*",r=>{const q=r.request(),u=new URL(q.url());if(u.origin!==origin||q.method()!=="GET"||!(u.pathname==="/"||u.pathname.startsWith("/assets/")||u.pathname.startsWith("/fonts/"))){unexpected.push(q.method()+" "+u.pathname);return r.abort();}return r.continue();});
  await page.goto(origin+"/?demo=sample");await expect(ui(page,"seek")).toBeEnabled();
  for(const w of [320,390,1440]){
    await page.setViewportSize({width:w,height:w===1440?900:844});
    for(const [id,label] of [["radio","Radio"],["inbox","Replies"],["archive","Archive"],["profile","Profile"]]){
      const b=ui(page,id);await expect(b).toHaveAccessibleName(label);const v=await b.evaluate(e=>{const d=e.querySelector("div")!,r=d.getBoundingClientRect(),b=e.getBoundingClientRect();return {opacity:getComputedStyle(d).opacity,width:r.width,hit:b.width,height:b.height};});expect(v.opacity).toBe("1");expect(v.width).toBeGreaterThan(12);expect(v.hit).toBeGreaterThanOrEqual(44);expect(v.height).toBeGreaterThanOrEqual(44);
    }
    await ui(page,"profile").click();await expect(sheet(page)).toHaveAttribute("data-variant","page");await expect(sheet(page).getByText("Sample listener",{exact:true})).toBeVisible();await expect(sheet(page).getByText("Family Chaos FM · 98.3 FM",{exact:true})).toBeVisible();await expect(button(page,"Edit display name")).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await proof(page,"profile-sample-"+w);
    await button(page,"Station members").click();await expect(button(page,"Back")).toBeVisible();await button(page,"Back").click();await expect(ui(page,"profile")).toHaveAttribute("aria-current","page");
    await ui(page,"archive").click();await ui(page,"inbox").click();await expect(button(page,"Back")).toHaveCount(0);await ui(page,"radio").click();
  }
  expect(unexpected).toEqual([]);
});
test("family member edits their own name, can recover from a failed save and reopen it after reload",async({page})=>{
  await page.goto(origin);await expect(ui(page,"speaker")).toHaveText("Mum");await ui(page,"profile").click();await expect(sheet(page).getByText("Local demo account",{exact:true})).toBeVisible();await proof(page,"profile-local-390");
  await button(page,"Edit display name").click();const name=sheet(page).getByLabel("Display name",{exact:true}),save=button(page,"Save profile");await expect(save).toBeDisabled();
  let posts=0;await page.route("**/profile",r=>{if(r.request().method()==="POST"&&++posts===1)return r.fulfill({status:503,json:{detail:"Offline fixture"}});return r.continue();});
  await name.fill("   ");await save.click();await expect(sheet(page).getByRole("alert")).toHaveText("Enter a display name.");expect(posts).toBe(0);
  await name.fill("Robin");await name.press("Enter");await expect(sheet(page).getByRole("alert")).toContainText("wasn’t saved");await expect(name).toHaveValue("Robin");await save.click();
  await expect(sheet(page).getByText("Robin",{exact:true})).toBeVisible();expect(posts).toBe(2);
  await button(page,"Sign out").click();await button(page,"Cancel").click();await expect(button(page,"Back")).toHaveCount(0);
  await page.reload();await expect(ui(page,"speaker")).toHaveText("Mum");await ui(page,"profile").click();await expect(sheet(page).getByText("Robin",{exact:true})).toBeVisible();await button(page,"My recordings").click();await expect(sheet(page).getByRole("heading",{name:"My recordings",exact:true})).toBeVisible();await button(page,"Back").click();
  await page.keyboard.press("Escape");await expect(sheet(page)).toHaveCount(0);await expect(ui(page,"profile")).toBeFocused();
});

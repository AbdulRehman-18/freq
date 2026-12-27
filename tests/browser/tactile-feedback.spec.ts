import {test,expect,type Page} from "@playwright/test";
const origin=process.env.TEST_ORIGIN||"http://127.0.0.1:4187";
const ui=(page:Page,id:string)=>page.locator('[data-ui="'+id+'"]');
test.use({viewport:{width:390,height:844},timezoneId:"UTC",launchOptions:{args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]}});
test("visible real button press/settle, physical plunger, async status, host disclosure and responsive controls",async({page})=>{
  test.setTimeout(60000);
  await page.goto(origin);
  await expect(ui(page,"speaker")).toHaveText("Mum");
  await expect(page.locator(".host-status")).toHaveText("No host · AI off");
  const record=ui(page,"record"),canvas=ui(page,"case").locator("canvas");
  await expect(ui(page,"case")).toHaveAttribute("data-hardware-renderer","webgl");
  const down=await record.boundingBox();expect(down).toBeTruthy();
  await page.mouse.move(down!.x+down!.width/2,down!.y+down!.height/2);
  await page.mouse.down();
  await expect(record).toHaveAttribute("data-press-feedback","down");
  await expect.poll(()=>canvas.evaluate(c=>Number((c as HTMLElement).dataset.keyDepth))).toBeLessThan(.22);
  const pressed=await record.boundingBox();
  expect(Math.abs(pressed!.width-down!.width)).toBeLessThan(1);
  if(process.env.FREQ_FEEDBACK_PROOF_DIR)await page.screenshot({path:process.env.FREQ_FEEDBACK_PROOF_DIR+"/pressed.png"});
  await page.mouse.up();
  await expect(page.getByRole("button",{name:"Start recording",exact:true})).toBeVisible();
  await expect(record).not.toHaveAttribute("data-press-feedback","down");
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await expect(page.locator("dialog")).not.toBeVisible();
  await expect.poll(()=>canvas.evaluate(c=>Number((c as HTMLElement).dataset.keyDepth))).toBeCloseTo(.28,2);

  // A real delayed request should visibly mark pending and ignore repeated
  // clicks until the result is known. Do not invent success text.
  let requests=0,release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  await page.route("**/stations/*/episodes*",async route=>{
    if(route.request().method()!=="POST")return route.continue();
    requests++;await gate;await route.continue();
  });
  const broadcast=ui(page,"broadcast");
  await broadcast.click();await expect(broadcast).toHaveAttribute("aria-busy","true");
  await broadcast.click();expect(requests).toBe(1);
  release();
  await expect(broadcast).not.toHaveAttribute("aria-busy","true");
  await expect(page.getByRole("status")).toContainText("Record an update first.");

  await ui(page,"archive-link").click();
  await expect(page.getByText(/AI processing is currently off for new recordings/)).toBeVisible();
  await expect(page.getByText(/Original voices with available captions, but no spoken host/)).toBeVisible();
  await expect(page.getByRole("heading",{name:"Cassette archive"})).toBeVisible();
  await page.getByRole("button",{name:"Close",exact:true}).click();
  await expect(page.locator("dialog")).not.toBeVisible();
  const mute=ui(page,"mute");
  await mute.focus();await page.keyboard.down(" ");
  await expect(mute).toHaveAttribute("data-press-feedback","down");
  await page.keyboard.up(" ");
  await expect(mute).not.toHaveAttribute("data-press-feedback","down");
  await page.setViewportSize({width:1440,height:900});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(1440);
  if(process.env.FREQ_FEEDBACK_PROOF_DIR)await page.screenshot({path:process.env.FREQ_FEEDBACK_PROOF_DIR+"/desktop.png",animations:"disabled"});
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  if(process.env.FREQ_FEEDBACK_PROOF_DIR)await page.screenshot({path:process.env.FREQ_FEEDBACK_PROOF_DIR+"/mobile.png",animations:"disabled"});
  await page.emulateMedia({reducedMotion:"reduce"});
  await mute.focus();await page.keyboard.down(" ");
  await expect(mute).toHaveAttribute("data-press-feedback","down");
  expect(await mute.evaluate(n=>getComputedStyle(n).scale)).toBe("1");
  expect(await mute.evaluate(n=>getComputedStyle(n).transitionDuration)).toBe("0s");
  await page.keyboard.up(" ");
  await expect(mute).not.toHaveAttribute("data-press-feedback","down");
});

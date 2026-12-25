import { test, expect, type Page } from "@playwright/test";
test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  },
});
const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:8000";
const ui = (p: Page, id: string) => p.locator('[data-ui="' + id + '"]');
const click = (p: Page, id: string) => ui(p, id).click();
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();
async function record(p: Page, reply = false) {
  await click(p, reply ? "reply" : "record");
  await btn(p, "Start recording");
  await expect(
    p.locator("dialog").getByText("0:01", { exact: true }).last(),
  ).toBeVisible();
  await p.getByRole("button", { name: /Stop/ }).click();
  await expect(p.locator("dialog audio")).toBeVisible();
  await btn(p, reply ? "Send privately" : "Share with station");
  await expect(p.locator("dialog")).not.toBeVisible();
}
test("two listeners exchange a recording and a private reply", async ({
  browser,
  page,
}) => {
  test.setTimeout(60000);
  const other = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  const errors: string[] = [];
  for (const p of [page, other])
    p.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  await expect(ui(page, "speaker")).toHaveText("Mum");
  await click(page, "play");
  await expect(ui(page, "elapsed")).toHaveText("0:01");
  await click(page, "play");
  await click(page, "next");
  await expect(ui(page, "speaker")).toHaveText("Dad");
  await click(page, "cc");
  await expect(ui(page, "words")).toContainText("bicycle");
  await click(page, "invite");
  await btn(page, "Create invite link");
  const link = await page.locator("dialog input").inputValue();
  await btn(page, "Close");
  await other.goto(link);
  await expect(ui(other, "members")).toContainText("4 members");
  await record(other);
  await click(page, "broadcast");
  await expect(ui(page, "speaker")).toHaveText("Alex", { timeout: 15000 });
  await click(page, "play");
  await expect(ui(page, "play")).toHaveText("PAUSE");
  await record(page, true);
  await other.reload();
  await expect(ui(other, "speaker")).toHaveText("Alex");
  await click(other, "inbox");
  await expect(other.locator("dialog audio")).toHaveAttribute("src", /^blob:/);
  await btn(other, "Close");
  await click(other, "settings");
  other.on("dialog", (d) => d.accept());
  await btn(other, "Delete");
  await expect(ui(other, "speaker")).toHaveText("Mum");
  await click(page, "eject");
  await expect(page.locator("dialog")).toContainText("Family Chaos FM");
  expect(errors).toEqual([]);
  await other.close();
});

test("denied microphone, retry, 15-second preview and discard", async ({
  page,
}) => {
  test.setTimeout(45000);
  await page.addInitScript(() => {
    const capture = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    let first = true;
    navigator.mediaDevices.getUserMedia = (opts) => {
      if (first) {
        first = false;
        return Promise.reject(new DOMException("Denied", "NotAllowedError"));
      }
      return capture(opts);
    };
  });
  await page.goto(origin);
  await expect(ui(page, "speaker")).toHaveText("Mum");
  await click(page, "record");
  await btn(page, "Start recording");
  await expect(page.getByRole("status")).toContainText("Allow microphone");
  await btn(page, "Start recording");
  await expect(page.getByText("0:15", { exact: true })).toBeVisible({
    timeout: 20000,
  });
  await page.getByRole("button", { name: /Stop/ }).click();
  const preview = page.locator("dialog audio");
  await preview.evaluate((n: HTMLAudioElement) => n.play());
  await expect
    .poll(() => preview.evaluate((n: HTMLAudioElement) => n.currentTime))
    .toBeGreaterThan(0.05);
  await btn(page, "Discard");
  await expect(preview).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Start recording" }),
  ).toBeVisible();
});

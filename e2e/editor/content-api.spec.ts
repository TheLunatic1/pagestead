import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas, settled } from "./helpers.ts";

/** Content for other programs, switched on by mouse, on a real Engine. */

let site: EngineSite | undefined;
test.afterEach(() => {
  site?.stop();
  site = undefined;
  delete process.env.CMS_ALLOW_PRIVATE_HOOKS;
});

test("a collection is opened to other programs, which are told when it changes", async ({
  page,
  request,
}) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  test.setTimeout(90_000);
  const calls: string[] = [];
  const receiver = createServer((message, answer) => {
    calls.push(String(message.headers["x-webhook-event"]));
    message.resume().on("end", () => answer.end());
  });
  await new Promise<void>((done) => receiver.listen(0, "127.0.0.1", done));
  const hook = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
  // The Engine inherits this; without it a server does not call into its own network.
  process.env.CMS_ALLOW_PRIVATE_HOOKS = "1";
  site = await startEngine();
  const data = `${new URL(site.url).origin}/_content/posts.json`;
  try {
    await page.goto(site.url);
    await expect(canvas(page).locator("main > h1")).toBeVisible({ timeout: 30_000 });

    await page.getByTestId("open-settings").click();
    const hooks = page.getByTestId("webhook");
    await page.getByTestId("webhook-url").fill("nowhere");
    await page.getByTestId("webhook-add").click();
    await expect(page.getByText("this is not a web address")).toBeVisible();
    await page.getByTestId("webhook-url").fill(hook);
    await page.getByTestId("webhook-add").click();
    await expect(hooks).toHaveCount(1);
    await expect(page.getByTestId("webhook-last")).toHaveText("Not called yet");
    await hooks.getByRole("button", { name: "Try it" }).click();
    await expect(page.getByTestId("webhook-last")).toContainText("Last call arrived");
    expect(calls).toEqual(["test"]);
    await hooks.scrollIntoViewIfNeeded();
    await page
      .getByTestId("site-settings")
      .screenshot({ path: "e2e/editor/screenshots/webhooks.png" });
    await page.getByTestId("settings-done").click();

    await page.getByRole("radio", { name: "Content", exact: true }).click();
    await page.getByTestId("collection-preset-posts").click();
    await page.getByTestId("collection-create-confirm").click();
    await page.getByRole("button", { name: "Fields", exact: true }).click();
    expect((await request.get(data)).status()).toBe(404);
    await page.getByTestId("fields-open").check();
    await expect(page.getByTestId("fields-dialog")).toContainText("/_content/posts.json");
    await settled(page);
    await page
      .getByTestId("fields-dialog")
      .screenshot({ path: "e2e/editor/screenshots/content/open.png" });
    await page.getByTestId("fields-done").click();

    await page.getByTestId("entry-new").click();
    await page.getByTestId("field-title").fill("Hello world");
    await page.getByTestId("field-title").press("Enter");
    await page.getByTestId("entry-editor").getByRole("radio", { name: "Published" }).click();
    await settled(page);
    await expect.poll(() => calls, { timeout: 15_000 }).toEqual(["test", "content"]);
    const list = (await (await request.get(data)).json()) as { entries: { title: string }[] };
    expect(list.entries.map(({ title }) => title)).toEqual(["Hello world"]);
  } finally {
    receiver.close();
  }
});

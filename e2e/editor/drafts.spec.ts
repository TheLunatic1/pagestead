import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, git, startEngine } from "./engine-site.ts";
import { canvas } from "./helpers.ts";

/** Drafts and agents from connecting one to putting its work on the site, by mouse. */
let site: EngineSite | undefined;
const shots = path.join(import.meta.dirname, "screenshots");

test.beforeEach(async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  site = await startEngine();
  await page.goto(site.url);
  await ready(page);
});
test.afterEach(() => {
  site?.stop();
  site = undefined;
});

async function ready(page: Page) {
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
}

async function call(origin: string, secret: string, name: string, args: object): Promise<string> {
  const response = await fetch(`${origin}/_mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const text = await response.text();
  const { result } = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.content.map((part: { text?: string }) => part.text ?? "").join("\n");
}

test("an agent's work is compared with the site and put on it", async ({ page }) => {
  const { origin } = new URL(page.url());
  await page.getByTestId("open-settings").click();
  await page.getByTestId("agent-name").fill("Builder");
  await page.getByTestId("agent-add").click();
  const key = page.getByTestId("agent-key");
  await expect(key).toBeVisible();
  await key.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, "agent-key.png") });
  const secret = /cms_agent_[\w-]+/.exec(await key.innerText())![0];
  await key.getByRole("button", { name: "Done" }).click();
  await page.keyboard.press("Escape");

  const created = await call(origin, secret, "create_draft", { name: "A page about us" });
  const draft = /Created the draft ([\w-]+)\./.exec(created)![1]!;
  await call(origin, secret, "create_page", { draft, path: "/about", title: "About us" });
  const outline = await call(origin, secret, "get_page_outline", { draft, page: "/" });
  const root = /\b([a-z0-9]{8})\b[^\n]*body|body[^\n]*?\b([a-z0-9]{8})\b/
    .exec(outline)!
    .slice(1)
    .find(Boolean)!;
  const sections = Array.from({ length: 8 }, (_, i) => `<h2>Chapter ${i + 1}</h2>`).join("");
  await call(origin, secret, "insert_html", {
    draft,
    parentId: root,
    html: `<section class="tall">${sections}</section><style>.tall h2{padding:120px 40px}</style>`,
  });
  await call(origin, secret, "submit_draft", { draft, note: "Added chapters and a page." });
  await expect(canvas(page).getByText("Chapter 1", { exact: true })).toHaveCount(0);

  // Found again without a reload: the Studio looks when it gets the focus.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("open-drafts")).toContainText("1");
  await page.getByTestId("open-drafts").click();
  const pages = page.getByTestId("draft-page");
  await expect(pages).toHaveCount(2);
  const before = page.frameLocator('[data-testid="draft-before"]');
  const after = page.frameLocator('[data-testid="draft-after"]');
  await expect(after.getByText("Chapter 1", { exact: true })).toBeVisible();
  await expect(before.locator("h1")).toBeVisible();
  await expect(before.getByText("Chapter 1", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: path.join(shots, "drafts-compare.png") });
  await pages.filter({ hasText: "/about" }).click();
  await expect(page.getByText("This page is new.")).toBeVisible();

  await page.getByTestId("draft-merge").click();
  await expect(page.getByTestId("draft-merged")).toBeVisible();
  await expect(page.getByTestId("draft")).toHaveCount(0);
  expect(git(site!.dir, "log", "-1", "--format=%s")).toBe("A page about us");
  await page.getByTestId("draft-undo").click();
  await expect(page.getByTestId("draft-merged")).toHaveCount(0);
  await page.getByTestId("drafts-close").click();
  await expect(canvas(page).getByText("Chapter 1", { exact: true })).toHaveCount(0);
});

test("a person works in a draft, sees that it is one, and settles a conflict", async ({ page }) => {
  await page.getByTestId("open-drafts").click();
  await page.getByTestId("draft-name").fill("New words");
  await page.getByTestId("draft-create").click();
  await expect(page.getByText("This draft is the same as the site.")).toBeVisible();
  await page.getByTestId("draft-edit").click();
  await expect(page.getByTestId("draft-banner")).toBeVisible({ timeout: 30_000 });
  await ready(page);

  const rewrite = async (words: string) => {
    await canvas(page).locator("h1").dblclick();
    await page.keyboard.press("Control+A");
    await page.keyboard.type(words);
    await page.getByTestId("edit-done").click();
    await expect(canvas(page).locator("h1")).toHaveText(words);
    await expect(page.getByTestId("stat-pending")).toHaveText("0");
  };
  await rewrite("From the draft");
  await page.screenshot({ path: path.join(shots, "draft-banner.png") });
  await page.getByTestId("draft-back").click();
  await expect(page.getByTestId("draft-banner")).toHaveCount(0);
  await ready(page);
  await expect(canvas(page).locator("h1")).not.toHaveText("From the draft");
  await rewrite("From the site");

  await page.getByTestId("open-drafts").click();
  await page.getByTestId("draft-merge").click();
  await expect(page.getByTestId("draft-conflict")).toBeVisible();
  await page.getByTestId("draft-keep-draft").click();
  await expect(page.getByTestId("draft-merged")).toBeVisible();
  await page.getByTestId("drafts-close").click();
  await expect(canvas(page).locator("h1")).toHaveText("From the draft");
});

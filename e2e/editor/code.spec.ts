import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas } from "./helpers.ts";

let site: EngineSite;
test.beforeEach(async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  site = await startEngine();
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n] h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
});
test.afterEach(() => site?.stop());

async function create(page: Page, group: string, name: string) {
  await page.getByTestId(`code-new-${group}`).click();
  await page.getByTestId("code-new-name").fill(name);
  await page.getByTestId("code-create").click();
  await expect(page.getByTestId("code-editor").locator(".cm-content")).toBeVisible();
}
async function write(page: Page, text: string) {
  await page.getByTestId("code-editor").locator(".cm-content").click();
  await page.keyboard.press("Control+A");
  // Typed text would get closing brackets of its own.
  await page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    document.activeElement?.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
}
const origin = () => new URL(site.url).origin;

test("a component is written in the Studio and lands on the page", async ({ page }) => {
  await page.getByTestId("open-code").click();
  await create(page, "components", "price tag");
  await write(page, "export default function PriceTag( {");
  await page.getByTestId("code-save").click();
  await expect(page.getByTestId("code-problems")).toContainText(/Expected|Unexpected/i);
  await write(page, `export default function PriceTag() { return <b>only 9 euros</b>; }`);
  await page.keyboard.press("Control+S");
  await expect(page.getByTestId("code-problems")).toContainText("No problems");
  await page.screenshot({ path: "test-results/canvas-shots/code.png" });
  await page.getByTestId("code-close").click();

  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await page.getByTestId("add-list").getByText("PriceTag").first().click();
  await expect(canvas(page).getByText("only 9 euros")).toBeVisible();
});

test("a server function answers, with a secret, and unread code waits", async ({ page }) => {
  await page.getByTestId("open-code").click();
  await create(page, "functions", "hello");
  await write(
    page,
    `export const GET = (_, { env }) => { console.log("asked"); return { key: env.SHOP_KEY ?? null }; };`,
  );
  await page.getByTestId("code-save").click();
  await expect(page.getByTestId("code-function")).toContainText("/api/hello");
  const get = async () => (await page.request.get(`${origin()}/api/hello`)).text();
  await expect.poll(get).toBe('{"key":null}');

  await page.getByTestId("code-server-open").click();
  await page.getByTestId("secret-name").fill("shop key");
  await page.getByTestId("secret-value").fill("abc");
  await page.getByTestId("secret-save").click();
  await expect(page.getByTestId("code-server")).toContainText("SHOP_KEY");
  await expect.poll(get).toBe('{"key":"abc"}');
  await expect(page.getByTestId("code-log")).toContainText("asked");
  await page.screenshot({ path: "test-results/canvas-shots/code-server.png" });

  // Somebody else puts a function in the folder.
  mkdirSync(path.join(site.dir, "code", "functions"), { recursive: true });
  writeFileSync(
    path.join(site.dir, "code", "functions", "other.ts"),
    `export const GET = () => "from elsewhere";`,
  );
  const other = async () => (await page.request.get(`${origin()}/api/other`)).status();
  await expect.poll(other, { timeout: 10_000 }).toBe(503);
  await page.getByTestId("code-close").click();
  await page.getByTestId("open-code").click();
  await expect(page.getByTestId("code-waiting")).toContainText("code/functions/other.ts");
  await page.getByTestId("code-allow").click();
  await expect(page.getByTestId("code-waiting")).toHaveCount(0);
  await expect.poll(other).toBe(200);
});

test("a component by an AI is seen in the editor and allowed with a click", async ({ page }) => {
  const file = path.join(site.dir, "code", "components", "Calc.tsx");
  mkdirSync(path.dirname(file), { recursive: true });
  mkdirSync(path.join(site.dir, ".cms"), { recursive: true });
  writeFileSync(
    path.join(site.dir, ".cms", "held.json"),
    JSON.stringify({ "code/components/Calc.tsx": { by: "Helper", at: "2026-01-01" } }),
  );
  writeFileSync(file, "export default function Calc() { return <b>sum of it</b>; }");
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await page.getByTestId("add-list").getByText("Calc").first().click();
  await expect(canvas(page).getByText("sum of it")).toBeVisible();
  const visitor = async () => (await page.request.get(`${origin()}/`)).text();
  expect(await visitor()).not.toContain("sum of it");

  await page.getByTestId("open-code").click();
  await page.getByTestId("code-screen").getByRole("button", { name: "Calc.tsx" }).click();
  await expect(page.getByTestId("code-held")).toContainText("Helper wrote this");
  await page.screenshot({ path: "test-results/canvas-shots/code-held.png" });
  await page.getByTestId("code-held-allow").click();
  await expect(page.getByTestId("code-held")).toHaveCount(0);
  await expect.poll(visitor).toContain("sum of it");
});

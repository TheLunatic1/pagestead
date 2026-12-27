import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas, centerOf, drag } from "./helpers.ts";

/**
 * The AI chat from end to end on a real Engine, with a stand-in for the AI provider that
 * speaks the usual chat format and does what the last message tells it to.
 */
interface Asked {
  messages: { role: string; content: unknown }[];
  tools: unknown[];
}
const KEY = "sk-secret-of-the-test";
let provider: Server;
let site: EngineSite;
let asked: Asked[] = [];

const last = () => asked[asked.length - 1]!;
const said = (request: Asked): string =>
  JSON.stringify(request.messages.filter(({ role }) => role === "user").at(-1)?.content);

test.beforeEach(async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  asked = [];
  provider = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const heading = JSON.parse(body || "{}") as Asked;
      asked.push(heading);
      const send = (delta: object, finish: string | null = null) =>
        response.write(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
        );
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      const answered = heading.messages.at(-1)?.role === "tool";
      const request = said(heading);
      if (request.includes("build a section") && !answered) {
        send({ content: "Adding it now." });
        send(
          {
            tool_calls: [
              {
                index: 0,
                id: "call_1",
                type: "function",
                function: {
                  name: "insert_html",
                  arguments: JSON.stringify({
                    parentId: rootId,
                    html: '<section id="from-ai" style="padding:40px"><h2>Fresh bread daily</h2></section>',
                  }),
                },
              },
            ],
          },
          "tool_calls",
        );
      } else if (request.includes("take your time")) {
        send({ content: "Let me think" });
        return;
      } else send({ content: "Here is **what I think**." }, "stop");
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  site = await startEngine();
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n] h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
  rootId = await canvas(page).locator("body").getAttribute("data-n");
});
test.afterEach(() => {
  site?.stop();
  provider?.closeAllConnections();
  provider?.close();
});
let rootId: string | null = null;

async function connect(page: Page): Promise<void> {
  await page.getByTestId("ask-ai").click();
  await expect(page.getByTestId("ai-setup")).toBeVisible();
  await page.getByTestId("ai-provider").click();
  await page.getByRole("option", { name: /Other/ }).click();
  await page.getByTestId("ai-key").fill(KEY);
  await page
    .getByTestId("ai-url")
    .fill(`http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`);
  await page.getByTestId("ai-model").fill("pretend-1");
  await page.getByTestId("ai-connect").click();
  await expect(page.getByTestId("ai-input")).toBeVisible();
}
const ask = async (page: Page, text: string) => {
  await page.getByTestId("ai-input").fill(text);
  await page.getByTestId("ai-input").press("Enter");
};

test("connect an AI, let it build, and undo what it did", async ({ page }) => {
  await connect(page);
  await page.screenshot({ path: "test-results/canvas-shots/ai-empty.png" });
  // The key never comes back to the browser.
  const settings = await page.evaluate(() => fetch("/_api/ai").then((answer) => answer.text()));
  expect(settings).toContain('"ready":true');
  expect(settings).not.toContain(KEY);

  await ask(page, "Please build a section about bread");
  const built = canvas(page).getByRole("heading", { name: "Fresh bread daily" });
  await expect(built).toBeVisible({ timeout: 20_000 });
  const reply = page.getByTestId("ai-reply").last();
  await expect(reply.locator("strong")).toHaveText("what I think");
  await expect(reply.getByTestId("ai-steps")).toContainText("1 step");
  await page.screenshot({ path: "test-results/canvas-shots/ai-built.png" });

  await reply.getByTestId("ai-undo").click();
  await expect(built).toHaveCount(0);
  await expect(reply.getByTestId("ai-undo")).toBeDisabled();

  // The chat is still there after a reload.
  await page.reload();
  await expect(canvas(page).locator("body[data-n] h1")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("ask-ai").click();
  await expect(page.getByTestId("ai-panel")).toContainText("Please build a section about bread");
});

test("things are talked about by dragging, mentioning, selecting and attaching", async ({
  page,
}) => {
  await connect(page);
  const chat = await centerOf(page.getByTestId("ai-input"));
  const chips = page.locator(".ai-composer").getByTestId("ai-chip");

  // From the page: it stays where it is.
  const heading = canvas(page).locator("h1").first();
  const before = await heading.boundingBox();
  await drag(page, await centerOf(heading), chat, 20);
  await expect(chips).toHaveCount(1);
  await expect(chips.first()).toContainText(/Heading/);
  expect(await heading.boundingBox()).toEqual(before);
  await page.screenshot({ path: "test-results/canvas-shots/ai-chips.png" });

  // From the layers.
  const row = page.getByTestId("layers-panel").getByTestId("layer-row").nth(1);
  await drag(page, await centerOf(row), chat, 20);
  await expect(chips).toHaveCount(2);

  // By name.
  await page.getByTestId("ai-input").pressSequentially("Look at @color-acc");
  await page
    .getByRole("option", { name: /^--color-accent / })
    .first()
    .click();
  await expect(chips).toHaveCount(3);

  // A document to read.
  await page.getByTestId("ai-files").setInputFiles({
    name: "menu.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Sourdough, 4 euro"),
  });
  await expect(chips).toHaveCount(4);
  await page.getByTestId("ai-send").click();
  await expect(page.getByTestId("ai-reply").last()).toContainText("what I think");
  const id = await heading.getAttribute("data-n");
  expect(said(last())).toContain(id!);
  expect(said(last())).toContain("Sourdough, 4 euro");
  await expect(chips).toHaveCount(0);

  // The button in the bar of the selected element.
  await heading.click({ position: { x: 6, y: 6 } });
  await page.getByTestId("tb-ai").click();
  await expect(chips).toHaveCount(1);
});

test("a reply can be stopped", async ({ page }) => {
  await connect(page);
  await ask(page, "take your time");
  await expect(page.getByTestId("ai-reply").last()).toContainText("Let me think");
  await page.getByTestId("ai-stop").click();
  await expect(page.getByTestId("ai-reply").last()).toContainText("Stopped.");
  await ask(page, "hello");
  await expect(page.getByTestId("ai-reply").last()).toContainText("what I think");
});

import path from "node:path";
import { expect, test } from "@playwright/test";
import { built, type EngineSite, startEngine } from "./engine-site.ts";
import { canvas } from "./helpers.ts";

/** An agent installed on the computer, in the chat: a stand-in that speaks its protocol. */
let site: EngineSite;
test.beforeEach(async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  const fake = path.resolve("apps/engine/test-fixtures/fake-agent.ts");
  site = await startEngine({
    CMS_AGENT_COMMAND: JSON.stringify(["bun", fake]),
    CMS_AGENT_NAME: "House agent",
  });
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n] h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
});
test.afterEach(() => site?.stop());

test("an agent on this computer is picked with a click, builds, asks and is undone", async ({
  page,
}) => {
  const root = await canvas(page).locator("body").getAttribute("data-n");
  await page.getByTestId("ask-ai").click();
  // No key is needed for it.
  await page.getByTestId("ai-setup").getByRole("button", { name: "House agent" }).click();
  const say = async (text: string) => {
    await page.getByTestId("ai-input").fill(text);
    await page.getByTestId("ai-send").click();
  };
  await say(`insert ${root}`);
  const added = canvas(page).locator("h2", { hasText: "From the agent" });
  await expect(added).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("ai-undo").click();
  await expect(added).toHaveCount(0);

  await say("shell please");
  const question = page.getByTestId("ai-question");
  await expect(question).toContainText("House agent asks to do this on your computer");
  await page.screenshot({ path: "test-results/canvas-shots/agent-question.png" });
  await question.getByRole("button", { name: "Reject" }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByTestId("ai-reply").last()).toContainText("answered no");

  // The choice is kept, and going back to a key is one click.
  await page.reload();
  await page.getByTestId("ask-ai").click();
  await expect(page.getByTestId("ai-agent")).toContainText("House agent");
  await page.getByTestId("ai-agent").click();
  await page.getByRole("option", { name: "Use an API key" }).click();
  await expect(page.getByTestId("ai-setup")).toBeVisible();
});

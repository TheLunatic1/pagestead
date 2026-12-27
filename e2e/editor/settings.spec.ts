import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, git, startEngine } from "./engine-site.ts";
import { canvas, openStudio, settled } from "./helpers.ts";

/**
 * Site settings, by mouse and keyboard as a person would use them. The first tests run
 * on the in-page demo; the last runs the Studio build on a real Engine, where the
 * setting decides what a saved version says (needs `vite build` of apps/editor and
 * apps/canvas, and is skipped without them).
 */
const dialog = (page: Page) => page.getByTestId("site-settings");
const AGENT_TOKEN = "e2e-agent-token";

test("the site name is edited in site settings, as one undo step", async ({ page }) => {
  await openStudio(page, { fresh: true });
  await page.getByTestId("open-settings").click();
  await expect(dialog(page)).toBeVisible();
  const name = page.getByTestId("settings-site-name");
  await name.fill("Harbour Books");
  // Clicking away commits the field; no key is needed.
  await dialog(page).getByText("Site settings").first().click();
  await settled(page);
  await page.getByTestId("settings-done").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("undo")).toBeEnabled();

  await page.getByTestId("open-settings").click();
  await expect(page.getByTestId("settings-site-name")).toHaveValue("Harbour Books");
  await page.getByTestId("settings-done").click();
  await page.getByTestId("undo").click();
  await settled(page);
  await expect(page.getByTestId("undo")).toBeDisabled();
  await page.getByTestId("open-settings").click();
  await expect(page.getByTestId("settings-site-name")).not.toHaveValue("Harbour Books");
});

test("the site's address and its redirects, made by hand and by moving a page", async ({
  page,
}) => {
  await openStudio(page, { fresh: true });
  await page.getByRole("tab", { name: "Pages" }).click();
  await page.getByTestId("pages-new").click();
  await page.getByTestId("pages-new-title").fill("About");
  await page.getByTestId("pages-new-create").click();
  await settled(page);
  await page.getByTestId("open-settings").click();
  const url = page.getByTestId("settings-url");
  await url.fill("example.com");
  await url.blur();
  await expect(url).toHaveValue("https://example.com");
  await page.getByTestId("redirect-from").fill("/old");
  await page.getByTestId("redirect-to").fill("nowhere");
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await expect(page.getByTestId("redirect-add")).toBeDisabled();
  await page.getByTestId("redirect-to").fill("/about");
  await page.getByTestId("redirect-add").click();
  const rows = page.getByTestId("redirect-row");
  await expect(rows).toHaveCount(1);
  await page.getByTestId("settings-done").click();

  await page.getByTestId("page-settings-/about").click();
  await page.getByTestId("page-settings-path").fill("/company");
  await expect(page.getByTestId("page-settings-redirect")).toBeChecked();
  await page.getByTestId("page-settings-save").click();
  await page.getByTestId("open-settings").click();
  // What led to the page still does, and so does the address it had.
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByLabel("New address")).toHaveValue("/company");
  await expect(rows.nth(1).getByLabel("Old address")).toHaveValue("/about");
  await rows.nth(1).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "e2e/editor/screenshots/settings-redirects.png" });
  await rows.nth(0).getByRole("button", { name: "Stop redirecting /old" }).click();
  await expect(rows).toHaveCount(1);
});

test("crediting agents is off until it is turned on, and opens from the palette too", async ({
  page,
}) => {
  await openStudio(page, { fresh: true });
  await page.getByTestId("open-palette").click();
  await page.getByTestId("palette-site-settings").click();
  await expect(dialog(page)).toBeVisible();

  const credit = page.getByTestId("settings-agent-credit");
  const name = page.getByTestId("settings-agent-name");
  const email = page.getByTestId("settings-agent-email");
  await expect(credit).not.toBeChecked();
  await expect(name).toBeDisabled();
  await expect(page.getByTestId("settings-agent-preview")).toHaveCount(0);

  await credit.click();
  await expect(credit).toBeChecked();
  await expect(page.getByTestId("settings-agent-preview")).toHaveText(
    "Co-authored-by: The agent's own name <agent@agents.localhost>",
  );
  await name.fill("Site Robot");
  await email.click();
  await email.fill("robot@example.test");
  await page.getByTestId("settings-agent-preview").click();
  await expect(page.getByTestId("settings-agent-preview")).toHaveText(
    "Co-authored-by: Site Robot <robot@example.test>",
  );
  await settled(page);

  // A name that would break the line is refused where it is typed, and changes nothing.
  await name.fill("Eve <eve>");
  await page.getByTestId("settings-agent-preview").click();
  await expect(page.getByTestId("settings-agent-preview")).toHaveText(
    "Co-authored-by: Site Robot <robot@example.test>",
  );
  // The demo writes its document a moment after a change, not with it.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("cms.demo.document.v1") ?? "{}").site?.site?.settings
            ?.agentCredit,
      ),
    )
    .toEqual({ enabled: true, name: "Site Robot", email: "robot@example.test" });
});

test.describe("on an Engine", () => {
  let site: EngineSite | undefined;
  test.afterEach(() => {
    site?.stop();
    site = undefined;
  });

  test("a saved version names the agent only once the setting is on", async ({ page }) => {
    test.skip(!built(), "build apps/editor and apps/canvas first");
    // The Engine takes an agent's token from its environment, which `startEngine` passes on.
    process.env.CMS_AGENT_TOKEN = AGENT_TOKEN;
    site = await startEngine();
    const dir = site.dir;
    const origin = new URL(site.url).origin;
    await page.goto(site.url);
    await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");

    // An agent works on the site over MCP, as itself.
    const root = readFileSync(path.join(dir, "pages", "index.page.html"), "utf8").match(
      /<body[^>]*data-n="([^"]+)"/,
    )?.[1];
    expect(root).toBeTruthy();
    let call = 0;
    const agentAdds = async (text: string) => {
      const response = await fetch(`${origin}/_mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${AGENT_TOKEN}`,
          "Mcp-Protocol-Version": "2025-06-18",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++call,
          method: "tools/call",
          params: { name: "insert_html", arguments: { parentId: root, html: `<p>${text}</p>` } },
        }),
      });
      expect(response.status).toBe(200);
      await expect(canvas(page).getByText(text)).toBeVisible();
    };
    const saveVersion = async () => {
      await expect(page.getByTestId("save-version")).toBeEnabled();
      await page.getByTestId("save-version").click();
      await expect(page.getByTestId("version-message")).not.toHaveValue("");
      await page.getByTestId("version-save").click();
      await expect(
        page
          .getByTestId("toast")
          .filter({ hasText: /Version \w+ saved/ })
          .last(),
      ).toBeVisible();
      await expect(page.getByTestId("version-form")).toHaveCount(0);
      return git(dir, "log", "-1", "--format=%B");
    };

    await agentAdds("Written by the agent, uncredited");
    expect(await saveVersion()).not.toContain("Co-authored-by");

    await page.getByTestId("open-settings").click();
    await page.getByTestId("settings-agent-credit").click();
    await page.getByTestId("settings-agent-name").fill("Site Robot");
    await page.getByTestId("settings-agent-email").click();
    await page.getByTestId("settings-agent-email").fill("robot@example.test");
    await page.getByTestId("settings-done").click();
    await expect(dialog(page)).toHaveCount(0);
    await settled(page);
    await expect
      .poll(() => JSON.parse(readFileSync(path.join(dir, "cms.config.json"), "utf8")).settings)
      .toMatchObject({
        agentCredit: { enabled: true, name: "Site Robot", email: "robot@example.test" },
      });

    await agentAdds("Written by the agent, credited");
    expect(await saveVersion()).toContain("Co-authored-by: Site Robot <robot@example.test>");
  });
});

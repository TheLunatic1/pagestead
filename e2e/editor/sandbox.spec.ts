import { expect, test } from "@playwright/test";
import { canvas, openStudio } from "./helpers.ts";

test("the canvas frame cannot reach the Studio, and page code does not run", async ({ page }) => {
  await openStudio(page, { fresh: true });
  await page.evaluate(() => {
    localStorage.setItem("studio-secret", "s3cret");
    document.cookie = "studio_session=abc; path=/";
  });

  const element = page.getByTestId("canvas-frame");
  expect(await element.getAttribute("sandbox")).toBe("allow-scripts");
  const frame = page.frames().find((f) => f.url().includes("/_canvas/"));
  expect(frame).toBeDefined();

  const probe = await frame!.evaluate(() => {
    const attempt = (read: () => unknown) => {
      try {
        return `read:${String(read())}`;
      } catch (error) {
        return `blocked:${(error as Error).name}`;
      }
    };
    return {
      origin: window.origin,
      localStorage: attempt(() => window.localStorage.getItem("studio-secret")),
      cookie: attempt(() => document.cookie),
      parentDocument: attempt(() => window.parent.document.title),
      parentStorage: attempt(() => window.parent.localStorage.getItem("studio-secret")),
      topLocation: attempt(() => window.top!.location.href),
    };
  });
  expect(probe.origin).toBe("null");
  expect(probe.localStorage).toBe("blocked:SecurityError");
  expect(probe.cookie).toBe("blocked:SecurityError");
  expect(probe.parentDocument).toBe("blocked:SecurityError");
  expect(probe.parentStorage).toBe("blocked:SecurityError");
  expect(probe.topLocation).toBe("blocked:SecurityError");

  // Page content with script in it: an html-block and an element with a handler attribute.
  const insert = async (node: unknown) => {
    await page.getByTestId("open-palette").click();
    await page.getByTestId("palette-input").fill("node.insert");
    await page.getByTestId("palette-command-node.insert").click();
    await page.getByTestId("palette-field-node").fill(JSON.stringify(node));
    await page.getByTestId("palette-run").click();
    await expect(page.getByTestId("palette-form")).toBeHidden();
  };
  await insert({
    kind: "html-block",
    tag: "div",
    props: {
      html: '<button id="evil" onclick="window.__ran_onclick = 1">x</button><script>window.__ran_script = 1</script><img src="x" onerror="window.__ran_onerror = 1"><a id="evil-link" href="javascript:window.__ran_url = 1">y</a>',
    },
  });
  await insert({
    tag: "button",
    text: "handler",
    props: { id: "evil2", onclick: "window.__ran_attr = 1" },
  });
  await insert({ tag: "script", text: "window.__ran_node_script = 1" });

  const c = canvas(page);
  await expect(c.locator("#evil")).toBeAttached();
  await expect(c.locator("#evil2")).toBeAttached();
  await c.locator("#evil").click();
  await c.locator("#evil2").click();
  await c.locator("#evil").evaluate((el) => (el as HTMLElement).click());
  await c.locator("#evil-link").evaluate((el) => (el as HTMLElement).click());
  await page.waitForTimeout(300);
  const ran = await frame!.evaluate(() =>
    Object.keys(window).filter((key) => key.startsWith("__ran")),
  );
  expect(ran).toEqual([]);
  expect(await c.locator("#evil").getAttribute("onclick")).toBeNull();

  // Messages that are not from the frame, or do not parse, are ignored by the Studio.
  const nodes = await page.getByTestId("stat-nodes").innerText();
  await page.evaluate(() => {
    window.postMessage(
      { tag: "cms-canvas-bridge", message: { type: "command", name: "node.remove", input: {} } },
      "*",
    );
  });
  await frame!.evaluate(() => {
    window.parent.postMessage(
      {
        tag: "cms-canvas-bridge",
        message: { type: "command", name: "node.remove", input: { id: "x" } },
      },
      "*",
    );
    window.parent.postMessage({ tag: "cms-canvas-bridge", message: { type: "nonsense" } }, "*");
  });
  await page.waitForTimeout(200);
  expect(await page.getByTestId("stat-nodes").innerText()).toBe(nodes);
});

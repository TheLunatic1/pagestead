import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * A published page in a real browser, served by `pagestead start`: islands hydrate, a style
 * sheet a component imports is linked once, and a component that stops building takes
 * nothing else on the page with it.
 */
const root = path.resolve(import.meta.dirname, "../..");
let engine: ChildProcess | undefined;
let siteDir = "";

test.afterAll(() => {
  // On Windows bun is a shim started through a shell: end the whole process tree.
  if (engine?.pid && process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(engine.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // Already gone.
    }
  } else engine?.kill();
  try {
    if (siteDir) rmSync(siteDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  } catch {
    // A leftover temp folder is not a test failure.
  }
});

test("islands keep hydrating when another component on the page stops building", async ({
  page,
}) => {
  siteDir = mkdtempSync(path.join(tmpdir(), "cms-e2e-islands-"));
  cpSync(path.join(root, "templates", "components-demo"), siteDir, { recursive: true });
  const components = path.join(siteDir, "code", "components");
  const cardFile = path.join(components, "Card.tsx");
  const card = readFileSync(cardFile, "utf8");
  writeFileSync(path.join(components, "card.css"), ".card { outline: 3px solid rgb(1, 2, 3); }\n");
  writeFileSync(cardFile, `import "./card.css";\n${card}`);

  const child = spawn(`bun apps/engine/src/main.ts start "${siteDir}" --port 0`, {
    cwd: root,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, CMS_TOKEN: "e2e-owner-token" },
  });
  engine = child;
  let output = "";
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`engine did not start:\n${output}`)), 30_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/Site\s+(http:\/\/127\.0\.0\.1:\d+)\//);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]!);
      }
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.on("exit", (code) => reject(new Error(`engine exited (${code}):\n${output}`)));
  });

  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const failed: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });

  const counter = page.locator('[data-island="c-counter"]');
  const cardIsland = page.locator('[data-island="c-card"]');
  const hydrated = async () => {
    const before = Number(await counter.locator("output").textContent());
    await counter.getByRole("button").first().click();
    await expect(counter.locator("output")).toHaveText(String(before + 1));
  };

  await page.goto(`${url}/`);
  await expect(cardIsland).toBeVisible();
  await hydrated();
  // The sheet the card imports is linked once and applies to the server's markup.
  await expect(page.locator('link[rel="stylesheet"][href^="/_code/card-"]')).toHaveCount(1);
  await expect(cardIsland.locator(".card").first()).toHaveCSS("outline-color", "rgb(1, 2, 3)");

  // What the canvas does with the same build: its module's loader brings the sheet
  // along, once, and swaps it for the new one when the sheet is edited.
  const canvasModule = async () => {
    const response = await page.request.get(`${url}/_api/components`, {
      headers: { Authorization: "Bearer e2e-owner-token" },
    });
    return ((await response.json()) as { module: string }).module;
  };
  const loadInCanvas = (module: string) =>
    page.evaluate(async (specifier) => {
      const { loaders } = (await import(specifier)) as {
        loaders: Record<string, () => Promise<{ default: unknown }>>;
      };
      const [card, counterModule] = await Promise.all([
        loaders["c-card"]!(),
        loaders["c-counter"]!(),
      ]);
      await loaders["c-card"]!();
      return {
        components:
          typeof card.default === "function" && typeof counterModule.default === "function",
        sheets: [...document.querySelectorAll<HTMLLinkElement>("link[data-cms-code]")].map(
          (link) => ({ file: link.dataset.cmsCode, loaded: link.sheet !== null }),
        ),
      };
    }, module);
  const firstModule = await canvasModule();
  const first = await loadInCanvas(firstModule);
  expect(first.components).toBe(true);
  expect(first.sheets).toHaveLength(1);
  expect(first.sheets[0]).toMatchObject({ loaded: true });
  expect(first.sheets[0]?.file).toMatch(/^card-[a-z0-9]{10}\.css$/);

  writeFileSync(path.join(components, "card.css"), ".card { outline: 3px solid rgb(4, 5, 6); }\n");
  await expect.poll(canvasModule, { timeout: 15_000 }).not.toBe(firstModule);
  const second = await loadInCanvas(await canvasModule());
  expect(second.sheets).toHaveLength(1);
  expect(second.sheets[0]?.file).not.toBe(first.sheets[0]?.file);
  writeFileSync(path.join(components, "card.css"), ".card { outline: 3px solid rgb(1, 2, 3); }\n");
  await expect.poll(canvasModule, { timeout: 15_000 }).toBe(firstModule);

  // Break the card. The page still shows its last good render, and the counter, which
  // has nothing to do with it, still becomes interactive.
  writeFileSync(
    cardFile,
    `import "./card.css";\n${card.replace("export default", "export defalt")}`,
  );
  await expect
    .poll(
      async () => {
        const html = await (await page.request.get(`${url}/`)).text();
        return /\/_code\/Card-[a-z0-9]+\.js/.test(html);
      },
      { timeout: 15_000 },
    )
    .toBe(false);
  await page.reload();
  await expect(cardIsland).toBeVisible();
  await expect(cardIsland.locator(".card").first()).toBeVisible();
  await hydrated();

  // Fixed again, it hydrates again.
  writeFileSync(cardFile, `import "./card.css";\n${card}`);
  await expect
    .poll(async () => /\/_code\/Card-/.test(await (await page.request.get(`${url}/`)).text()), {
      timeout: 15_000,
    })
    .toBe(true);
  await page.reload();
  await hydrated();
  await expect(cardIsland.locator(".card").first()).toHaveCSS("outline-color", "rgb(1, 2, 3)");

  expect(errors).toEqual([]);
  expect(failed).toEqual([]);
});

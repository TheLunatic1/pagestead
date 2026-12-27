import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { built, type EngineSite, git, removeDir, startEngine } from "./engine-site.ts";
import { canvas, centerOf, computedStyle, drag } from "./helpers.ts";

/**
 * The Studio build served by a real Engine on a temp site: versions are real commits,
 * the library is real files, and edits are read back from the page file.
 * Needs `vite build` of apps/editor and apps/canvas (skipped when they are missing).
 */
let site: EngineSite | undefined;
const extra: string[] = [];
const shots = path.join(import.meta.dirname, "screenshots");

test.beforeEach(async ({ page }) => {
  test.skip(!built(), "build apps/editor and apps/canvas first");
  site = await startEngine();
  await page.goto(site.url);
  await expect(canvas(page).locator("body[data-n]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connection")).toHaveAttribute("data-state", "online");
});

test.afterEach(() => {
  site?.stop();
  site = undefined;
  for (const dir of extra.splice(0)) removeDir(dir);
});

const pageFile = () => path.join(site?.dir ?? "", "pages", "index.page.html");
const pageHtml = () => readFileSync(pageFile(), "utf8");
const settled = (page: Page) => expect(page.getByTestId("stat-pending")).toHaveText("0");

test("save version: a commit in the site folder, then nothing left to save", async ({ page }) => {
  const dir = site?.dir ?? "";
  const frame = canvas(page);
  const save = page.getByTestId("save-version");

  // A new site has no history: the first version starts it.
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByTestId("version-form")).toBeVisible();
  // The message is drafted from the edits; saving needs no typing.
  await expect(page.getByTestId("version-message")).not.toHaveValue("");
  await page.getByTestId("version-save").click();
  await expect(page.getByTestId("toast").filter({ hasText: /Version \w+ saved/ })).toBeVisible();
  await expect(page.getByTestId("version-form")).toHaveCount(0);
  expect(git(dir, "log", "--oneline").split("\n")).toHaveLength(1);
  expect(git(dir, "status", "--porcelain")).toBe("");
  await expect(save).toBeDisabled();

  // An edit makes it available again, and lists the files it touches.
  await page.getByRole("tab", { name: "Sections" }).click();
  const stage = (await page.getByTestId("canvas-frame").boundingBox())!;
  await drag(page, await centerOf(page.getByTestId("add-hero-split")), {
    x: stage.x + stage.width / 2,
    y: stage.y + stage.height / 2,
  });
  await expect(frame.locator("h1")).toHaveCount(2);
  await settled(page);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByTestId("version-files")).toContainText("pages/index.page.html");
  await expect(page.getByTestId("version-message")).not.toHaveValue("");
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, "save-version.png") });
  await page.getByTestId("version-message").fill("Add a hero\n\nDragged in from the library.");
  await page.getByTestId("version-save").click();
  await expect(save).toBeDisabled();
  expect(git(dir, "log", "--format=%s").split("\n")).toEqual([
    "Add a hero",
    expect.stringMatching(/.+/),
  ]);
  expect(git(dir, "log", "-1", "--format=%b")).toContain("Dragged in from the library.");
  expect(git(dir, "status", "--porcelain")).toBe("");

  // The Versions panel shows the history and the branch.
  await page.getByRole("tab", { name: "Versions" }).click();
  await expect(page.getByTestId("version")).toHaveCount(2);
  await expect(page.getByTestId("version").first()).toContainText("Add a hero");
  await expect(page.getByTestId("versions-branch")).toHaveText(
    git(dir, "branch", "--show-current"),
  );

  // No remote yet: no Publish, a field to set one instead.
  await expect(page.getByTestId("versions-publish")).toHaveCount(0);
  await expect(page.getByTestId("versions-remote")).toBeVisible();
  await page.screenshot({ path: path.join(shots, "versions-panel.png") });

  // An address Git may not use is refused in words, not silently.
  await page.getByTestId("versions-remote-url").fill("ext::sh -c whoami");
  await page.getByTestId("versions-remote-connect").click();
  await expect(
    page.getByTestId("toast").filter({ hasText: /Could not connect the remote/ }),
  ).toBeVisible();
  await expect(page.getByTestId("versions-publish")).toHaveCount(0);

  const remote = mkdtempSync(path.join(tmpdir(), "cms-e2e-remote-"));
  extra.push(remote);
  execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" });
  await page.getByTestId("versions-remote-url").fill(remote);
  await page.getByTestId("versions-remote-connect").click();
  await expect(page.getByTestId("versions-publish")).toBeVisible();
  await expect(page.getByTestId("versions-remote")).toHaveCount(0);

  await page.getByTestId("versions-publish").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Published." })).toBeVisible();
  expect(git(remote, "log", "--all", "--format=%s").split("\n")[0]).toBe("Add a hero");

  await page.getByTestId("versions-pull").click();
  await expect(page.getByTestId("toast").filter({ hasText: /up to date/i })).toBeVisible();
  await page.screenshot({ path: path.join(shots, "versions-published.png") });
});

test("publish: the finished site goes to a branch of its own when that is asked for", async ({
  page,
}) => {
  const remote = mkdtempSync(path.join(tmpdir(), "cms-remote-"));
  extra.push(remote);
  execFileSync("git", ["init", "--bare", "--quiet", remote]);
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-static").check();
  await expect(page.getByTestId("settings-static-branch")).toHaveValue("published");
  await page.getByTestId("settings-static-branch").fill("not a name");
  await page.getByTestId("settings-static-branch").press("Enter");
  await expect(page.getByTestId("toast").filter({ hasText: "cannot be the name" })).toBeVisible();
  await page.getByTestId("settings-static").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shots, "settings-static.png") });
  await page.keyboard.press("Escape");
  await settled(page);
  await page.getByTestId("save-version").click();
  await page.getByTestId("version-save").click();
  await expect(page.getByTestId("version-form")).toHaveCount(0);
  await page.request.put(new URL("/_api/git/remote", site?.url).href, {
    data: { url: remote },
    headers: { origin: new URL(site?.url ?? "").origin },
  });
  await page.reload();
  await page.getByRole("tab", { name: "Versions" }).click();
  await page.getByTestId("versions-publish").click();
  await expect(
    page.getByTestId("toast").filter({ hasText: "on the branch published" }),
  ).toBeVisible({ timeout: 20_000 });
  expect(git(remote, "show", "published:index.html")).toContain("<h1");
  expect(git(remote, "show", "published:index.html")).not.toContain("data-n");
});

test("pull: versions published by someone else arrive; a clash changes nothing and is settled by clicking", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const dir = site?.dir ?? "";
  const frame = canvas(page);
  await page.getByTestId("save-version").click();
  await page.getByTestId("version-save").click();
  await expect(page.getByTestId("save-version")).toBeDisabled();

  const remote = mkdtempSync(path.join(tmpdir(), "cms-e2e-remote-"));
  const other = mkdtempSync(path.join(tmpdir(), "cms-e2e-other-"));
  extra.push(remote, other);
  execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" });
  await page.getByRole("tab", { name: "Versions" }).click();
  await page.getByTestId("versions-remote-url").fill(remote);
  await page.getByTestId("versions-remote-connect").click();
  await page.getByTestId("versions-publish").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Published." })).toBeVisible();

  // Someone else clones, changes the heading, and publishes.
  const branch = git(dir, "branch", "--show-current");
  execFileSync("git", ["clone", "--branch", branch, remote, other], { stdio: "ignore" });
  const identity = ["-c", "user.name=Other Person", "-c", "user.email=other@example.test"];
  const theirs = path.join(other, "pages", "index.page.html");
  const change = (from: RegExp, to: string, message: string) => {
    writeFileSync(theirs, readFileSync(theirs, "utf8").replace(from, to));
    git(other, ...identity, "commit", "-am", message);
    git(other, "push", "origin", branch);
  };
  change(/(<h1[^>]*>)[^<]*/, "$1Changed elsewhere", "Rename the heading");

  await page.getByTestId("versions-pull").click();
  await expect(frame.locator("h1")).toHaveText("Changed elsewhere");
  await expect(page.getByTestId("version").first()).toContainText("Rename the heading");

  // Now both sides change the same line.
  change(/(<h1[^>]*>)[^<]*/, "$1Theirs", "Theirs");
  const heading = frame.locator("h1");
  await heading.dblclick();
  await page.keyboard.type("Ours");
  await page.keyboard.press("Control+Enter");
  await expect(heading).toHaveText("Ours");
  await settled(page);
  await page.getByTestId("save-version").click();
  await page.getByTestId("version-save").click();
  await expect(page.getByTestId("save-version")).toBeDisabled();

  const saveVersion = async () => {
    await settled(page);
    await page.getByTestId("save-version").click();
    await page.getByTestId("version-save").click();
    await expect(page.getByTestId("save-version")).toBeDisabled();
  };
  const parents = () => git(dir, "rev-list", "--parents", "-1", "HEAD").split(" ").length - 1;
  const bytesBefore = readFileSync(pageFile());
  const headBefore = git(dir, "rev-parse", "HEAD");

  await page.getByTestId("versions-pull").click();
  const conflicts = page.getByTestId("versions-conflicts");
  await expect(conflicts).toBeVisible();
  await expect(conflicts).toContainText("Nothing was changed");
  await expect(page.getByTestId("versions-conflict-files")).toHaveText("pages/index.page.html");
  await expect(page.getByTestId("versions-keep-mine")).toBeEnabled();
  await expect(page.getByTestId("versions-take-theirs")).toBeEnabled();
  await page.screenshot({ path: path.join(shots, "versions-conflict.png") });

  // Nothing moved: the same bytes in the page file, no merge left open, the same canvas.
  const untouched = () => {
    expect(readFileSync(pageFile()).equals(bytesBefore)).toBe(true);
    expect(pageHtml()).not.toContain("<<<<<<<");
    expect(existsSync(path.join(dir, ".git", "MERGE_HEAD"))).toBe(false);
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(git(dir, "rev-parse", "HEAD")).toBe(headBefore);
    // Nothing of ours is lost: the saved version is still the branch's last commit.
    expect(git(dir, "log", "-1", "--format=%an")).toBe("Test Author");
  };
  untouched();
  // Longer than the Engine's file scan: nothing arrives late either.
  await page.waitForTimeout(2500);
  untouched();
  await expect(heading).toHaveText("Ours");
  await expect(frame.locator("body")).not.toContainText("<<<<<<<");
  await expect(frame.locator("body")).not.toContainText("Theirs");

  // "Not now" leaves it; pulling again shows the same conflict.
  await page.getByTestId("versions-conflict-later").click();
  await expect(conflicts).toHaveCount(0);
  untouched();
  await page.getByTestId("versions-pull").click();
  await expect(conflicts).toBeVisible();

  // Choosing a side asks once, and can be backed out of.
  await page.getByTestId("versions-take-theirs").click();
  await expect(page.getByTestId("versions-conflict-confirm-text")).toContainText(
    "Take the published version",
  );
  await page.screenshot({ path: path.join(shots, "versions-conflict-confirm.png") });
  await page.getByTestId("versions-conflict-back").click();
  untouched();

  // Keep mine: one merge commit, our heading, a clean folder.
  await page.getByTestId("versions-keep-mine").click();
  await page.getByTestId("versions-conflict-confirm").click();
  await expect(
    page.getByTestId("toast").filter({ hasText: /Your version was kept/ }),
  ).toBeVisible();
  await expect(conflicts).toHaveCount(0);
  await expect(heading).toHaveText("Ours");
  expect(parents()).toBe(2);
  expect(git(dir, "status", "--porcelain")).toBe("");
  expect(pageHtml()).toContain("Ours");
  expect(pageHtml()).not.toContain("<<<<<<<");
  await expect(page.getByTestId("version").first()).toContainText("keeping this version");

  // They publish again without having seen ours: the same clash. This time take theirs.
  change(/(<h1[^>]*>)[^<]*/, "$1Theirs again", "Theirs again");
  await page.getByTestId("versions-pull").click();
  await expect(conflicts).toBeVisible();
  await page.getByTestId("versions-take-theirs").click();
  await page.getByTestId("versions-conflict-confirm").click();
  await expect(
    page.getByTestId("toast").filter({ hasText: /published version was taken/ }),
  ).toBeVisible();
  await expect(conflicts).toHaveCount(0);
  await expect(heading).toHaveText("Theirs again");
  expect(parents()).toBe(2);
  expect(git(dir, "status", "--porcelain")).toBe("");
  expect(pageHtml()).toContain("Theirs again");
  expect(pageHtml()).not.toContain("<<<<<<<");
  // Ours is not gone: it is the version before the merge.
  expect(git(dir, "show", "HEAD^1:pages/index.page.html")).toContain("Ours");

  // Settled, so it publishes.
  await page.getByTestId("versions-publish").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Published." })).toBeVisible();

  // With changes not yet saved as a version, a pull is refused in words and moves nothing.
  git(other, "pull", "--quiet", "origin", branch);
  change(/(<h1[^>]*>)[^<]*/, "$1Theirs once more", "Theirs once more");
  await heading.dblclick();
  await page.keyboard.type("Unsaved");
  await page.keyboard.press("Control+Enter");
  await expect(heading).toHaveText("Unsaved");
  await settled(page);
  await expect.poll(() => pageHtml(), { timeout: 15_000 }).toContain("Unsaved");
  const unsaved = readFileSync(pageFile());
  await page.getByTestId("versions-pull").click();
  await expect(
    page.getByTestId("toast").filter({ hasText: /save your changes as a version before pulling/ }),
  ).toBeVisible();
  await expect(conflicts).toHaveCount(0);
  await expect(heading).toHaveText("Unsaved");
  expect(readFileSync(pageFile()).equals(unsaved)).toBe(true);
  // Saved, the pull goes ahead and shows the clash again.
  await saveVersion();
  await page.getByTestId("versions-pull").click();
  await expect(conflicts).toBeVisible();
  await expect(heading).toHaveText("Unsaved");
});

test("a multi-line edit is written to the page file as <br>, inline children kept", async ({
  page,
}) => {
  const frame = canvas(page);
  const paragraph = frame.locator("p").first();
  const id = await paragraph.getAttribute("data-n");

  await paragraph.dblclick();
  await page.keyboard.type("First line");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second line");
  await frame.locator("h1").click();
  await settled(page);
  await expect
    .poll(() => pageHtml(), { timeout: 15_000 })
    .toMatch(new RegExp(`<p data-n="${id}">First line<br[^>]*>Second line</p>`));

  // A paragraph with a link in it, written by hand: editing the words keeps the link.
  writeFileSync(
    pageFile(),
    pageHtml().replace(
      /<p data-n="[^"]+">[\s\S]*?<\/p>/,
      '<p data-n="mixedpara1">Read <a href="/docs" data-n="mixedlink1">the docs</a> first.</p>',
    ),
  );
  const mixed = frame.locator('[data-n="mixedpara1"]');
  await expect(mixed).toHaveText("Read the docs first.", { timeout: 15_000 });
  // Well to the right: the heading's toolbar sits over the start of the line.
  await mixed.dblclick({ position: { x: 700, y: 6 } });
  await expect(mixed).toHaveAttribute("contenteditable", "true");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Then build.");
  await page.keyboard.press("Control+Enter");
  await expect(mixed).not.toHaveAttribute("contenteditable", /.*/);
  await settled(page);
  await expect
    .poll(() => pageHtml().replace(/\s+/g, " "), { timeout: 15_000 })
    .toMatch(
      /<p data-n="mixedpara1">Read <a data-n="mixedlink1" href="\/docs">the docs<\/a> first\.<br[^>]*>Then build\.<\/p>/,
    );
  await expect(mixed.locator("a")).toHaveAttribute("href", "/docs");
});

test("comments: hidden by default, shown with the toggle, deletable", async ({ page }) => {
  writeFileSync(
    pageFile(),
    pageHtml().replace(/(<main[^>]*>)/, "$1\n    <!-- Hero copy: keep it under ten words -->"),
  );
  const layers = page.getByTestId("layers-panel");
  const comment = layers.locator('[data-testid="layer-row"][data-kind="comment"]');
  const toggle = page.getByTestId("layers-comments");

  await expect(page.getByTestId("layers-hidden-comments")).toContainText("1", { timeout: 15_000 });
  await expect(comment).toHaveCount(0);

  await toggle.click();
  await expect(comment).toHaveCount(1);
  await expect(comment).toContainText("Hero copy: keep it under ten words");
  await expect(page.getByTestId("layers-hidden-comments")).toHaveText("");
  // Dimmed, so it does not read as something on the page.
  const plain = layers.locator('[data-testid="layer-row"][data-kind="element"]').first();
  expect(await computedStyle(comment, "color")).not.toBe(await computedStyle(plain, "color"));
  expect(await computedStyle(comment, "font-style")).toBe("italic");

  // The choice is remembered.
  await page.reload();
  await expect(comment).toHaveCount(1);

  await comment.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(comment).toHaveCount(0);
  await settled(page);
  await expect.poll(() => pageHtml(), { timeout: 15_000 }).not.toContain("Hero copy");

  await page.getByTestId("undo").click();
  await expect(comment).toHaveCount(1);
  await toggle.click();
  await expect(comment).toHaveCount(0);
  await expect(page.getByTestId("layers-hidden-comments")).toContainText("1");
});

test("library with an Engine: items are files in the site, hidden built-ins are a setting", async ({
  page,
}) => {
  const dir = site?.dir ?? "";
  const frame = canvas(page);
  const heading = frame.locator("h1");

  // A Mobile-only rule on the heading, then into the library.
  await heading.click();
  await page.getByRole("radio", { name: /Mobile/ }).click();
  await page.getByTestId("css-new-property").fill("letter-spacing");
  await page.getByTestId("css-new-value").fill("4px");
  await page.getByTestId("css-add").click();
  await settled(page);
  await page.getByRole("radio", { name: /Desktop/ }).click();
  await page.getByTestId("tb-more").click();
  await page.getByRole("menuitem", { name: /library/i }).click();
  await page.getByTestId("library-name").fill("Site title");
  await page.getByTestId("library-category").fill("Headings");
  await page.getByTestId("library-save").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Site title" })).toBeVisible();

  const folder = path.join(dir, "library");
  await expect.poll(() => (existsSync(folder) ? readdirSync(folder).length : 0)).toBe(1);
  const stored = readFileSync(path.join(folder, readdirSync(folder)[0] ?? ""), "utf8");
  expect(stored).toContain("Site title");
  expect(stored).toContain("letter-spacing");

  // A new session reads it back from the Engine.
  await page.reload();
  await expect(frame.locator("body[data-n]")).toBeVisible();
  await page.getByRole("tab", { name: "My library" }).click();
  const tile = page.locator('[data-testid^="tile-mine-"]');
  await expect(tile).toContainText("Site title");

  const paragraph = frame.locator("p").first();
  const box = (await paragraph.boundingBox())!;
  await drag(page, await centerOf(page.locator('[data-testid^="add-mine-"]')), {
    x: box.x + 30,
    y: box.y + box.height - 3,
  });
  await expect(frame.locator("h1")).toHaveCount(2);
  await settled(page);
  await page.getByRole("radio", { name: /Mobile/ }).click();
  await expect.poll(() => computedStyle(frame.locator("h1").last(), "letter-spacing")).toBe("4px");
  await page.getByRole("radio", { name: /Desktop/ }).click();

  // Hide a built-in: it is the site's setting, so it holds for a new session too.
  await page.getByRole("tab", { name: "Elements" }).click();
  await page.getByTestId("tile-divider").hover();
  await page.getByTestId("more-divider").click();
  await page.getByRole("menuitem", { name: "Hide from this site" }).click();
  await expect(page.getByTestId("tile-divider")).toHaveCount(0);
  await page.reload();
  await expect(frame.locator("body[data-n]")).toBeVisible();
  await expect(page.getByTestId("add-show-hidden")).toBeVisible();
  await expect(page.getByTestId("tile-divider")).toHaveCount(0);
  await page.getByTestId("add-restore").click();
  await expect(page.getByTestId("tile-divider")).toBeVisible();

  // Delete the item: its file goes too.
  await page.getByRole("tab", { name: "My library" }).click();
  await page.locator('[data-testid^="more-mine-"]').click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page.getByTestId("library-delete-confirm").click();
  await expect(tile).toHaveCount(0);
  await expect.poll(() => readdirSync(folder).length).toBe(0);
});

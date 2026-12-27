import { expect, type Page, test } from "@playwright/test";
import { canvas, centerOf, drag, openStudio, settled } from "./helpers.ts";

const SHOTS = "e2e/editor/screenshots/content";
const view = (page: Page, name: "Design" | "Content") =>
  page.getByRole("radio", { name, exact: true }).click();
const field = (page: Page, name: string) => page.getByTestId(`field-${name}`);
const menu = async (page: Page, trigger: string, item: string) => {
  await page.getByTestId(trigger).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

async function makePosts(page: Page, titles: string[]) {
  await view(page, "Content");
  await page.getByTestId("collection-preset-posts").click();
  await page.getByTestId("collection-create-confirm").click();
  for (const title of titles) {
    await page.getByTestId("entry-new").click();
    await field(page, "title").fill(title);
    await field(page, "title").press("Enter");
    await page.getByTestId("entry-editor").getByRole("radio", { name: "Published" }).click();
  }
  await settled(page);
}

test.beforeEach(async ({ page }) => {
  await openStudio(page, { fresh: true });
});

test("content: a collection, its entries, their page, and editing one on the canvas", async ({
  page,
}) => {
  await view(page, "Content");
  await expect(page.getByTestId("content-start")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/start.png` });
  await makePosts(page, ["First post", "Second post"]);
  // The address took the title while it was a draft, and stays now that it is published.
  await expect(page.getByTestId("entry-slug")).toHaveValue("second-post");
  await field(page, "excerpt").fill("What it is about.");
  await field(page, "date").fill("2026-02-03");
  await field(page, "body").fill("Some words");
  await field(page, "body").selectText();
  await page.getByTestId("md-bold").click();
  await expect(field(page, "body")).toHaveValue("**Some words**");
  await page.getByRole("radio", { name: "Preview", exact: true }).click();
  await expect(page.getByTestId("md-preview").locator("strong")).toHaveText("Some words");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/entry.png` });

  // Delete over the Content screen is about text, never about what the canvas had selected.
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("entry-editor")).toBeVisible();

  // Its page shows it, drawn from the design made with the collection.
  await page.getByTestId("entry-show").click();
  await expect(page.getByTestId("content-view")).toHaveCount(0);
  await expect(page.getByTestId("entry-banner")).toContainText("every Post");
  await expect(page.getByTestId("page-select")).toContainText("Every Post");
  await expect(canvas(page).locator("h1")).toHaveText("Second post");
  await expect(canvas(page).locator("article strong")).toHaveText("Some words");
  await page.screenshot({ path: `${SHOTS}/page.png` });

  // Typing on the page writes to the post, not to the design.
  await canvas(page).locator("h1").dblclick();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Renamed post");
  await page.getByTestId("edit-done").click();
  await settled(page);
  await expect(canvas(page).locator("h1")).toHaveText("Renamed post");
  await page.getByTestId("entry-banner-pick").click();
  await page.getByRole("option", { name: "First post" }).click();
  await expect(canvas(page).locator("h1")).toHaveText("First post");

  await page.getByTestId("entry-banner-edit").click();
  await expect(field(page, "title")).toHaveValue("First post");
  await expect(page.getByTestId("entry-list")).toContainText("Renamed post");
});

test("content: a list dragged onto the page, one design for every entry", async ({ page }) => {
  await makePosts(page, ["Alpha", "Beta", "Gamma"]);
  await view(page, "Design");
  await page.getByRole("tab", { name: "Add" }).click();
  await page.getByTestId("add-panel-search").fill("List of Posts");
  const tile = page.getByTestId("add-content-list-posts");
  await expect(tile).toBeVisible();
  const target = canvas(page).locator("body > *").first();
  await drag(page, await centerOf(tile), await centerOf(target));
  await settled(page);
  const cards = canvas(page).locator("[data-entry]:is(a, article)");
  await expect(cards).toHaveCount(3);
  await expect(cards.locator("h3")).toHaveText(["Alpha", "Beta", "Gamma"]);

  // Any copy selects the design, and a change there shows on all of them.
  await cards.nth(2).locator("h3").click();
  await expect(page.getByTestId("bind-text")).toContainText("Title");
  await page.screenshot({ path: `${SHOTS}/list.png` });
  await page.getByTestId("bind-text").click();
  await page.getByRole("option", { name: "Written here" }).click();
  await settled(page);
  await expect(cards.locator("h3")).toHaveText(["Title", "Title", "Title"]);
  await page.getByTestId("undo").click();
  await settled(page);
  await expect(cards.locator("h3")).toHaveText(["Alpha", "Beta", "Gamma"]);
});

test("content: fields are added, renamed and removed, and undo brings a collection back", async ({
  page,
}) => {
  await makePosts(page, ["Only"]);
  await page.getByTestId("collection-fields").click();
  await page.getByTestId("field-add").click();
  await page.getByTestId("field-label").fill("Reading time");
  await expect(page.getByTestId("field-name")).toHaveAttribute("placeholder", "readingTime");
  await page.getByTestId("field-type").click();
  await page.getByRole("option", { name: "Number", exact: true }).click();
  await page.getByTestId("field-save").click();
  await expect(page.getByTestId("field-row-readingTime")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/fields.png` });
  await page.getByTestId("fields-done").click();
  await field(page, "readingTime").fill("7");
  await field(page, "readingTime").press("Enter");
  await settled(page);

  await menu(page, "collection-menu", "Delete collection");
  await page.getByTestId("collection-delete-confirm").click();
  await settled(page);
  await expect(page.getByTestId("content-start")).toBeVisible();
  await page.getByTestId("undo").click();
  await settled(page);
  await page.getByTestId("entry-only").click();
  await expect(field(page, "readingTime")).toHaveValue("7");
});

test("a blog: posts, their author and tags, and the pages of those", async ({ page }) => {
  test.setTimeout(60_000);
  await view(page, "Content");
  await page.getByTestId("collection-preset-blog").click();
  await page.getByTestId("collection-create-confirm").click();
  await expect(page.getByTestId("collection-title")).toHaveText("Blog");

  const make = async (collection: string, main: string, value: string) => {
    await page.getByTestId(`collection-${collection}`).click();
    await page.getByTestId("entry-new").click();
    await field(page, main).fill(value);
    await field(page, main).press("Enter");
    await page.getByTestId("entry-editor").getByRole("radio", { name: "Published" }).click();
    await settled(page);
  };
  await make("authors", "name", "Ada");
  await make("tags", "name", "News");
  await make("tags", "name", "Tips");
  await make("blog", "title", "Without anybody");
  await make("blog", "title", "Hello from Ada");
  await field(page, "author").click();
  await page.getByRole("option", { name: "Ada" }).click();
  await field(page, "tags").getByRole("button", { name: "News" }).click();
  await settled(page);

  await page.getByTestId("entry-show").click();
  const drawn = canvas(page);
  await expect(drawn.locator("h1")).toHaveText("Hello from Ada");
  await expect(drawn.getByText("By Ada")).toBeVisible();
  // Of the two tags there are, the one this post has.
  await expect(drawn.locator("nav a")).toHaveText(["News"]);
  await page.screenshot({ path: `${SHOTS}/blog-post.png` });

  await view(page, "Content");
  await page.getByTestId("collection-authors").click();
  await page.getByTestId("entry-ada").click();
  await page.getByTestId("entry-show").click();
  await expect(drawn.locator("h1")).toHaveText("Ada");
  await expect(drawn.locator("section h3")).toHaveText(["Hello from Ada"]);
  await expect(drawn.getByText("{entry")).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/blog-author.png` });

  // The list says why, in words, where a person can change it.
  await drawn.locator("section h3").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("bind-filter-entry")).toContainText("This Author");
});

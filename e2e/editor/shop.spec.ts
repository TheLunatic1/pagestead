import { expect, test } from "@playwright/test";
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

const order = {
  id: "o1",
  number: 1001,
  status: "paid",
  method: "card",
  paid: true,
  email: "bo@example.com",
  name: "Bo B.",
  address: { line1: "1 Road", line2: "", postcode: "123", city: "Town", region: "", country: "US" },
  note: "",
  items: [{ title: "A mug", variant: "", quantity: 2, price: 1250, digital: false }],
  currency: "USD",
  shipping: 500,
  shippingName: "Post",
  tax: 0,
  discount: 0,
  total: 3000,
  refunded: 0,
  tracking: "",
  at: "2026-01-01T00:00:00Z",
};

test("a store is opened in one go, and its orders are looked after", async ({ page }) => {
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-shop").click();
  await page.getByTestId("shop-start").click();
  await expect(page.getByTestId("collection-products")).toBeVisible();

  const shop = await page.context().newPage();
  await shop.goto(new URL("/shop", site.url).href);
  await expect(shop.getByRole("heading", { level: 1 })).toHaveText("Shop");
  await expect(shop.getByText("$12.50")).toBeVisible();
  await shop.screenshot({ path: "test-results/canvas-shots/shop-page.png", fullPage: true });
  await shop.getByRole("link", { name: /A shirt/ }).click();
  await expect(shop.getByRole("combobox")).toContainText("M");
  await shop.screenshot({ path: "test-results/canvas-shots/shop-product.png", fullPage: true });
  await shop.goto(new URL("/cart", site.url).href);
  await expect(shop.getByText("Your cart is empty.")).toBeVisible();
  await shop.close();

  const asked: string[] = [];
  let now = order;
  await page.route("**/_api/store**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") asked.push(`${path} ${request.postData()}`);
    if (path.endsWith("/refund")) now = { ...now, refunded: 1000 };
    if (path.endsWith("/sent")) now = { ...now, status: "sent", tracking: "T1" };
    if (request.method() === "POST") return route.fulfill({ json: now });
    if (path.endsWith("/orders")) return route.fulfill({ json: { orders: [now], more: false } });
    return route.fulfill({
      json: {
        on: true,
        payment: { card: true, test: true, webhook: false, fixed: false },
        summary: {
          days: 30,
          count: 1,
          toSend: 1,
          toPay: 0,
          totals: [{ currency: "USD", amount: 3000 }],
        },
        products: [
          {
            id: "p1",
            title: "A mug",
            digital: false,
            files: [],
            stock: [{ variant: "", count: 4 }],
          },
          {
            id: "p2",
            title: "A guide",
            digital: true,
            files: [],
            stock: [{ variant: "", count: null }],
          },
        ],
        webhook: "https://shop.example/_store/stripe",
      },
    });
  });
  await page.getByTestId("content-shop").click();
  const dialog = page.getByTestId("shop-dialog");
  await expect(dialog.getByTestId("shop-summary")).toContainText("$30.00 · 1 to send");
  await dialog.getByTestId("shop-order").click();
  await dialog.getByTestId("shop-sent").click();
  await expect(dialog.getByTestId("shop-status")).toHaveText("Sent");
  await dialog.getByTestId("shop-refund").click();
  await dialog.getByTestId("shop-refund-amount").locator("visible=true").fill("10");
  await page.screenshot({ path: "test-results/canvas-shots/shop-order.png" });
  await dialog.getByTestId("shop-refund-confirm").click();
  await expect(dialog).toContainText("$10.00");
  expect(asked.at(-1)).toContain('"amount":1000');
  await dialog.getByRole("button", { name: "All orders" }).click();
  await dialog.getByRole("tab", { name: "Stock and files" }).click();
  await expect(dialog.getByTestId("shop-product")).toHaveCount(2);
  await page.screenshot({ path: "test-results/canvas-shots/shop-stock.png" });
  await dialog.getByRole("tab", { name: "How it sells" }).click();
  await dialog.getByTestId("shop-ship-add").click();
  await expect(dialog.getByRole("textbox", { name: "Free from" })).toBeVisible();
  await page.screenshot({ path: "test-results/canvas-shots/shop-settings.png" });
});

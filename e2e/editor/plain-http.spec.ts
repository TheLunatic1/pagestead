import { expect, test } from "@playwright/test";

/** What a browser takes away on `http://` addresses other than localhost. */
test("the Studio opens and copies on an address without https", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Crypto.prototype, "randomUUID", { value: undefined, writable: true });
    Object.defineProperty(Navigator.prototype, "clipboard", {
      value: undefined,
      configurable: true,
    });
  });
  await page.goto("/");
  await expect(
    page.getByTestId("save-version").or(page.getByText("Save version")).first(),
  ).toBeVisible();
  expect(await page.evaluate(() => crypto.randomUUID())).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  const copied = page.evaluate(
    () =>
      new Promise<string>((resolve) =>
        document.addEventListener("copy", () => resolve(getSelection()!.toString()), {
          once: true,
        }),
      ),
  );
  await page.evaluate(() =>
    document.addEventListener("click", () => navigator.clipboard.writeText("an address"), {
      once: true,
    }),
  );
  await page.getByText("Save version").first().click();
  expect(await copied).toBe("an address");
});

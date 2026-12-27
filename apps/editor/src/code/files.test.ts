import { expect, test } from "vitest";
import { groupOf, newFile } from "./files.ts";

test("a name somebody types becomes a file in the right place", () => {
  expect(newFile("components", "price slider").path).toBe("code/components/PriceSlider.tsx");
  expect(newFile("components", "Card.tsx").path).toBe("code/components/Card.tsx");
  expect(newFile("components", "3d hero").path).toBe("code/components/DHero.tsx");
  expect(newFile("functions", "/api/orders/[id]").path).toBe("code/functions/orders/[id].ts");
  expect(newFile("functions", "contact form.ts").path).toBe("code/functions/contact-form.ts");
  expect(newFile("other", "code/lib/a.ts").path).toBe("code/lib/a.ts");
});

test("files are grouped by what they are", () => {
  expect(groupOf("code/components/Card.tsx")).toBe("components");
  expect(groupOf("code/components/card.css")).toBe("other");
  expect(groupOf("code/functions/a.ts")).toBe("functions");
});

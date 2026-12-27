import { describe, expect, it } from "vitest";
import { isSafeValue } from "./value.ts";

describe("unquoted url values", () => {
  it("refuses forms that tokenize as a bad url", () => {
    for (const value of ["url((\\{) ", "url(a(b)", "url(a b)", "url(a'b)", "\\{url({)"])
      expect(isSafeValue(value), value).toBe(false);
  });

  it("accepts ordinary unquoted urls", () => {
    for (const value of ["url( img.png )", "url(a\\(b.png)", "url(data:image/png;base64,AAA=)"])
      expect(isSafeValue(value), value).toBe(true);
  });
});

// @vitest-environment happy-dom
import { emptyDocument } from "@pagestead/schema";
import { afterEach, describe, expect, it } from "vitest";
import { CANVAS_CSS } from "./styles.ts";
import { beginEdit, EDITING_ATTR, endEdit } from "./text-edit.ts";

/** Whether any rule of the editing surface's own sheet selects `element`. */
function styledByCanvas(element: Element): boolean {
  const selectors = [...CANVAS_CSS.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1]!.trim());
  expect(selectors.length).toBeGreaterThan(0);
  return selectors.some((selector) => element.matches(selector));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("text editing in place", () => {
  it("styles only the element the canvas opened, never the page's own contenteditable", () => {
    document.body.innerHTML =
      '<div id="own" contenteditable="true">the page made this editable</div>' +
      '<p id="p" data-n="p">text <img id="img"><span id="chip" contenteditable="true">x</span></p>';
    const own = document.querySelector<HTMLElement>("#own")!;
    const paragraph = document.querySelector<HTMLElement>("#p")!;
    const image = document.querySelector<HTMLElement>("#img")!;
    const chip = document.querySelector<HTMLElement>("#chip")!;
    expect(styledByCanvas(own)).toBe(false);

    const edit = beginEdit(emptyDocument(), "p", paragraph, "single");
    expect(paragraph.getAttribute("contenteditable")).toBe("true");
    expect(paragraph.hasAttribute(EDITING_ATTR)).toBe(true);
    expect(styledByCanvas(paragraph)).toBe(true);
    // The caret is kept out of what is not text.
    expect(image.getAttribute("contenteditable")).toBe("false");
    expect(chip.getAttribute("contenteditable")).toBe("false");
    for (const other of [own, image, chip]) expect(styledByCanvas(other)).toBe(false);

    endEdit(edit);
    expect(paragraph.hasAttribute("contenteditable")).toBe(false);
    expect(paragraph.hasAttribute(EDITING_ATTR)).toBe(false);
    expect(image.hasAttribute("contenteditable")).toBe(false);
    for (const element of [own, paragraph, image, chip])
      expect(styledByCanvas(element)).toBe(false);
  });

  it("gives back the contenteditable a page element had before it was edited", () => {
    document.body.innerHTML =
      '<div id="own" data-n="own" contenteditable="plaintext-only">mine <b id="b" contenteditable="true">b</b></div>';
    const own = document.querySelector<HTMLElement>("#own")!;
    const bold = document.querySelector<HTMLElement>("#b")!;
    const edit = beginEdit(emptyDocument(), "own", own, "multi");
    expect(own.getAttribute("contenteditable")).toBe("true");
    expect(styledByCanvas(own)).toBe(true);
    endEdit(edit);
    expect(own.getAttribute("contenteditable")).toBe("plaintext-only");
    expect(bold.getAttribute("contenteditable")).toBe("true");
    expect(styledByCanvas(own)).toBe(false);
  });
});

import { emptyDocument, type StyleDecl, styleDeclId } from "@pagestead/schema";
import { expect, test } from "vitest";
import { compileCss } from "./compile.ts";
import { compileMotion, motionOf } from "./motion.ts";

function withName(value: string) {
  const doc = emptyDocument();
  doc.styleSources.c = { id: "c", kind: "class", name: "card" };
  const decl: StyleDecl = {
    id: styleDeclId("c", "base", "", "animation-name"),
    sourceId: "c",
    breakpointId: "base",
    state: "",
    property: "animation-name",
    value,
  };
  doc.styles[decl.id] = decl;
  return doc;
}

test("a published page has the keyframes it uses and no others", () => {
  const css = compileCss(withName("cms-up"), { mode: "publish" });
  expect(css).toContain("@keyframes cms-up");
  expect(css).toContain("translate: 0 32px");
  expect(css).not.toContain("cms-fade");
  expect(compileMotion(withName("mine"))).toBe("");
  expect(compileMotion(emptyDocument())).toBe("");
});

test("nothing moves for people who ask for less motion, nor on the canvas", () => {
  expect(compileMotion(withName("cms-spin"))).toMatch(
    /^@media \(prefers-reduced-motion: no-preference\)/,
  );
  expect(compileCss(withName("cms-spin"), { mode: "canvas" })).not.toContain("@keyframes");
});

test("minified keyframes keep the spaces that mean something", () => {
  expect(compileMotion(withName("cms-up"), true)).toBe(
    "@media (prefers-reduced-motion:no-preference){@keyframes cms-up{0%{opacity:0;translate:0 32px}}}",
  );
});

test("only the movements of the list are recognised", () => {
  expect(motionOf("cms-up")).toBe("up");
  expect(motionOf("cms-constructor")).toBeNull();
  expect(motionOf(undefined)).toBeNull();
});

test("a page transition is in the published sheet only, and only when it is chosen", () => {
  const doc = emptyDocument();
  const site = doc.site.site!;
  doc.site.site = { ...site, settings: { ...site.settings, pageTransition: "slide" } };
  const css = compileMotion(doc, true);
  expect(css).toContain("@view-transition{navigation:auto}");
  expect(css).toContain(
    "::view-transition-new(root){animation:260ms ease-out 80ms both cms-page-in}",
  );
  expect(css).toMatch(/^@media \(prefers-reduced-motion:no-preference\)/);
  expect(compileCss(doc, { mode: "canvas" })).not.toContain("view-transition");
  doc.site.site = { ...site, settings: { ...site.settings, pageTransition: "toString" } };
  expect(compileMotion(doc)).toBe("");
});

import { formsUrl, siteForm, siteForms } from "@pagestead/doc";
import { type Document, emptyDocument } from "@pagestead/schema";
import { beforeEach, expect, test } from "vitest";
import { createRegistry } from "./index.ts";

const registry = createRegistry();
let doc: Document;
let body: string;
const run = <T = Record<string, string>>(name: string, input: unknown): T => {
  const permissions = new Set(["design.write", "content.write", "admin"] as const);
  const out = registry.execute(name, input, {
    doc,
    actor: { kind: "user", id: "u" },
    permissions,
  });
  doc = out.doc;
  return out.result as T;
};
const form = (props: Record<string, unknown>, ...children: unknown[]) =>
  run("node.insert", { parentId: body, node: { tag: "form", props, children } }).id!;
const input = (props: Record<string, unknown>) => ({ tag: "input", props });
const label = (text: string, ...children: unknown[]) => ({
  tag: "label",
  children: [{ kind: "text", text }, ...children],
});

beforeEach(() => {
  doc = emptyDocument();
  body = run("page.create", { path: "/contact", title: "Contact" }).rootNodeId!;
});

test("a form that does not say where it goes is one of the site's, with its fields by name", () => {
  const id = form(
    {},
    label("Your email", input({ type: "email", name: "email", required: true })),
    { tag: "textarea", props: { name: "message", placeholder: "Tell us more" } },
    label("Yes", input({ type: "radio", name: "come", value: "yes" })),
    label("No", input({ type: "radio", name: "come", value: "no" })),
    input({ type: "submit", value: "Send" }),
  );
  const found = siteForm(doc, id)!;
  expect(found.name).toBe("Contact");
  expect(found.fields).toEqual([
    { name: "email", label: "Your email", type: "email", required: true },
    { name: "message", label: "Tell us more", type: "textarea", required: false },
    { name: "come", label: "Yes", type: "radio", required: false },
  ]);
  expect(siteForms(doc).map((each) => each.id)).toEqual([id]);
});

test("a form that goes elsewhere, searches, signs in or takes files is left alone", () => {
  form({ action: "https://example.com/subscribe" });
  form({ method: "GET" }, input({ name: "q" }));
  form({ role: "search" }, input({ name: "q" }));
  form({}, input({ type: "password", name: "password" }));
  form({}, input({ type: "file", name: "cv" }));
  expect(siteForms(doc)).toEqual([]);
});

test("a form is set up one thing at a time, and forgets what is cleared", () => {
  const id = form({}, input({ name: "email" }));
  run("form.update", { id, name: " Write to us ", notify: ["a@example.com", "a@example.com"] });
  run("form.update", { id, success: "/thanks" });
  expect(siteForm(doc, id)!.settings).toEqual({
    name: "Write to us",
    notify: ["a@example.com"],
    success: "/thanks",
  });
  expect(() => run("form.update", { id, notify: ["not an address"] })).toThrow(/not an email/);
  expect(() => run("form.update", { id, success: "https://evil.example" })).toThrow(/path/);
  expect(() => run("form.update", { id, success: "//evil.example" })).toThrow(/path/);
  expect(() => run("form.update", { id: body, name: "x" })).toThrow(/not a form/);
  run("form.update", { id, name: null, notify: null, success: null });
  expect(Object.hasOwn(doc.site.site!.settings, "forms")).toBe(false);
});

test("settings of a form that is gone go with the next change", () => {
  const first = form({}, input({ name: "a" }));
  const second = form({}, input({ name: "b" }));
  run("form.update", { id: first, name: "First" });
  run("node.remove", { id: first });
  run("form.update", { id: second, name: "Second" });
  expect(doc.site.site!.settings.forms).toEqual({ [second]: { name: "Second" } });
});

test("only a web address is a server for messages", () => {
  run("site.update", { set: { formsUrl: "https://studio.example.com/" } });
  expect(formsUrl(doc)).toBe("https://studio.example.com");
  run("site.update", { set: { formsUrl: "javascript:alert(1)" } });
  expect(formsUrl(doc)).toBe("");
});

import {
  MEMBER_ATTRIBUTE,
  MEMBER_MESSAGE_ATTRIBUTE,
  MEMBER_PATH,
  SHOW_ATTRIBUTE,
} from "@pagestead/doc";
import { type DefaultTreeAdapterTypes, defaultTreeAdapter, parse, serialize } from "parse5";
import type { Member } from "./members.ts";

/**
 * What is different on a page for each visitor. A page is rendered once for everybody; the
 * few that say so with an attribute are finished here for the request, without a script.
 */

export type Element = DefaultTreeAdapterTypes.Element;
export type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;

export const attr = (element: Element, name: string) =>
  element.attrs.find((each) => each.name === name)?.value;

export function setAttr(element: Element, name: string, value: string | undefined): void {
  element.attrs = element.attrs.filter((each) => each.name !== name);
  if (value !== undefined) element.attrs.push({ name, value });
}

export function* elements(node: ParentNode): Generator<Element> {
  for (const child of [...node.childNodes]) {
    if (!("tagName" in child)) continue;
    yield child;
    // Taken out while it was looked at: there is nothing in it to finish.
    if (child.parentNode) yield* elements(child);
  }
}

export const detach = (node: ChildNode) => defaultTreeAdapter.detachNode(node);

export function setText(element: Element, text: string): void {
  for (const child of [...element.childNodes]) detach(child);
  if (text) defaultTreeAdapter.insertText(element, text);
}

/** A copy that shares no id with what it was made from. */
export function clone(element: Element): Element {
  const copy = defaultTreeAdapter.createElement(
    element.tagName,
    element.namespaceURI,
    element.attrs.filter(({ name }) => name !== "id").map((each) => ({ ...each })),
  );
  for (const child of element.childNodes)
    if ("tagName" in child) defaultTreeAdapter.appendChild(copy, clone(child));
    else if (child.nodeName === "#text")
      defaultTreeAdapter.insertText(copy, (child as DefaultTreeAdapterTypes.TextNode).value);
  return copy;
}

const PERSONAL = new RegExp(
  `\\s(?:${SHOW_ATTRIBUTE}|${MEMBER_ATTRIBUTE}|${MEMBER_MESSAGE_ATTRIBUTE})[=\\s>]|"${MEMBER_PATH}`,
);

/** Whether a page has anything on it that depends on who asks. */
export const isPersonal = (html: string): boolean => PERSONAL.test(html);

const shows = (value: string, member: Member | undefined) => {
  if (value === "visitors") return member === undefined;
  if (value.startsWith("group:")) return member?.groups.includes(value.slice(6)) === true;
  return member !== undefined;
};

export interface Visitor {
  member?: Member | undefined;
  /** What the form for members has to say. */
  message?: string | undefined;
  /** Where to go once signed in. */
  to?: string | undefined;
}

export function finishForMember(page: DefaultTreeAdapterTypes.Document, visitor: Visitor): void {
  const { member, message } = visitor;
  let told = false;
  const forms: Element[] = [];
  for (const element of elements(page)) {
    const show = attr(element, SHOW_ATTRIBUTE);
    if (show !== undefined) {
      if (!shows(show, member)) {
        detach(element);
        continue;
      }
      setAttr(element, SHOW_ATTRIBUTE, undefined);
    }
    const field = attr(element, MEMBER_ATTRIBUTE);
    if (field !== undefined) {
      setAttr(element, MEMBER_ATTRIBUTE, undefined);
      const value = field === "email" ? member?.email : member?.name;
      if (element.tagName === "input") setAttr(element, "value", value);
      else setText(element, value ?? "");
    }
    if (attr(element, MEMBER_MESSAGE_ATTRIBUTE) !== undefined) {
      if (message === undefined) {
        detach(element);
        continue;
      }
      setAttr(element, MEMBER_MESSAGE_ATTRIBUTE, undefined);
      setAttr(element, "role", "status");
      setText(element, message);
      told = true;
    }
    if (element.tagName === "form" && attr(element, "action")?.startsWith(MEMBER_PATH))
      forms.push(element);
  }
  for (const form of forms)
    if (visitor.to !== undefined) {
      const field = defaultTreeAdapter.createElement("input", form.namespaceURI, [
        { name: "type", value: "hidden" },
        { name: "name", value: "to" },
        { name: "value", value: visitor.to },
      ]);
      defaultTreeAdapter.appendChild(form, field);
    }
  const [first] = forms;
  if (message !== undefined && !told && first?.parentNode) {
    const note = defaultTreeAdapter.createElement("p", first.namespaceURI, [
      { name: "role", value: "status" },
    ]);
    setText(note, message);
    defaultTreeAdapter.insertBefore(first.parentNode, note, first);
  }
}

/** Finish a page: parse it once, let each part do its work, and write it out. */
export function finish(
  html: string,
  ...parts: ((page: DefaultTreeAdapterTypes.Document) => void)[]
): string {
  const page = parse(html);
  for (const part of parts) part(page);
  return serialize(page);
}

/** A page as somebody sees it who is not signed in: all a copy without a server can show. */
export const forVisitor = (html: string): string =>
  isPersonal(html) ? finish(html, (page) => finishForMember(page, {})) : html;

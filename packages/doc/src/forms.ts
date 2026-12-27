import type { Document, JsonValue, Node } from "@pagestead/schema";
import { getRecord } from "./apply.ts";
import { children, subtree } from "./tree.ts";

/**
 * The forms of a site. Every `<form>` that says nothing about where it goes is one: what
 * visitors send with it arrives in the site's inbox. Nothing has to be set up; what can be
 * is kept in the settings by the id of the form's node.
 */

export const FORMS_SETTING = "forms";
/** Where a static copy of the site sends its forms: the address of the server that has the inbox. */
export const FORMS_URL_SETTING = "formsUrl";
export const FORMS_PATH = "/_forms/";
/** A field people never see. What fills it in is not a person. */
export const TRAP_FIELD = "_website";

export interface FormSettings {
  name?: string;
  /** Who is told about each message. */
  notify?: string[];
  /** The page of the site shown after sending; else a plain "thank you". */
  success?: string;
  /** What that plain page says. */
  message?: string;
  /** Whoever sends it is asked whether they want the newsletter. */
  newsletter?: boolean;
}

export interface FormField {
  /** What it is called in what is sent. */
  name: string;
  /** What people see beside it. */
  label: string;
  type: string;
  required: boolean;
}

export interface SiteForm {
  id: string;
  name: string;
  /** The page or the component it is on. */
  scopeId: string;
  fields: FormField[];
  settings: FormSettings;
}

export const FORM_EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

const str = (value: JsonValue | undefined) => (typeof value === "string" ? value.trim() : "");
const tagOf = (node: Node | undefined) => node?.tag?.toLowerCase();

export function formSettings(doc: Pick<Document, "site">, id: string): FormSettings {
  const all = getRecord(doc.site.site?.settings ?? {}, FORMS_SETTING);
  if (typeof all !== "object" || all === null || Array.isArray(all)) return {};
  const raw = getRecord(all as Record<string, JsonValue>, id);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: FormSettings = {};
  if (str(raw.name)) out.name = str(raw.name);
  if (str(raw.message)) out.message = str(raw.message);
  if (/^\/(?![/\\])/.test(str(raw.success))) out.success = str(raw.success);
  if (raw.newsletter === true) out.newsletter = true;
  const notify = Array.isArray(raw.notify)
    ? raw.notify.map(str).filter((address) => FORM_EMAIL.test(address))
    : [];
  if (notify.length > 0) out.notify = notify;
  return out;
}

/** The name a control's value is sent under. One nobody named goes by its element. */
export const controlName = (node: Node): string => str(node.props.name) || node.id;

const isControl = (node: Node) => {
  const tag = tagOf(node);
  if (tag === "select" || tag === "textarea") return true;
  return tag === "input" && !/^(submit|button|image|reset|hidden)$/i.test(str(node.props.type));
};

/**
 * Whether a form is one of the site's own. Not when it says where it goes itself, when it
 * is a search (which asks and does not send), and never with a password in it: those are
 * for signing in, and must not end up in an inbox.
 */
export function isSiteForm(doc: Document, node: Node | undefined): node is Node {
  if (tagOf(node) !== "form" || !node) return false;
  if (str(node.props.action) || node.bindings.action !== undefined) return false;
  if (/^get$/i.test(str(node.props.method)) || str(node.props.role) === "search") return false;
  return !subtree(doc, node.id).some(
    (inner) => tagOf(inner) === "input" && /^(password|file)$/i.test(str(inner.props.type)),
  );
}

const textIn = (doc: Document, id: string): string =>
  subtree(doc, id)
    .filter((node) => node.kind === "text")
    .map((node) => node.text ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

function labelFor(doc: Document, form: readonly Node[], control: Node): string {
  const id = str(control.props.id);
  const named = form.find(
    (node) => tagOf(node) === "label" && id !== "" && str(node.props.for) === id,
  );
  if (named) return textIn(doc, named.id);
  let node: Node | undefined = control;
  while (node?.parentId) {
    node = getRecord(doc.nodes, node.parentId);
    if (tagOf(node) === "form") break;
    if (node && tagOf(node) === "label") {
      // The options of a select are not part of what it is called.
      const parts = children(doc, node.id).filter(
        (child) => !subtree(doc, child.id).some(isControl),
      );
      const text = parts.map((child) =>
        child.kind === "text" ? (child.text ?? "") : textIn(doc, child.id),
      );
      const label = text.join(" ").replace(/\s+/g, " ").trim();
      if (label) return label;
    }
  }
  return "";
}

/** One of the site's forms, as the inbox and the inspector show it. */
export function siteForm(doc: Document, id: string): SiteForm | undefined {
  const node = getRecord(doc.nodes, id);
  if (!isSiteForm(doc, node)) return undefined;
  const inside = subtree(doc, id);
  const fields = new Map<string, FormField>();
  for (const control of inside.filter(isControl)) {
    const name = controlName(control);
    const { props } = control;
    const label =
      labelFor(doc, inside, control) || str(props["aria-label"]) || str(props.placeholder) || name;
    // The options of a choice share a name, and are one question.
    if (!fields.has(name))
      fields.set(name, {
        name,
        label,
        type:
          tagOf(control) === "input" ? str(props.type).toLowerCase() || "text" : tagOf(control)!,
        required: props.required !== undefined && props.required !== false,
      });
  }
  const settings = formSettings(doc, id);
  const page = getRecord(doc.pages, node.pageId);
  const component = getRecord(doc.components, node.pageId);
  return {
    id,
    name: settings.name ?? (page ? page.title || page.path : component?.name) ?? id,
    scopeId: node.pageId,
    fields: [...fields.values()],
    settings,
  };
}

export function siteForms(doc: Document): SiteForm[] {
  return Object.values(doc.nodes).flatMap((node) => {
    if (tagOf(node) !== "form") return [];
    const form = siteForm(doc, node.id);
    return form ? [form] : [];
  });
}

/** The address of the server that takes the site's forms, when they are not sent to the site itself. */
export function formsUrl(doc: Pick<Document, "site">): string {
  const value = str(getRecord(doc.site.site?.settings ?? {}, FORMS_URL_SETTING));
  return /^https?:\/\/[^\s"'<>]+$/.test(value) ? value.replace(/\/+$/, "") : "";
}

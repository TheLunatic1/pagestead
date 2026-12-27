import {
  CONSENT_LINK,
  type Consent,
  LANGUAGES_ATTRIBUTE,
  type LanguageLink,
  languageLinks,
  NECESSARY_ATTRIBUTE,
  siteConsent,
  siteStore,
} from "@pagestead/doc";
import { pageLang } from "@pagestead/renderer";
import type { Document, Entry, Page } from "@pagestead/schema";
import { type DefaultTreeAdapterTypes, defaultTreeAdapter } from "parse5";
import { attr, clone, detach, type Element, elements, finish, setAttr, setText } from "./finish.ts";
import { fillPrices, showsPrices } from "./store-page.ts";

/**
 * What is added to a published page once it is drawn, the same for every visitor: links to
 * the page in its other languages, and the question about cookies.
 */

/** Fills an element that lists the languages; its first element is the design of one link. */
function fillLanguages(list: Element, links: readonly LanguageLink[]): void {
  const design = list.childNodes.find((node): node is Element => "tagName" in node);
  for (const child of [...list.childNodes]) detach(child);
  setAttr(list, LANGUAGES_ATTRIBUTE, undefined);
  if (!design) return;
  for (const { code, name, path, current } of links) {
    const copy = clone(design);
    const link = copy.tagName === "a" ? copy : [...elements(copy)].find((e) => e.tagName === "a");
    if (!link) return;
    setAttr(link, "href", encodeURI(path));
    setAttr(link, "hreflang", code);
    setAttr(link, "lang", code);
    setAttr(link, "aria-current", current ? "true" : undefined);
    setText(link, name);
    defaultTreeAdapter.appendChild(list, copy);
  }
}

const elsewhere = (address: string | undefined) => /^(?:https?:)?\/\//i.test(address ?? "");
/** Types of `<script>` that run. The others hold data. */
const RUNS = /^(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script)?$/i;

/** Holds back what loads from elsewhere. `ours` are the addresses the Engine put there. */
function holdBack(page: DefaultTreeAdapterTypes.Document, waiting: string): boolean {
  let held = false;
  for (const element of elements(page)) {
    if (attr(element, NECESSARY_ATTRIBUTE) !== undefined) continue;
    const src = attr(element, "src");
    if (element.tagName === "iframe" && elsewhere(src)) {
      setAttr(element, "data-consent-src", src);
      setAttr(element, "src", undefined);
      setAttr(element, "srcdoc", waiting);
      held = true;
    }
    if (element.tagName !== "script") continue;
    const type = attr(element, "type") ?? "";
    if (!RUNS.test(type) || (src !== undefined && !elsewhere(src))) continue;
    setAttr(element, "data-consent-type", type);
    setAttr(element, "type", "text/plain");
    held = true;
  }
  return held;
}

/** Runs in the visitor's browser. Sent as text: it may use nothing from outside. */
function askInBrowser(words: Consent, again: string) {
  const KEY = "cms-consent";
  const read = () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  };
  const release = () => {
    for (const frame of document.querySelectorAll<HTMLIFrameElement>("[data-consent-src]")) {
      frame.removeAttribute("srcdoc");
      frame.src = frame.dataset.consentSrc ?? "";
      frame.removeAttribute("data-consent-src");
    }
    for (const held of document.querySelectorAll<HTMLScriptElement>("[data-consent-type]")) {
      // Only a script that is made anew runs.
      const script = document.createElement("script");
      for (const { name, value } of held.attributes)
        if (name !== "type" && name !== "data-consent-type") script.setAttribute(name, value);
      if (held.dataset.consentType) script.type = held.dataset.consentType;
      if (!held.hasAttribute("async")) script.async = false;
      script.text = held.text;
      held.replaceWith(script);
    }
  };
  let bar: HTMLElement | undefined;
  const ask = () => {
    if (bar) return;
    const before = read();
    bar = document.createElement("section");
    bar.setAttribute("aria-label", "Cookies");
    bar.className = "cms-consent";
    const text = document.createElement("p");
    text.textContent = words.text;
    if (words.link) {
      const more = document.createElement("a");
      more.href = words.link;
      more.textContent = words.more;
      text.append(" ", more);
    }
    const button = (label: string, value: string) => {
      const element = document.createElement("button");
      element.type = "button";
      element.textContent = label;
      element.onclick = () => {
        try {
          localStorage.setItem(KEY, value);
        } catch {
          // Without storage the question comes back on the next page.
        }
        bar?.remove();
        bar = undefined;
        if (value === "yes") release();
        // What already runs cannot be stopped; the page without it can be loaded.
        else if (before === "yes") location.reload();
      };
      return element;
    };
    bar.append(text, button(words.refuse, "no"), button(words.accept, "yes"));
    document.body.append(bar);
  };
  document.addEventListener("click", (event) => {
    const link = (event.target as HTMLElement | null)?.closest?.("a");
    if (link?.getAttribute("href") !== again) return;
    event.preventDefault();
    ask();
  });
  const answer = read();
  if (answer === "yes") release();
  else if (answer !== "no") ask();
}

const STYLE = `.cms-consent{position:fixed;inset:auto 1rem 1rem;z-index:2147483000;margin:0 auto;max-width:46rem;display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;padding:1rem 1.25rem;border-radius:var(--radius-md,12px);background:var(--color-surface,#fff);color:var(--color-text,#111);border:1px solid var(--color-border,#ddd);box-shadow:0 12px 40px rgb(0 0 0/.2);font:inherit;font-size:.9375rem;line-height:1.5}.cms-consent p{flex:1 1 18rem;margin:0}.cms-consent a{color:inherit;text-decoration:underline}.cms-consent button{font:inherit;font-weight:600;cursor:pointer;min-height:2.5rem;padding:.5rem 1.25rem;border-radius:var(--radius-md,8px);border:1px solid currentColor;background:transparent;color:inherit}.cms-consent button:focus-visible{outline:2px solid currentColor;outline-offset:2px}`;

const escaped = (text: string) => text.replace(/[&<>"]/g, (each) => `&#${each.codePointAt(0)};`);
/** Inside `<script>`: no text can end it. */
const inScript = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");

export function completePage(doc: Document, page: Page, entry: Entry | undefined, html: string) {
  const consent = siteConsent(doc);
  const lists = html.includes(` ${LANGUAGES_ATTRIBUTE}`);
  // The question is only asked where something waits for the answer, or a link asks for it.
  const asks =
    consent.on && (/<(?:script|iframe)[\s>]/i.test(html) || html.includes(`"${CONSENT_LINK}"`));
  const prices = showsPrices(html) && siteStore(doc) !== undefined;
  if (!lists && !asks && !prices) return html;
  let held = false;
  const done = finish(html, (tree) => {
    if (lists) {
      const links = languageLinks(doc, page, entry);
      for (const element of elements(tree))
        if (attr(element, LANGUAGES_ATTRIBUTE) !== undefined) fillLanguages(element, links);
    }
    if (prices) fillPrices(tree, doc, pageLang(page, doc), entry);
    if (asks)
      held = holdBack(
        tree,
        `<body style="margin:0;height:100vh;display:grid;place-content:center;text-align:center;font:15px system-ui;padding:1rem;box-sizing:border-box;background:#8882">${escaped(consent.text)}</body>`,
      );
  });
  if (!held && !html.includes(`"${CONSENT_LINK}"`)) return done;
  const script = `<style>${STYLE}</style><script>(${askInBrowser.toString()})(${inScript(consent)}, ${inScript(CONSENT_LINK)})</script>`;
  const end = done.lastIndexOf("</body>");
  return `${done.slice(0, end)}${script}${done.slice(end)}`;
}

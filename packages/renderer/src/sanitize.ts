/**
 * Makes parsed HTML inert for the canvas. It works on DOM nodes that were parsed
 * into a <template> (where nothing runs or loads) and are then moved into place
 * without being serialized again, so there is no string for a browser to re-parse
 * differently.
 */

const URL_ATTRIBUTES = new Set(["action", "data", "formaction", "href", "src", "xlink:href"]);
const REMOVED = "base, meta[http-equiv]";

const FRAMES = new Set(["embed", "iframe", "object"]);

function isScriptUrl(value: string, framed: boolean): boolean {
  // Browsers ignore whitespace and control characters inside the scheme.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  const compact = value.replace(/[\u0000-\u0020]/g, "").toLowerCase();
  // A data: document is harmless as an image, but a page of its own inside a frame.
  return /^(?:javascript|vbscript):/.test(compact) || (framed && compact.startsWith("data:"));
}

export function makeInert(root: ParentNode): void {
  for (const element of root.querySelectorAll(REMOVED)) element.remove();
  for (const element of root.querySelectorAll("*")) {
    // A script that was parsed inside a template never runs, but keep it unmistakably dead.
    if (element.localName === "script") element.setAttribute("type", "text/plain");
    for (const name of element.getAttributeNames()) {
      const lower = name.toLowerCase();
      if (lower.startsWith("on") || lower === "srcdoc") element.removeAttribute(name);
      else if (
        URL_ATTRIBUTES.has(lower) &&
        isScriptUrl(element.getAttribute(name) ?? "", FRAMES.has(element.localName))
      )
        element.removeAttribute(name);
    }
    if (element.localName === "template") makeInert((element as HTMLTemplateElement).content);
  }
}

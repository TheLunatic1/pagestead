/**
 * Rich text of a component prop: a string of text with inline formatting. It is data an
 * instance carries, so it is reduced to a fixed set of inline tags before it becomes
 * markup. Everything else is shown as the text it is; nothing is ever passed through.
 */

const INLINE = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "code",
  "mark",
  "small",
  "sub",
  "sup",
  "span",
  "a",
]);
const TOKEN = /<(\/?)([A-Za-z][A-Za-z0-9]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
const HREF = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const SAFE_URL = /^(?:https?:|mailto:|tel:|\/|#|\.{0,2}\/|[^:/?#]*(?:[/?#]|$))/i;

function escapeText(text: string): string {
  return text
    .replace(/&(?![A-Za-z][A-Za-z0-9]*;|#[0-9]+;|#x[0-9A-Fa-f]+;)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Every `&` is escaped: a character reference in a URL must not turn into a scheme. */
function escapeAttr(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Markup that holds only text, `<br>` and balanced inline tags; a link keeps a safe `href`. */
export function sanitizeRichText(html: string): string {
  let out = "";
  let at = 0;
  const open: string[] = [];
  for (const match of html.matchAll(TOKEN)) {
    const [whole, slash, rawName, rest] = match;
    const name = rawName!.toLowerCase();
    out += escapeText(html.slice(at, match.index));
    at = match.index + whole.length;
    if (name === "br") {
      if (!slash) out += "<br>";
    } else if (!INLINE.has(name)) {
      out += escapeText(whole);
    } else if (slash) {
      const index = open.lastIndexOf(name);
      if (index < 0) continue;
      // Close what was opened inside it first, so the output always nests.
      while (open.length > index) out += `</${open.pop()}>`;
    } else {
      let attrs = "";
      if (name === "a") {
        const href = HREF.exec(rest ?? "");
        const url = (href?.[1] ?? href?.[2] ?? "").trim();
        // Control characters hide a scheme from the test above but not from a browser.
        // biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point
        if (url !== "" && SAFE_URL.test(url) && !/[\u0000-\u001f]/.test(url))
          attrs = ` href="${escapeAttr(url)}"`;
      }
      open.push(name);
      out += `<${name}${attrs}>`;
    }
  }
  out += escapeText(html.slice(at));
  while (open.length > 0) out += `</${open.pop()}>`;
  return out;
}

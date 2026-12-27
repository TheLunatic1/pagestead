import type { Redirect } from "@pagestead/doc";

/**
 * The site's redirects in the forms static hosts understand. A page for each exact address
 * works on every one of them, down to a plain folder of files; where the host has redirects
 * of its own it answers with the real thing instead, and patterns work there too.
 */

const attribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** Paths are kept decoded; what is sent is not. A web address is taken as it was typed. */
export const encoded = (address: string): string =>
  address.startsWith("/") ? encodeURI(address) : address;

const isPattern = (redirect: Redirect) => redirect.from.endsWith("/*");

/** Exact addresses first, then the longest pattern: hosts take the first that fits. */
export const inOrder = (redirects: readonly Redirect[]): Redirect[] =>
  [...redirects].sort(
    (a, b) =>
      Number(isPattern(a)) - Number(isPattern(b)) ||
      b.from.length - a.from.length ||
      (a.from < b.from ? -1 : 1),
  );

/** A page that sends whoever opens it on at once; search engines read it as a redirect. */
export function redirectPage(to: string): string {
  const href = attribute(encoded(to));
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><title>Moved</title><meta http-equiv="refresh" content="0; url=${href}"/><link rel="canonical" href="${href}"/></head><body><p>This page has moved: <a href="${href}">continue</a>.</p></body></html>\n`;
}

/** The file a static host serves at an address: the folder's index, or the file it names. */
export function redirectFile(from: string): string | undefined {
  if (from.endsWith("/*")) return undefined;
  const path = from.slice(1);
  return /\.html?$/i.test(path) ? path : `${path}${path === "" ? "" : "/"}index.html`;
}

const status = (redirect: Redirect) => (redirect.temporary ? 302 : 301);
const splat = (to: string) => encoded(to).replace(/\*$/, ":splat");

/** `_redirects`, read by Netlify and Cloudflare Pages. */
export function redirectsFile(redirects: readonly Redirect[]): string {
  return inOrder(redirects)
    .map((redirect) => `${encoded(redirect.from)} ${splat(redirect.to)} ${status(redirect)}\n`)
    .join("");
}

/** For netlify.toml. Forced, because the page made for the address is there as well. */
export function netlifyRedirects(redirects: readonly Redirect[]): string {
  return inOrder(redirects)
    .map(
      (redirect) =>
        `\n[[redirects]]\n  from = ${JSON.stringify(encoded(redirect.from))}\n  to = ${JSON.stringify(splat(redirect.to))}\n  status = ${status(redirect)}\n  force = true\n`,
    )
    .join("");
}

/** For render.yaml, as `routes` of the static service. */
export function renderRoutes(redirects: readonly Redirect[]): string {
  if (redirects.length === 0) return "";
  const routes = inOrder(redirects).map(
    (redirect) =>
      `      - type: redirect\n        source: ${JSON.stringify(encoded(redirect.from))}\n        destination: ${JSON.stringify(encoded(redirect.to))}\n`,
  );
  return `    routes:\n${routes.join("")}`;
}

/** For a vercel.json beside finished files. There the answer comes before any file. */
export function vercelRedirects(redirects: readonly Redirect[]): Record<string, unknown>[] {
  const literal = (path: string) => encoded(path).replace(/[():*?+{}\\]/g, "\\$&");
  return inOrder(redirects).map((redirect) => {
    const pattern = isPattern(redirect);
    return {
      source: pattern ? `${literal(redirect.from.slice(0, -1))}:rest*` : literal(redirect.from),
      destination: encoded(redirect.to).replace(/\*$/, ":rest*"),
      permanent: !redirect.temporary,
    };
  });
}

/** For Vercel's build output, tried only when no file answers. */
export function vercelRoutes(redirects: readonly Redirect[]): Record<string, unknown>[] {
  return inOrder(redirects).map((redirect) => {
    const pattern = isPattern(redirect);
    const from = encoded(pattern ? redirect.from.slice(0, -1) : redirect.from);
    const src = `^${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${pattern ? "(.*)" : ""}$`;
    // A "$" of the address itself would be read as a reference to what matched.
    const to = encoded(redirect.to).replaceAll("$", "%24").replace(/\*$/, "$1");
    return { src, status: redirect.temporary ? 307 : 308, headers: { Location: to } };
  });
}

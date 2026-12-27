import { MIN_PASSWORD } from "./people.ts";

/**
 * The pages the Engine itself shows: sign in, take an invitation, make the first account,
 * and what a visitor sees after sending a form. Plain forms without a script, so they work before anything
 * else does and there is nothing on them to attack.
 */

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const STYLE = `
:root{color-scheme:dark;--line:rgb(255 255 255/.14);--muted:rgb(255 255 255/.62)}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#0f0f0f;color:#fff;
font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:min(360px,100%)}
h1{margin:0 0 6px;font-size:22px;font-weight:600;letter-spacing:-.02em;overflow-wrap:anywhere}
p{margin:0 0 22px;color:var(--muted)}
form{display:grid;gap:14px}
label{display:grid;gap:6px;font-size:12px;font-weight:500}
input{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:#1a1a1a;color:#fff;font:inherit;font-size:14px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid #ff7a1a;outline-offset:1px}
small{color:var(--muted);font-weight:400}
button{margin-top:4px;padding:11px;border:0;border-radius:999px;background:#fff;color:#111;font:inherit;font-weight:600;cursor:pointer}
button:hover{background:#e8e8e8}
[role=alert]{margin:0 0 16px;padding:10px 12px;border:1px solid #ff6b5e66;border-radius:8px;background:#ff6b5e1a;color:#ffb4ad}
select{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:#1a1a1a;color:#fff;font:inherit}
dl{margin:0 0 22px}dl div{display:flex;justify-content:space-between;gap:16px;padding:8px 0;border-bottom:1px solid var(--line)}dl div:last-child{font-weight:600}dd{margin:0;white-space:nowrap}
.or{margin:14px 0;text-align:center}.file{display:block;padding:8px 0;color:#fff}
nav{margin-top:18px;font-size:13px}a{color:var(--muted)}`;

export const SIGN_IN_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  // With `no-referrer` a browser sends `Origin: null` on the form, which the Engine refuses.
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

interface FieldSpec {
  name: string;
  label: string;
  type?: string;
  value?: string;
  autocomplete: string;
  minlength?: number;
  hint?: string;
}

/** One of the Engine's pages with a form on it. */
export function formPage(input: {
  title: string;
  text: string;
  action: string;
  fields: FieldSpec[];
  button: string;
  hidden?: Record<string, string>;
  error?: string | undefined;
  links?: { href: string; text: string }[];
}): string {
  const fields = input.fields
    .map(
      (field, i) =>
        `<label>${escapeHtml(field.label)}<input name="${field.name}" type="${field.type ?? "text"}" ` +
        `autocomplete="${field.autocomplete}" required${field.value ? ` value="${escapeHtml(field.value)}"` : ""}` +
        `${field.minlength ? ` minlength="${field.minlength}"` : ""}` +
        `${i === 0 ? " autofocus" : ""}>${field.hint ? `<small>${escapeHtml(field.hint)}</small>` : ""}</label>`,
    )
    .join("");
  const hidden = Object.entries(input.hidden ?? {})
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`)
    .join("");
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` +
    `<title>${escapeHtml(input.title)}</title><style>${STYLE}</style></head><body><main>` +
    `<h1>${escapeHtml(input.title)}</h1><p>${escapeHtml(input.text)}</p>` +
    `${input.error ? `<div role="alert">${escapeHtml(input.error)}</div>` : ""}` +
    `<form method="post" action="${input.action}">${hidden}${fields}<button>${escapeHtml(input.button)}</button></form>` +
    `${input.links?.length ? `<nav>${input.links.map(({ href, text }) => `<a href="${href}">${escapeHtml(text)}</a>`).join(" · ")}</nav>` : ""}` +
    "</main></body></html>"
  );
}

const PASSWORD: FieldSpec = {
  name: "password",
  label: "Password",
  type: "password",
  autocomplete: "new-password",
  minlength: MIN_PASSWORD,
  hint: `At least ${MIN_PASSWORD} characters.`,
};

export function signInPage(site: string, more: { email?: string; error?: string } = {}): string {
  return formPage({
    title: `Sign in to ${site}`,
    text: "Use the account you were invited with.",
    action: "/_auth/login",
    error: more.error,
    fields: [
      { name: "email", label: "Email", type: "email", value: more.email, autocomplete: "username" },
      { ...PASSWORD, autocomplete: "current-password", hint: undefined, minlength: undefined },
    ],
    button: "Sign in",
  });
}

export function setupPage(
  site: string,
  more: { name?: string; email?: string; error?: string } = {},
): string {
  return formPage({
    title: `Set up ${site}`,
    text: "Make the owner's account. The owner token proves that the server is yours: it is printed where the server starts, or it is what CMS_TOKEN is set to.",
    action: "/_auth/setup",
    error: more.error,
    fields: [
      { name: "token", label: "Owner token", type: "password", autocomplete: "off" },
      { name: "name", label: "Your name", value: more.name, autocomplete: "name" },
      { name: "email", label: "Email", type: "email", value: more.email, autocomplete: "username" },
      PASSWORD,
    ],
    button: "Create account",
  });
}

export function joinPage(
  site: string,
  invitation: { email: string; personId?: string },
  code: string,
  more: { name?: string; error?: string } = {},
): string {
  const reset = invitation.personId !== undefined;
  return formPage({
    title: reset ? "Choose a new password" : `Join ${site}`,
    text: reset
      ? `For ${invitation.email}. You are signed out everywhere else.`
      : `You were invited as ${invitation.email}.`,
    action: "/_auth/join",
    error: more.error,
    hidden: { code },
    fields: [
      ...(reset
        ? []
        : [{ name: "name", label: "Your name", value: more.name, autocomplete: "name" }]),
      PASSWORD,
    ],
    button: reset ? "Save password" : "Create account",
  });
}

/** A page of the Engine with a body that is already HTML. */
export const plainPage = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` +
  `<title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main>` +
  `<h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;

/** After a form was sent, or was not. */
export function sentPage(input: {
  title: string;
  text: string;
  siteName: string;
  back?: string | undefined;
}): string {
  const name = input.siteName || "the site";
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` +
    `<title>${escapeHtml(input.title)}</title><style>${STYLE}</style></head><body><main>` +
    `<h1>${escapeHtml(input.title)}</h1><p>${escapeHtml(input.text)}</p>` +
    `${input.back ? `<nav><a href="${escapeHtml(input.back)}">Back to ${escapeHtml(name)}</a></nav>` : ""}` +
    "</main></body></html>"
  );
}

export function deadLinkPage(): string {
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>This link no longer works</title>` +
    `<style>${STYLE}</style></head><body><main><h1>This link no longer works</h1>` +
    `<p>It has been used, replaced by a newer one, or is too old. Ask for a new one.</p>` +
    `<nav><a href="/_auth/login">Sign in</a></nav></main></body></html>`
  );
}

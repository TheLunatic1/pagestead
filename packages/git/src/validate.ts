import { GitError } from "./errors.ts";

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const CONTROL = /[\x00-\x1f\x7f]/;

function bad(what: string, value: string, why: string): never {
  throw new GitError("rejected", `invalid ${what} ${JSON.stringify(value)}: ${why}`);
}

/**
 * A commit-ish supplied by a caller (hash, branch, tag, HEAD~2). Anything that git
 * could read as an option or a range is refused.
 */
export function assertRef(ref: string): string {
  if (typeof ref !== "string" || ref.length === 0) bad("ref", String(ref), "empty");
  if (ref.startsWith("-")) bad("ref", ref, "must not start with '-'");
  if (ref.includes("..")) bad("ref", ref, "must not contain '..'");
  if (CONTROL.test(ref) || /\s/.test(ref))
    bad("ref", ref, "contains whitespace or control characters");
  if (ref.includes(":")) bad("ref", ref, "must not contain ':'");
  return ref;
}

/** A branch name: the ref rules plus what `git check-ref-format --branch` refuses. */
export function assertBranchName(name: string): string {
  assertRef(name);
  if (/[~^?*[\\]/.test(name)) bad("branch name", name, "contains a reserved character");
  if (name.includes("@{") || name === "@" || name === "HEAD")
    bad("branch name", name, "reserved name");
  if (name.startsWith("/") || name.endsWith("/") || name.includes("//"))
    bad("branch name", name, "misplaced '/'");
  if (name.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock")))
    bad("branch name", name, "a part starts with '.' or ends with '.lock'");
  if (name.endsWith(".")) bad("branch name", name, "must not end with '.'");
  return name;
}

export function assertRemoteName(name: string): string {
  if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes(".."))
    bad("remote name", String(name), "use letters, digits, '.', '_' and '-'");
  return name;
}

export function assertRemoteUrl(url: string): string {
  if (typeof url !== "string" || url.trim().length === 0) bad("remote URL", String(url), "empty");
  if (url.startsWith("-")) bad("remote URL", url, "must not start with '-'");
  if (CONTROL.test(url)) bad("remote URL", url, "contains control characters");
  // "helper::address" runs a remote helper; ext:: executes arbitrary commands.
  if (/^[A-Za-z0-9+.-]+::/.test(url)) bad("remote URL", url, "remote helpers are not allowed");
  return url;
}

/**
 * Normalize a caller-supplied path to a POSIX, repo-relative path, refusing anything
 * that leaves the repo or could be read as an option.
 */
export function assertRepoPath(path: string): string {
  if (typeof path !== "string" || path.length === 0) bad("path", String(path), "empty");
  if (CONTROL.test(path)) bad("path", path, "contains control characters");
  const posix = path.replace(/\\/g, "/");
  if (posix.startsWith("/") || /^[A-Za-z]:/.test(posix)) bad("path", path, "must be relative");
  // Always passed after "--", so this is belt and braces: no path may look like an option.
  if (posix.startsWith("-")) bad("path", path, "must not start with '-'");
  const parts = posix.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.includes("..")) bad("path", path, "must stay inside the repo");
  if (parts.length === 0) bad("path", path, "empty");
  if (parts[0]?.toLowerCase() === ".git") bad("path", path, "must not point into .git");
  return parts.join("/");
}

export function assertIdentity(who: { name: string; email: string }, what: string) {
  const name = who?.name?.trim() ?? "";
  const email = who?.email?.trim() ?? "";
  if (!name || !email) bad(what, `${name} <${email}>`, "name and email are required");
  if (/[<>\r\n]/.test(name) || CONTROL.test(name)) bad(what, name, "invalid name");
  if (/[<>\s]/.test(email) || CONTROL.test(email)) bad(what, email, "invalid email");
  return { name, email };
}

/**
 * Files that must never be committed by the editor: credentials, private keys and
 * the local working database. Matching ignores case because Windows and macOS do.
 */
export function isSecretPath(path: string): boolean {
  const parts = path.toLowerCase().split("/");
  if (parts.includes(".cms")) return true;
  const base = parts[parts.length - 1] ?? "";
  if (base === ".env") return true;
  if (base.startsWith(".env.") && base !== ".env.example") return true;
  if (base.endsWith(".pem") || base.endsWith(".key")) return true;
  return base.startsWith("id_rsa");
}

export type GitErrorCode =
  | "not_installed"
  | "not_a_repo"
  | "nothing_to_commit"
  | "conflict"
  | "auth"
  | "rejected"
  | "failed";

export class GitError extends Error {
  constructor(
    readonly code: GitErrorCode,
    message: string,
    /** Raw stderr of the git call, when there was one. */
    readonly stderr: string = "",
  ) {
    super(message);
    this.name = "GitError";
  }
}

const AUTH_PATTERNS = [
  /authentication failed/i,
  /could not read (username|password)/i,
  /terminal prompts disabled/i,
  /permission denied \((publickey|password|keyboard-interactive)/i,
  /invalid (username or password|credentials)/i,
  /the requested url returned error: (401|403)/i,
  /http basic: access denied/i,
  /host key verification failed/i,
];

const REJECTED_PATTERNS = [
  /\[rejected\]/i,
  /\[remote rejected\]/i,
  /non-fast-forward/i,
  /fetch first/i,
  /failed to push some refs/i,
  /would be overwritten by (merge|checkout)/i,
  /protected branch/i,
];

/**
 * Classify a failed git call. LC_ALL=C keeps these messages in English; they are
 * only used to pick an error code, never to extract data.
 */
export function classifyFailure(stderr: string): GitErrorCode {
  if (/not a git repository/i.test(stderr)) return "not_a_repo";
  if (AUTH_PATTERNS.some((p) => p.test(stderr))) return "auth";
  if (REJECTED_PATTERNS.some((p) => p.test(stderr))) return "rejected";
  if (/unmerged files|unresolved conflict|you have not concluded your merge/i.test(stderr))
    return "conflict";
  return "failed";
}

/** The most informative line of stderr, for the error message. */
export function summarize(stderr: string, fallback: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const line =
    lines.find((l) => /^(fatal|error):/i.test(l)) ??
    lines.find((l) => !/^(hint|warning|remote):/i.test(l)) ??
    lines[0];
  return line ? line.replace(/^(fatal|error):\s*/i, "") : fallback;
}

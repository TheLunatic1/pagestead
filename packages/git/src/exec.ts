import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { GitError } from "./errors.ts";

export interface RunOptions {
  /** Text written to the child's standard input. */
  input?: string | Buffer;
  timeoutMs: number;
  env?: Record<string, string | undefined>;
  /** An index of this call's own, in place of the repo's: what is staged there stays as it is. */
  indexFile?: string;
  /** Called with standard error as it arrives (progress of a long transfer). */
  onStderr?: (chunk: string) => void;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Variables that would point git at some other repository; never inherited. */
const REPO_REDIRECTS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
];

function buildEnv(dir: string, extra: Record<string, string | undefined> | undefined) {
  const env: Record<string, string | undefined> = { ...process.env, ...extra };
  for (const name of REPO_REDIRECTS) delete env[name];
  return {
    ...env,
    // Stable, English, machine-oriented output.
    LC_ALL: "C",
    LANG: "C",
    LANGUAGE: "C",
    // Never wait for a person: no terminal prompt, no credential-manager window, no editor.
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
    GIT_EDITOR: "true",
    GIT_MERGE_AUTOEDIT: "no",
    GIT_PAGER: "cat",
    // Paths are data: no globbing and no ":(magic)" pathspecs.
    GIT_LITERAL_PATHSPECS: "1",
    // Only ordinary transports; this excludes ext:: and other command-running helpers.
    GIT_ALLOW_PROTOCOL: "file:git:http:https:ssh",
    // The site folder is the repo. Never fall through to a repository above it.
    GIT_CEILING_DIRECTORIES: dirname(dir),
  };
}

/**
 * Run git in `dir` without a shell. Resolves with the exit code; rejects only when
 * git could not be run at all or timed out.
 */
export function runGit(dir: string, args: string[], options: RunOptions): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      ["-c", "core.quotepath=off", "-c", "i18n.logOutputEncoding=utf-8", ...args],
      {
        cwd: dir,
        env: {
          ...buildEnv(dir, options.env),
          ...(options.indexFile ? { GIT_INDEX_FILE: options.indexFile } : {}),
        },
        timeout: options.timeoutMs,
        maxBuffer: 256 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr });
        const failure = error as NodeJS.ErrnoException & { killed?: boolean };
        if (failure.code === "ENOENT") {
          // A missing working directory reports ENOENT too.
          return reject(
            existsSync(dir)
              ? new GitError("not_installed", "git is not installed or not on the PATH")
              : new GitError("not_a_repo", `${dir} does not exist`),
          );
        }
        if (failure.killed) {
          return reject(
            new GitError(
              "failed",
              `git ${args[0]} timed out after ${options.timeoutMs} ms`,
              stderr,
            ),
          );
        }
        if (typeof failure.code === "number") {
          return resolve({ code: failure.code, stdout, stderr });
        }
        reject(new GitError("failed", `git ${args[0]} could not run: ${failure.message}`, stderr));
      },
    );
    // A child that exits before reading its input must not crash the process.
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.input ?? "");
    if (options.onStderr) child.stderr?.on("data", (chunk) => options.onStderr?.(String(chunk)));
  });
}

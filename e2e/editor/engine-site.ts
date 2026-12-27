import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");

/**
 * The Studio and canvas builds the Engine serves; specs skip themselves without them.
 * CMS_STUDIO_DIR and CMS_CANVAS_DIR name builds kept elsewhere: the Engine started below
 * inherits them, so a run can use builds of its own beside another run's.
 */
export const built = (): boolean =>
  (
    [
      [process.env.CMS_STUDIO_DIR, "editor"],
      [process.env.CMS_CANVAS_DIR, "canvas"],
    ] as const
  ).every(([override, app]) =>
    existsSync(path.join(override || path.join(root, "apps", app, "dist"), "index.html")),
  );

export interface EngineSite {
  /** The one-time sign-in link that lands in the Studio. */
  url: string;
  dir: string;
  stop(): void;
}

export function removeDir(dir: string): void {
  try {
    // Files stay locked for a moment after a process ends on Windows.
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  } catch {
    // A leftover temp folder is not a test failure.
  }
}

/**
 * A real Engine on a new site in a temp folder. `stop` ends it and removes the folder.
 * The site sits one level down in a folder of its own, because "New site" makes its
 * folder beside the open one: those are then removed with it, and never meet another run's.
 */
export async function startEngine(env: Record<string, string> = {}): Promise<EngineSite> {
  const home = mkdtempSync(path.join(tmpdir(), "cms-e2e-"));
  const dir = path.join(home, "site");
  mkdirSync(dir);
  const child: ChildProcess = spawn(`bun apps/engine/src/main.ts dev "${dir}" --port 0`, {
    cwd: root,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    // Versions need an author even on a machine where Git has never been set up.
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test Author",
      GIT_AUTHOR_EMAIL: "author@example.test",
      GIT_COMMITTER_NAME: "Test Author",
      GIT_COMMITTER_EMAIL: "author@example.test",
      ...env,
    },
  });
  const stop = () => {
    // On Windows bun is a shim started through a shell: end the whole process tree.
    if (child.pid && process.platform === "win32") {
      try {
        execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {
        // Already gone.
      }
    } else child.kill();
    removeDir(home);
  };
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error(`engine did not start:\n${output}`)), 30_000);
      const read = (chunk: Buffer) => {
        output += chunk.toString();
        const match = output.match(/Studio\s+(http\S+)/);
        if (match?.[1]) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      };
      child.stdout?.on("data", read);
      child.stderr?.on("data", read);
      child.on("exit", (code) => reject(new Error(`engine exited (${code}):\n${output}`)));
    });
    return { url, dir, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

export function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

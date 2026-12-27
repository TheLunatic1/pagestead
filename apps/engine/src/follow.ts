import { createHmac, timingSafeEqual } from "node:crypto";
import { GitError } from "@pagestead/git";
import { inTurn, saveVersion } from "./save-version.ts";
import type { Site } from "./site.ts";
import { publishStatic } from "./static-branch.ts";

export type FollowEvent =
  | { event: "updated"; commit: string }
  | { event: "pushed" }
  | { event: "saved"; commit: string }
  | { event: "static"; branch: string; commit: string }
  | { event: "conflict"; files: string[] }
  | { event: "failed"; message: string };

export interface FollowOptions {
  /** How often to look at the remote. Default one minute. */
  intervalMs?: number;
  /**
   * How long the site has to be left alone before unsaved work is saved, so that news from
   * the remote can come in. Default five minutes.
   */
  restMs?: number;
  /** Shared with the Git host, which signs its calls to `/_hooks/git` with it. */
  webhookSecret?: string;
  onEvent?: (event: FollowEvent) => void;
}

/**
 * Keeps a site on a server in step with the branch it was cloned from, in both directions:
 * what is pushed there appears on the site, and versions saved on the site are pushed, so
 * that every other host built from the repo gets them too.
 *
 * A clash is never settled here. Both sides stay as they are, nothing more is pushed or
 * pulled, and somebody settles it in the Studio or in the repo.
 */
export class Follow {
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly unsubscribe: () => void;
  private running: Promise<void> | undefined;
  private again = false;
  private urgent = false;
  private changedAt = 0;
  /** What was reported last: a remote that is down is news once, not every minute. */
  private reported = "";
  private stopped = false;

  constructor(
    readonly site: Site,
    private readonly options: FollowOptions = {},
  ) {
    this.unsubscribe = site.server.onTransaction(() => {
      this.changedAt = Date.now();
    });
  }

  start(): void {
    this.timer = setInterval(() => void this.check(), this.options.intervalMs ?? 60_000);
    void this.check();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    this.unsubscribe();
    await this.running;
  }

  /**
   * Bring both sides together. `news`: the remote is known to have changed, or a version
   * was just saved, so unsaved work is saved at once instead of when it has come to rest.
   * One round runs at a time; asked for during one, another follows it.
   */
  check(news = false): Promise<void> {
    if (this.stopped) return this.running ?? Promise.resolve();
    this.urgent ||= news;
    if (this.running) {
      this.again ||= news;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        const urgent = this.urgent;
        this.urgent = false;
        try {
          await this.round(urgent);
        } catch (error) {
          this.report({
            event: "failed",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } while (this.again && !this.stopped);
      this.running = undefined;
    })();
    return this.running;
  }

  private report(event: FollowEvent): void {
    const text = JSON.stringify(event);
    const problem = event.event === "failed" || event.event === "conflict";
    if (problem && text === this.reported) return;
    this.reported = problem ? text : "";
    this.options.onEvent?.(event);
  }

  private async round(urgent: boolean): Promise<void> {
    const { site } = this;
    await site.flush();
    if (!(await site.repo.status()).clean) {
      if (!urgent && Date.now() - this.changedAt < (this.options.restMs ?? 300_000)) return;
      const commit = await saveVersion(site);
      if (commit) this.report({ event: "saved", commit: commit.shortHash });
    }
    let first = false;
    try {
      // On its own, before file sync is held still: the network may take its time.
      await site.repo.fetch();
    } catch (error) {
      if (!(error instanceof GitError) || !/couldn't find remote ref/i.test(error.stderr))
        throw error;
      // The very first push: there is no such branch at the other end yet.
      first = true;
    }
    if (!first && (await site.repo.status()).behind > 0) {
      const pulled = await inTurn(site, () => site.whileFilesMove(() => site.repo.pull()));
      if (pulled.conflicts.length > 0)
        return this.report({ event: "conflict", files: pulled.conflicts });
      this.report({ event: "updated", commit: await this.head() });
    }
    if (first || (await site.repo.status()).ahead > 0) {
      try {
        await site.repo.push();
      } catch (error) {
        // Somebody pushed in between: take theirs first. The next round does.
        if (error instanceof GitError && error.code === "rejected") this.again = true;
        throw error;
      }
      this.report({ event: "pushed" });
    }
    const made = await publishStatic(site);
    if (made?.commit)
      this.report({ event: "static", branch: made.branch, commit: made.commit.slice(0, 7) });
  }

  private async head(): Promise<string> {
    const [commit] = await this.site.repo.log({ limit: 1 });
    return commit?.shortHash ?? "";
  }

  get acceptsCalls(): boolean {
    return Boolean(this.options.webhookSecret);
  }

  /** Whether a call to `/_hooks/git` comes from the Git host. */
  verify(headers: Headers, body: string): boolean {
    const secret = this.options.webhookSecret;
    if (!secret) return false;
    // GitLab sends the secret itself; GitHub, Gitea and Forgejo sign the body with it.
    const plain = headers.get("x-gitlab-token");
    if (plain !== null) return same(plain, secret);
    const signature = headers.get("x-hub-signature-256") ?? "";
    return same(signature, `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  }
}

function same(given: string, wanted: string): boolean {
  // Compared as digests: equal lengths, so the time taken says nothing about the secret.
  const digest = (text: string) => createHmac("sha256", "compare").update(text).digest();
  return timingSafeEqual(digest(given), digest(wanted));
}

/**
 * Environment that signs git's HTTPS requests to the host of `url` with a token, without
 * the token appearing in the repo's configuration, in a process list, or in what is sent to
 * any other host.
 */
export function gitTokenEnv(url: string, token: string): Record<string, string> {
  const { origin, protocol } = new URL(url);
  if (protocol !== "https:")
    throw new Error("CMS_GIT_TOKEN is only sent over HTTPS; use an https:// address for the repo");
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${origin}/.extraHeader`,
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
  };
}

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PageLook } from "@pagestead/mcp";
import { inspectPage } from "./look-page.ts";

/**
 * Eyes for agents: opens a page in the browser that is installed on this machine, without
 * a window, and brings back a picture and what is measurably wrong with it. The Engine
 * brings no browser of its own; where there is none, agents are told so.
 */

const START_MS = 15_000;
const PAGE_MS = 15_000;
const VIEW_HEIGHT = 900;
/** What a model still reads well, and what it has to pay for. */
const MAX_HEIGHT = 5000;
const PICTURE_WIDTH = 900;

export class NoBrowserError extends Error {
  constructor() {
    super(
      "There is no Chrome, Edge or Chromium on the machine the site runs on, so pages cannot be looked at. Installing one, or setting CMS_BROWSER to its path, makes this work.",
    );
    this.name = "NoBrowserError";
  }
}

export function findBrowser(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env.CMS_BROWSER) return env.CMS_BROWSER;
  if (process.platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA];
    return roots
      .filter((root) => root !== undefined)
      .flatMap((root) => [
        join(root, "Google", "Chrome", "Application", "chrome.exe"),
        join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
      ])
      .find(existsSync);
  }
  if (process.platform === "darwin")
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ].find(existsSync);
  return (
    ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]
      .map((name) => Bun.which(name))
      .find((path) => path !== null) ?? undefined
  );
}

interface Reply {
  id?: number;
  method?: string;
  sessionId?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}

/** As much of the DevTools protocol as looking at a page takes. */
class DevTools {
  private next = 1;
  private readonly waiting = new Map<
    number,
    { resolve(result: Record<string, unknown>): void; reject(error: Error): void }
  >();
  private readonly listeners = new Set<(message: Reply) => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as Reply;
      if (message.id === undefined) {
        for (const listener of [...this.listeners]) listener(message);
        return;
      }
      const call = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error) call?.reject(new Error(message.error.message));
      else call?.resolve(message.result ?? {});
    };
    socket.onclose = () => {
      for (const call of this.waiting.values()) call.reject(new Error("the browser closed"));
      this.waiting.clear();
    };
  }

  static connect(url: string): Promise<DevTools> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.onopen = () => resolve(new DevTools(socket));
      socket.onerror = () => reject(new Error("the browser could not be reached"));
    });
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  once(method: string, sessionId: string): Promise<void> {
    return new Promise((resolve) => {
      const listener = (message: Reply) => {
        if (message.method !== method || message.sessionId !== sessionId) return;
        this.listeners.delete(listener);
        resolve();
      };
      this.listeners.add(listener);
    });
  }
}

const within = <T>(work: Promise<T>, ms: number, what: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took too long`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

async function addressOf(stderr: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  const reader = stderr.getReader();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error("the browser did not start");
    text += decoder.decode(value, { stream: true });
    const found = /DevTools listening on (ws:\/\/\S+)/.exec(text);
    if (!found?.[1]) continue;
    // Read on, or a browser that has a lot to say would stop at a full pipe.
    void (async () => {
      while (!(await reader.read()).done);
    })().catch(() => {});
    return found[1];
  }
}

async function lookAt(
  browser: string,
  url: string,
  widths: readonly number[],
): Promise<PageLook[]> {
  const profile = await mkdtemp(join(tmpdir(), "cms-look-"));
  const child = Bun.spawn(
    [
      browser,
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--hide-scrollbars",
      "--mute-audio",
      "about:blank",
    ],
    { stdin: "ignore", stdout: "ignore", stderr: "pipe", windowsHide: true },
  );
  try {
    const devtools = await within(
      addressOf(child.stderr).then((address) => DevTools.connect(address)),
      START_MS,
      "starting the browser",
    );
    const { targetId } = await devtools.send("Target.createTarget", { url: "about:blank" });
    const attached = await devtools.send("Target.attachToTarget", { targetId, flatten: true });
    const session = String(attached.sessionId);
    const send = (method: string, params?: object) => devtools.send(method, params, session);
    await send("Page.enable");
    // Things that come in while scrolling would be missing from a picture of the whole page.
    await send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    const run = async (expression: string) => {
      const { result, exceptionDetails } = (await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })) as { result: { value?: unknown }; exceptionDetails?: { text: string } };
      if (exceptionDetails) throw new Error(exceptionDetails.text);
      return result.value;
    };

    const looks: PageLook[] = [];
    for (const width of widths) {
      // Not `mobile`: a phone zooms out until a page that is too wide fits, which hides that it is.
      const view = { width, height: VIEW_HEIGHT, deviceScaleFactor: 1, mobile: false };
      const look = async (): Promise<PageLook> => {
        await send("Emulation.setDeviceMetricsOverride", view);
        const loaded = devtools.once("Page.loadEventFired", session);
        const { errorText } = await send("Page.navigate", { url });
        if (errorText) throw new Error(`the page did not open: ${errorText}`);
        await loaded;
        const { height, issues } = (await run(`(${inspectPage.toString()})()`)) as {
          height: number;
          issues: string[];
        };
        const { data } = await send("Page.captureScreenshot", {
          format: "jpeg",
          quality: 75,
          captureBeyondViewport: true,
          clip: {
            x: 0,
            y: 0,
            width,
            height: Math.min(height, MAX_HEIGHT),
            scale: Math.min(1, PICTURE_WIDTH / width),
          },
        });
        return {
          width,
          height,
          cut: height > MAX_HEIGHT,
          issues,
          picture: { mediaType: "image/jpeg", data: String(data) },
        };
      };
      looks.push(await within(look(), PAGE_MS, "opening the page"));
    }
    await within(devtools.send("Browser.close"), 2000, "closing the browser").catch(() => {});
    return looks;
  } finally {
    child.kill();
    await child.exited;
    // Its helpers let go of their files a moment after it.
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
      () => {},
    );
  }
}

let turn: Promise<unknown> = Promise.resolve();

/** Look at an address of this Engine at several widths. One browser at a time. */
export function look(url: string, widths: readonly number[]): Promise<PageLook[]> {
  const browser = findBrowser();
  if (!browser) return Promise.reject(new NoBrowserError());
  const next = turn.then(() => lookAt(browser, url, widths));
  turn = next.catch(() => {});
  return next;
}

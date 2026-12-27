import { ComponentsMessage, type ComponentsState } from "@pagestead/canvas-protocol";
import { type CommandRegistry, createRegistry } from "@pagestead/commands";
import { validate } from "@pagestead/doc";
import { buildTemplate, getLibraryItem, getTemplate, libraryNode } from "@pagestead/library";
import { Document, emptyDocument } from "@pagestead/schema";
import { type ClientMessage, DocServer, HistorySnapshot, ServerMessage } from "@pagestead/sync";
import { toSignIn } from "./access/access.ts";

export type ConnectionStatus = "connecting" | "online" | "offline" | "demo";

/** What a SyncClient needs from the outside world. */
export interface Transport {
  /** The Engine site on the other end; null when there is no Engine (the in-page demo). */
  readonly site: string | null;
  send(message: ClientMessage): void;
  /**
   * Begin delivering messages and status changes. Call once. `onComponents` gets the
   * site's code components, on connecting and whenever one changes on disk; a transport
   * with no Engine behind it never calls it.
   */
  start(
    onMessage: (message: ServerMessage) => void,
    onStatus: (status: ConnectionStatus) => void,
    onComponents?: (state: ComponentsState) => void,
  ): void;
  close(): void;
}

/** `ws(s)://<host>/_sync?site=<id>`: the Engine's sync endpoint for one site. */
export function syncUrl(siteId: string, location: { protocol: string; host: string }): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}/_sync?site=${encodeURIComponent(siteId)}`;
}

const BACKOFF_MIN = 500;
const BACKOFF_MAX = 15_000;

/**
 * The @pagestead/sync protocol as JSON text frames over a WebSocket. Reconnects with
 * exponential backoff and jitter. Commands sent while offline are dropped, not
 * queued: every (re)connection starts with a `welcome` carrying the whole document,
 * which resets the client, so a queued command would be replayed against a state
 * the user never saw.
 */
export function createWebSocketTransport(url: string, site: string): Transport {
  let socket: WebSocket | undefined;
  let closed = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deliver: (message: ServerMessage) => void = () => {};
  let status: (status: ConnectionStatus) => void = () => {};
  let components: (state: ComponentsState) => void = () => {};

  const connect = () => {
    if (closed) return;
    status("connecting");
    const ws = new WebSocket(url);
    socket = ws;
    ws.onopen = () => {
      attempt = 0;
      status("online");
    };
    ws.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch {
        return;
      }
      // The Engine sends component news on the same socket, beside the document protocol.
      if ((raw as { type?: unknown } | null)?.type === "components") {
        const news = ComponentsMessage.safeParse(raw);
        if (news.success) {
          const { type: _type, ...state } = news.data;
          components(state);
        }
        return;
      }
      const parsed = ServerMessage.safeParse(raw);
      if (parsed.success) deliver(parsed.data);
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      socket = undefined;
      if (closed) return;
      status("offline");
      const delay = Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** attempt++);
      timer = setTimeout(connect, delay / 2 + Math.random() * (delay / 2));
    };
    ws.onerror = () => ws.close();
  };

  return {
    site,
    send(message) {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    start(onMessage, onStatus, onComponents) {
      deliver = onMessage;
      status = onStatus;
      if (onComponents) components = onComponents;
      connect();
    },
    close() {
      closed = true;
      clearTimeout(timer);
      socket?.close();
    },
  };
}

/**
 * `?template=store` opens the demo with that template. Each has a place of its own, so
 * looking at one never costs somebody what they made in another.
 */
function demoTemplate() {
  const id = new URLSearchParams(window.location.search).get("template");
  return id ? getTemplate(id) : undefined;
}
const demoPlace = (key: string) => {
  const template = demoTemplate();
  return template ? `${key}:${template.id}` : key;
};
const demoKey = () => demoPlace("cms.demo.document.v1");
/** The demo site's undo and redo steps, kept beside its document. */
const demoHistoryKey = () => demoPlace("cms.demo.history.v1");

/** The Studio carries the templates' pictures. The canvas has another origin, so whole addresses. */
export const pictureBase = () =>
  new URL(`${import.meta.env.BASE_URL}pictures/`, window.location.href).href;

function run(registry: CommandRegistry, doc: Document, name: string, input: unknown) {
  return registry.execute(name, input, {
    doc,
    actor: { kind: "system", id: "demo" },
    permissions: "*",
  });
}

/** One page with a starter layout built from the library, so the first screen is not blank. */
export function seedDocument(registry: CommandRegistry): Document {
  let doc = emptyDocument();
  const created = run(registry, doc, "page.create", { path: "/", title: "Home" });
  doc = created.doc;
  const rootId = (created.result as { rootNodeId: string }).rootNodeId;
  doc = run(registry, doc, "style.set", {
    sourceId: rootId,
    declarations: {
      margin: "0",
      "background-color": "var(--color-bg, #ffffff)",
      "font-family":
        'var(--font-body, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif)',
    },
  }).doc;
  for (const id of ["header-nav", "hero-centered", "features-grid", "cta-banner", "footer"]) {
    const item = getLibraryItem(id);
    if (!item) continue;
    doc = run(registry, doc, "node.insert", {
      parentId: rootId,
      node: libraryNode(item, doc),
    }).doc;
  }
  return doc;
}

/** A page of `count` nodes in nested boxes, for measuring the editor on a big document. */
export function stressDocument(registry: CommandRegistry, count: number): Document {
  let doc = emptyDocument();
  const created = run(registry, doc, "page.create", { path: "/", title: "Stress" });
  doc = created.doc;
  const rootId = (created.result as { rootNodeId: string }).rootNodeId;
  // Each row: a flex box holding 4 cards of (box > heading > text, paragraph > text) = 1 + 4 * 5 nodes.
  const rows = Math.ceil(count / 21);
  for (let r = 0; r < rows; r++) {
    doc = run(registry, doc, "node.insert", {
      parentId: rootId,
      node: {
        tag: "section",
        styles: { display: "flex", gap: "16px", padding: "16px", "flex-wrap": "wrap" },
        children: Array.from({ length: 4 }, (_, c) => ({
          tag: "div",
          styles: {
            flex: "1 1 200px",
            padding: "16px",
            "border-radius": "10px",
            "background-color": "#f4f4f2",
            "font-family": "system-ui, sans-serif",
          },
          children: [
            { tag: "h3", text: `Card ${r * 4 + c + 1}`, styles: { margin: "0 0 8px" } },
            {
              tag: "p",
              text: "A block of text to give the layout something to do.",
              styles: { margin: "0" },
            },
          ],
        })),
      },
    }).doc;
  }
  return doc;
}

/**
 * Names one saved document text (FNV-1a, with the length). Undo steps only make sense
 * against the document they were made on, and the two are written one after the other:
 * a history that carries the name of another text is from a save that was cut short, or
 * from another tab, and is not used.
 */
export function documentStamp(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

function loadSaved(): { doc: Document; history: HistorySnapshot | undefined } | undefined {
  try {
    const raw = localStorage.getItem(demoKey());
    if (!raw) return undefined;
    const parsed = Document.safeParse(JSON.parse(raw));
    if (!parsed.success || validate(parsed.data).length > 0) return undefined;
    return { doc: parsed.data, history: loadHistory(documentStamp(raw)) };
  } catch {
    // An unreadable save is treated as no save.
  }
  return undefined;
}

function loadHistory(stamp: string): HistorySnapshot | undefined {
  try {
    const raw = localStorage.getItem(demoHistoryKey());
    if (!raw) return undefined;
    const saved = JSON.parse(raw) as { of?: unknown; history?: unknown } | null;
    if (saved?.of !== stamp) return undefined;
    const parsed = HistorySnapshot.safeParse(saved.history);
    return parsed.success ? parsed.data : undefined;
  } catch {
    // Losing the undo history is no reason not to open the document.
    return undefined;
  }
}

export interface DemoOptions {
  /** Start from a generated page of this many nodes instead of the saved document; nothing is saved. */
  stressNodes?: number;
}

/**
 * A real DocServer running in the page, saved to localStorage: the Studio is fully
 * usable with no backend. Messages cross an async boundary in both directions, as
 * they would over a socket, so pending state and rebasing behave the same.
 */
export function createDemoTransport(options: DemoOptions = {}): Transport {
  const registry = createRegistry();
  const persist = options.stressNodes === undefined;
  const saved = persist ? loadSaved() : undefined;
  const template = persist ? demoTemplate() : undefined;
  const doc =
    saved?.doc ??
    (template
      ? buildTemplate(template, { pictureBase: pictureBase() }).doc
      : persist
        ? seedDocument(registry)
        : stressDocument(registry, options.stressNodes!));
  const server = new DocServer(registry, doc);
  let connection: ReturnType<DocServer["connect"]> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    saveTimer = undefined;
    try {
      const text = JSON.stringify(server.doc);
      localStorage.setItem(demoKey(), text);
      saveHistory(documentStamp(text));
    } catch {
      // Storage full or unavailable: the session keeps working, it just is not saved.
    }
  };
  // Undo and redo outlive a reload: the steps are saved with every save of the document.
  const saveHistory = (stamp: string) => {
    if (!connection) return;
    try {
      localStorage.setItem(
        demoHistoryKey(),
        JSON.stringify({ of: stamp, history: connection.exportHistory() }),
      );
    } catch {
      // No room for the steps: better none than ones that belong to an older document.
      try {
        localStorage.removeItem(demoHistoryKey());
      } catch {
        // Storage is unavailable altogether; there is nothing stale to remove.
      }
    }
  };
  if (persist) {
    server.onTransaction(() => {
      saveTimer ??= setTimeout(save, 150);
    });
    window.addEventListener("pagehide", () => {
      if (saveTimer !== undefined) {
        clearTimeout(saveTimer);
        save();
      }
    });
  }

  return {
    site: null,
    send(message) {
      queueMicrotask(() => connection?.receive(message));
    },
    start(onMessage, onStatus) {
      onStatus("demo");
      connection = server.connect(
        { actor: { kind: "user", id: "local", name: "You" }, permissions: "*" },
        (message) => queueMicrotask(() => onMessage(message)),
        { history: saved?.history },
      );
    },
    close() {
      connection?.close();
    },
  };
}

/**
 * The transport for where the Studio is running. Served by the Engine (under
 * /_studio/) it talks to that Engine: the session cookie set by `/_auth/open`
 * authenticates both the site list and the socket, so no token is handled here
 * beyond trading a `#token=` fragment for that cookie once. Anywhere else, or with
 * `?demo`, it runs the in-page demo.
 */
export async function chooseTransport(location: Location): Promise<Transport> {
  const params = new URLSearchParams(location.search);
  const explicit = params.get("site");
  const hosted = location.pathname.startsWith("/_studio");
  if (params.has("demo") || (!hosted && !explicit)) {
    const stress = Number(params.get("stress"));
    return createDemoTransport(stress > 0 ? { stressNodes: stress } : {});
  }
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token) {
    history.replaceState(null, "", location.pathname + location.search);
    await fetch("/_auth/session", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      credentials: "same-origin",
    }).catch(() => undefined);
  }
  let siteId = explicit;
  if (!siteId) {
    const response = await fetch("/_api/sites", { credentials: "same-origin" });
    if (response.status === 401) toSignIn();
    if (!response.ok) throw new Error(`could not list sites (${response.status})`);
    const body = (await response.json()) as { sites?: { id?: unknown }[] };
    const first = body.sites?.[0]?.id;
    if (typeof first !== "string") throw new Error("the Engine has no site to open");
    siteId = first;
  }
  return createWebSocketTransport(syncUrl(siteId, location), siteId);
}

/**
 * Put another document in the place the in-page demo keeps its site (a new site from a
 * template). The undo history belonged to the old document and goes with it. The page
 * has to be loaded again for the demo to start from it.
 */
export function replaceDemoDocument(doc: Document): void {
  localStorage.setItem(demoKey(), JSON.stringify(doc));
  localStorage.removeItem(demoHistoryKey());
}

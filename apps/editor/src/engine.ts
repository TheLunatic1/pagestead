import { t } from "./i18n.ts";

/** The Engine site this Studio is editing; null in the in-page demo, which has no Engine. */
let site: string | null = null;

export function setEngineSite(id: string | null): void {
  site = id;
}

export function hasEngine(): boolean {
  return site !== null;
}

/** The id of the Engine site being edited, or null in the demo. */
export function engineSite(): string | null {
  return site;
}

/** A request the Engine refused or that never reached it, with a message fit to show. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * One REST call to the Engine for the open site. The Studio's session cookie signs it;
 * the browser adds the Origin header the Engine checks on anything that changes state.
 */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (site === null) throw new ApiError("no_engine", t("error.noEngine"));
  const url = `/_api/${path}${path.includes("?") ? "&" : "?"}site=${encodeURIComponent(site)}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("offline", t("error.offline"));
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    data = undefined;
  }
  if (!response.ok) {
    const error = (data as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
    throw new ApiError(
      typeof error?.code === "string" ? error.code : `http_${response.status}`,
      typeof error?.message === "string"
        ? error.message
        : t("error.http", { status: response.status }),
      response.status,
    );
  }
  return data as T;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

import { AiError } from "./types.ts";

export interface Endpoint {
  /** The provider as people know it, for messages: "OpenAI", "Ollama". */
  name: string;
  baseUrl: string;
  key?: string;
  /** Runs on the person's own machine or network. */
  local?: boolean;
  /** Waits between tries, in milliseconds. */
  retryMs?: readonly number[];
}

const RETRY_MS = [1_000, 3_000, 8_000, 20_000];
/** A longer wait than this is for the person to decide on. */
const LONGEST_WAIT_MS = 60_000;
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);

/** Anything that looks like a key, and the key itself, never reaches a message. */
export function withoutKeys(text: string, key: string | undefined): string {
  const plain = key ? text.replaceAll(key, "[key]") : text;
  return plain.replace(/\b(sk|gsk|key|AIza)[-_]?[A-Za-z0-9_*.-]{12,}/g, "[key]");
}

/** What a provider says went wrong, in any of the shapes they use. */
export function problemText(body: unknown): string {
  const record = (Array.isArray(body) ? body[0] : body) as Record<string, unknown> | null;
  if (typeof record !== "object" || record === null) return "";
  const { error, message, detail } = record;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const inner = (error as Record<string, unknown>).message;
    if (typeof inner === "string") return inner;
  }
  if (typeof message === "string") return message;
  return typeof detail === "string" ? detail : "";
}

export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    const stop = () => {
      clearTimeout(timer);
      fail(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      done();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

export function retryWait(endpoint: Endpoint, attempt: number): number | undefined {
  const base = (endpoint.retryMs ?? RETRY_MS)[attempt];
  // Spread out, so that several requests turned away together do not come back together.
  return base === undefined ? undefined : base * (0.75 + Math.random() * 0.5);
}

function unreachable(endpoint: Endpoint): AiError {
  return endpoint.local
    ? new AiError(
        `${endpoint.name} does not answer at ${endpoint.baseUrl}. Start it and try again.`,
      )
    : new AiError(`${endpoint.name} cannot be reached. Check the internet connection.`, {
        retryable: true,
      });
}

async function failure(endpoint: Endpoint, response: Response): Promise<AiError> {
  const { status } = response;
  const text = (await response.text().catch(() => "")).slice(0, 20_000);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const said = withoutKeys(problemText(body), endpoint.key).slice(0, 500);
  const { name } = endpoint;
  if (status === 401)
    return new AiError(`${name} did not accept the key. Check it in the AI settings.`, { status });
  if (status === 402 || /insufficient_quota|credit balance/i.test(text))
    return new AiError(`The ${name} account has no credit left.${said ? ` (${said})` : ""}`, {
      status,
    });
  if (status === 429)
    return new AiError(`${name} is limiting requests at the moment. Try again in a minute.`, {
      status,
      retryable: true,
    });
  if (RETRY_STATUS.has(status))
    return new AiError(`${name} has a problem at the moment (${status}). Try again in a minute.`, {
      status,
      retryable: true,
    });
  return new AiError(`${name} refused the request (${status})${said ? `: ${said}` : "."}`, {
    status,
  });
}

/** One request, tried again when that can help. Resolves with a successful response only. */
export async function send(
  endpoint: Endpoint,
  path: string,
  init: { headers: Record<string, string>; body?: unknown },
  signal: AbortSignal,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let error: AiError;
    let asked: number | undefined;
    try {
      const response = await fetch(`${endpoint.baseUrl}${path}`, {
        method: init.body === undefined ? "GET" : "POST",
        headers: { ...init.headers, "Content-Type": "application/json" },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        // A key goes to the address it was given for and nowhere that address points on to.
        redirect: "error",
        signal,
        // Bun gives up after five minutes of silence, and a local model can take longer.
        ...({ timeout: false } as object),
      });
      if (response.ok) return response;
      const after = Number(response.headers.get("retry-after"));
      if (after > 0) asked = after * 1000;
      error = await failure(endpoint, response);
    } catch {
      signal.throwIfAborted();
      error = unreachable(endpoint);
    }
    const next = retryWait(endpoint, attempt);
    if (!error.retryable || next === undefined || (asked ?? 0) > LONGEST_WAIT_MS) throw error;
    await wait(Math.max(next, asked ?? 0), signal);
  }
}

export async function getJson<T>(
  endpoint: Endpoint,
  path: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<T> {
  // Somebody is looking at a dialog: one try, and the answer soon.
  const once = { ...endpoint, retryMs: [] };
  const limit = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  try {
    return (await (await send(once, path, { headers }, limit)).json()) as T;
  } catch (error) {
    if (error instanceof AiError) throw error;
    signal.throwIfAborted();
    throw new AiError(
      limit.aborted
        ? `${endpoint.name} took too long to answer.`
        : `${endpoint.name} answered with something that is not a list of models. Check the address.`,
    );
  }
}

/** The input of a call from the JSON the model wrote. Strict: half an input must not run. */
export function parseInput(json: string): { input: Record<string, unknown>; invalid?: string } {
  if (json.trim() === "") return { input: {} };
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value === "object" && value !== null && !Array.isArray(value))
      return { input: value as Record<string, unknown> };
  } catch {
    // Told to the model below.
  }
  return { input: {}, invalid: json };
}

export function parseEvent(data: string, name: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(data);
    if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
  } catch {
    // Said below.
  }
  throw new AiError(`${name} sent something that cannot be read.`, { retryable: true });
}

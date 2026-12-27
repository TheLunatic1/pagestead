/** What the loop and the providers say to each other. No provider's own format leaves its file. */

export interface Picture {
  mediaType: string;
  /** Base64, without a data: prefix. */
  data: string;
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  /** What the model wrote when it was not a JSON object. Such a call is answered, never run. */
  invalid?: string;
}

export interface ToolAnswer {
  id: string;
  name: string;
  text: string;
  isError: boolean;
  /** What the tool saw. A provider that takes no pictures from tools gets the words alone. */
  images?: Picture[];
}

export type Message =
  | { role: "user"; text: string; images?: Picture[] }
  | {
      role: "assistant";
      text: string;
      calls: ToolCall[];
      /**
       * The turn exactly as this provider wrote it (reasoning, signatures): what it wants back
       * unchanged on the next request. Only the adapter that made it reads it.
       */
      raw?: unknown;
    }
  | { role: "tool"; answers: ToolAnswer[] };

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the input: an object. */
  schema: Record<string, unknown>;
}

export interface Usage {
  input: number;
  output: number;
}

export type StopReason = "end" | "tools" | "length" | "refused";

export interface Turn {
  text: string;
  calls: ToolCall[];
  stop: StopReason;
  usage: Usage;
  raw?: unknown;
}

export interface TurnRequest {
  model: string;
  system: string;
  tools: ToolSpec[];
  messages: Message[];
}

/** Something to show while a turn is still being written. */
export type TurnEvent =
  | { type: "text"; delta: string }
  /** The model has started to write a call; its input is not there yet. */
  | { type: "call"; id: string; name: string };

export interface ModelInfo {
  id: string;
  name: string;
}

/** One wire format, bound to an address and a key. */
export interface Adapter {
  /** Ask for one turn. Yields as it is written and returns the whole of it. Throws `AiError`. */
  turn(request: TurnRequest, signal: AbortSignal): AsyncGenerator<TurnEvent, Turn>;
  /** The models there are to choose from, asked from the provider now. */
  models(signal: AbortSignal): Promise<ModelInfo[]>;
}

/** A failure whose message is written for the person in the chat. It never holds a key. */
export class AiError extends Error {
  /** The same request may work in a moment. */
  readonly retryable: boolean;
  readonly status: number | undefined;

  constructor(message: string, options: { retryable?: boolean; status?: number } = {}) {
    super(message);
    this.name = "AiError";
    this.retryable = options.retryable ?? false;
    this.status = options.status;
  }
}

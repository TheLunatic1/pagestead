import { AiError } from "./types.ts";

/** A model that says nothing at all for this long is not going to. Local ones think slowly. */
const SILENCE_MS = 10 * 60_000;

async function read<T>(pending: Promise<T>, silenceMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, fail) => {
        timer = setTimeout(
          () => fail(new AiError("The model stopped answering. Try again.")),
          silenceMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The data of each server-sent event. The bytes arrive cut anywhere: inside a character,
 * between a CR and its LF, in the middle of a field.
 */
export async function* sseData(
  body: ReadableStream<Uint8Array>,
  silenceMs = SILENCE_MS,
): AsyncGenerator<string, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let data: string[] = [];

  const take = function* (last: boolean): Generator<string> {
    for (;;) {
      const at = rest.search(/[\r\n]/);
      if (at === -1) break;
      // A CR at the very end may be half of a CRLF; the other half decides.
      if (rest[at] === "\r" && at === rest.length - 1 && !last) break;
      const line = rest.slice(0, at);
      rest = rest.slice(at + (rest[at] === "\r" && rest[at + 1] === "\n" ? 2 : 1));
      if (line === "") {
        if (data.length > 0) yield data.join("\n");
        data = [];
      } else if (line.startsWith("data:")) data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
    }
  };

  try {
    for (;;) {
      const part = await read(reader.read(), silenceMs);
      rest += part.done ? decoder.decode() : decoder.decode(part.value, { stream: true });
      // Some servers end without the blank line that closes the last event.
      if (part.done) rest += "\n\n";
      yield* take(part.done);
      if (part.done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

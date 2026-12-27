/** The `data` of each event of a server-sent event stream, as it arrives. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const take = (block: string): string =>
    block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      for (;;) {
        const end = /\r?\n\r?\n/.exec(buffer);
        if (!end) break;
        const data = take(buffer.slice(0, end.index));
        buffer = buffer.slice(end.index + end[0].length);
        if (data) yield data;
      }
      if (done) {
        const rest = take(buffer);
        if (rest) yield rest;
        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

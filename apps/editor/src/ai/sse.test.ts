import { describe, expect, it } from "vitest";
import { sseEvents } from "./sse.ts";

const bytes = new TextEncoder().encode(
  'data: {"a":1}\n\n: a comment\n\ndata: {"b":"é"}\r\n\r\nevent: x\ndata: one\ndata: two\n\ndata: last',
);

async function read(size: number): Promise<string[]> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size)
        controller.enqueue(bytes.slice(at, at + size));
      controller.close();
    },
  });
  const out: string[] = [];
  for await (const data of sseEvents(stream)) out.push(data);
  return out;
}

describe("sseEvents", () => {
  it("reads the same events however the stream is cut", async () => {
    for (let size = 1; size <= bytes.length; size++)
      expect(await read(size)).toEqual(['{"a":1}', '{"b":"é"}', "one\ntwo", "last"]);
  });
});

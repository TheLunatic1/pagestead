import { assertOutside } from "./webhooks.ts";

const TIMEOUT_MS = 30_000;
const MAX_HOPS = 4;

/**
 * Fetch a file somebody's data points to: never from inside this server's own network, however
 * often the address leads elsewhere, and never more than `maxBytes`.
 */
export async function fetchOutside(
  address: string,
  maxBytes: number,
  allowPrivate = process.env.CMS_ALLOW_PRIVATE_HOOKS === "1",
): Promise<Uint8Array> {
  let url = new URL(address);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; ; hop++) {
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("not a web address");
    if (!allowPrivate) await assertOutside(url);
    const response = await fetch(url, { redirect: "manual", signal });
    const next = response.headers.get("Location");
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel();
      if (hop === MAX_HOPS) throw new Error("it leads elsewhere too often");
      url = new URL(next, url);
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`it answered ${response.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response.body) {
      size += part.byteLength;
      if (size > maxBytes) throw new Error("it is too large");
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
}

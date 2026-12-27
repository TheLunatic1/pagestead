import { brotliCompressSync, constants as zlib } from "node:zlib";

type Bytes = Uint8Array<ArrayBuffer>;
export type Encoding = "br" | "gzip";

/** A response body that never changes, with what is worked out from it once. */
export interface Encoded {
  readonly body: Bytes;
  /** Strong validator of the uncompressed body, without quotes. */
  readonly tag: string;
  readonly variants: Map<Encoding, Bytes>;
}

const encoder = new TextEncoder();
/** Below this a compressed body saves less than its headers and the CPU time cost. */
const MIN_COMPRESS_BYTES = 1024;
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg\+xml)/;

export function encodedBody(source: string | Bytes): Encoded {
  const body = typeof source === "string" ? encoder.encode(source) : source;
  return {
    body,
    tag: new Bun.CryptoHasher("sha256").update(body).digest("base64url").slice(0, 22),
    variants: new Map(),
  };
}

/**
 * The best encoding the client accepts that this runtime can produce: Brotli, then gzip.
 * `q=0` means "not this one"; anything else is taken as acceptable, because between two
 * encodings a client accepts the smaller body is the better answer whatever its order.
 */
export function negotiate(header: string | null | undefined): Encoding | undefined {
  if (!header) return undefined;
  const accepted = new Set<string>();
  for (const part of header.toLowerCase().split(",")) {
    const [name = "", ...params] = part.split(";").map((piece) => piece.trim());
    const q = params.find((param) => param.startsWith("q="));
    if (q !== undefined && !(Number(q.slice(2)) > 0)) continue;
    accepted.add(name);
  }
  if (accepted.has("br")) return "br";
  return accepted.has("gzip") ? "gzip" : undefined;
}

function variant(encoded: Encoded, encoding: Encoding): Bytes {
  let bytes = encoded.variants.get(encoding);
  if (!bytes) {
    // Quality 5 is where Brotli already beats gzip's best while staying fast enough to
    // run on the first request after every edit; the result is kept for the next ones.
    bytes =
      encoding === "br"
        ? new Uint8Array(
            brotliCompressSync(encoded.body, {
              params: {
                [zlib.BROTLI_PARAM_QUALITY]: 5,
                [zlib.BROTLI_PARAM_SIZE_HINT]: encoded.body.byteLength,
              },
            }),
          )
        : new Uint8Array(Bun.gzipSync(encoded.body, { level: 6 }));
    encoded.variants.set(encoding, bytes);
  }
  return bytes;
}

/** Whether `If-None-Match` names this body, in any of its encodings. */
function matches(header: string | null, tag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header.split(",").some((candidate) => {
    const value = candidate.trim().replace(/^W\//, "").replace(/^"|"$/g, "");
    return value === tag || value === `${tag}-br` || value === `${tag}-gzip`;
  });
}

/** The answer to a conditional request for a file on disk, or undefined to send the file. */
export function notModified(
  request: Request,
  etag: string,
  headers: Record<string, string>,
): Response | undefined {
  const given = request.headers.get("if-none-match");
  if (!given?.split(",").some((candidate) => candidate.trim() === etag)) return undefined;
  return new Response(null, { status: 304, headers: { ...headers, ETag: etag } });
}

/**
 * Send an unchanging body: `304` when the client already has it, compressed when the
 * client can read that and the body is worth compressing, with an `ETag` either way.
 * An encoded body is a different sequence of bytes, so it gets a validator of its own.
 */
export function respond(
  request: Request,
  encoded: Encoded,
  init: { status?: number; type: string; headers?: Record<string, string> },
): Response {
  const status = init.status ?? 200;
  const compress =
    encoded.body.byteLength >= MIN_COMPRESS_BYTES && COMPRESSIBLE.test(init.type)
      ? negotiate(request.headers.get("accept-encoding"))
      : undefined;
  const headers: Record<string, string> = {
    ...init.headers,
    "Content-Type": init.type,
    ETag: `"${encoded.tag}${compress ? `-${compress}` : ""}"`,
    // Also when this response is not compressed: a cache must not hand it to a client
    // that asked differently.
    Vary: "Accept-Encoding",
  };
  if (status === 200 && matches(request.headers.get("if-none-match"), encoded.tag))
    return new Response(null, { status: 304, headers });
  const body = compress ? variant(encoded, compress) : encoded.body;
  if (compress) headers["Content-Encoding"] = compress;
  // Said outright because the answer to HEAD is made from this response without its
  // body, and must still state the length GET would send.
  headers["Content-Length"] = String(body.byteLength);
  return new Response(body, { status, headers });
}

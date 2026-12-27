import { validate } from "@pagestead/doc";
import * as fc from "fast-check";
import { expect, test } from "vitest";
import { validDocument } from "./arbitraries.ts";
import { canonicalize, parseSite, serializeSite } from "./index.ts";
import { isWellFormed } from "./util.ts";

// 2,000 cases by default; CMS_FC_RUNS=10000 for a long run.
const RUNS = Number(process.env.CMS_FC_RUNS ?? 2000);
const TIMEOUT = 60_000 + RUNS * 100;

test(
  "model -> files -> model is the identity, and files -> model -> files is byte-stable",
  async () => {
    await fc.assert(
      fc.property(validDocument, (doc) => {
        expect(validate(doc)).toEqual([]);
        const files = serializeSite(doc);
        for (const [path, text] of Object.entries(files)) {
          // Nothing a UTF-8, LF-only checkout would alter.
          expect(text.includes("\r"), path).toBe(false);
          expect(text.includes("\0"), path).toBe(false);
          expect(isWellFormed(text), path).toBe(true);
        }
        const back = parseSite(files);
        expect(back).toEqual(canonicalize(doc));
        expect(validate(back)).toEqual([]);
        expect(serializeSite(back)).toEqual(files);
      }),
      { numRuns: RUNS },
    );
  },
  TIMEOUT,
);

test(
  "files with their ids removed still parse to a valid document with stable output",
  async () => {
    await fc.assert(
      fc.property(validDocument, (doc) => {
        const files = serializeSite(doc);
        const bare = Object.fromEntries(
          Object.entries(files).map(([path, text]) => [
            path,
            path.endsWith(".html")
              ? text
                  .replace(/ data-(?:n|o)="[^"]*"/g, "")
                  .replace(/<meta name="cms:page"[^>]*>\n/, "")
              : text.replace(/ ?\/\* cms:(?:class|token) [^{}*]*\*\/\n?/g, ""),
          ]),
        );
        const foreign = parseSite(bare);
        expect(validate(foreign)).toEqual([]);
        // Derived ids depend on the files alone.
        expect(parseSite(bare)).toEqual(foreign);
        const written = serializeSite(foreign);
        const back = parseSite(written);
        expect(back).toEqual(canonicalize(foreign));
        expect(serializeSite(back)).toEqual(written);
      }),
      { numRuns: Math.ceil(RUNS / 4) },
    );
  },
  TIMEOUT,
);

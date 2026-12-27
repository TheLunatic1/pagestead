// Run as its own process by the stdio test: serves a one-page site until stdin closes.
import { serveStdio } from "../stdio.ts";
import { createTestSite } from "./site.ts";

await serveStdio(createTestSite().host);

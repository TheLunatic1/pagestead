import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  parseToCanvas,
  RUNTIME_KEY,
  type ToCanvas,
  wrap,
} from "../../packages/canvas-protocol/src/index.ts";
import { type ComponentMap, renderPageToHtml } from "../../packages/renderer/src/index.ts";
import {
  COMPONENT_MODULE,
  COMPONENT_NAME,
  COMPONENT_TAG,
  componentModuleSource,
  statCardFactory,
} from "./component.ts";
import { buildFixtures } from "./fixtures.ts";

/**
 * Builds what the parity spec serves: the published HTML of every fixture and the bridge
 * messages that make the canvas draw the same page. Run with Bun, in its own process,
 * because the renderer is TSX meant for React and Playwright compiles JSX for its own
 * component runner.
 *
 *   bun e2e/parity/build.ts --list      fixture ids as JSON on stdout
 *   bun e2e/parity/build.ts <out dir>   writes published/, canvas/ and code/
 */

const { doc, fixtures } = buildFixtures();
const target = process.argv[2];

if (target === undefined) {
  console.error("usage: bun e2e/parity/build.ts --list | <out dir>");
  process.exit(2);
}

if (target === "--list") {
  process.stdout.write(JSON.stringify(fixtures.map((fixture) => fixture.id)));
  process.exit(0);
}

// The React the renderer itself resolves: a second copy would make the component's
// elements foreign to the server render.
const rendererRequire = createRequire(
  path.resolve(import.meta.dirname, "../../packages/renderer/package.json"),
);
const react = rendererRequire("react") as { createElement: Parameters<typeof statCardFactory>[0] };
// The factory is typed without React, so that its source can run in the browser as it is.
const components: ComponentMap = {
  [COMPONENT_TAG]: statCardFactory(react.createElement) as ComponentMap[string],
};

/** Checked against the protocol's own schema, so a change to it fails here and not as a blank canvas. */
function message(value: ToCanvas): unknown {
  const wrapped = wrap(value);
  if (!parseToCanvas(wrapped)) throw new Error(`not a valid ${value.type} message`);
  return wrapped;
}

for (const folder of ["published", "canvas", "code"])
  mkdirSync(path.join(target, folder), { recursive: true });

for (const fixture of fixtures) {
  const failed: string[] = [];
  const html = renderPageToHtml(doc, fixture.pageId, {
    mode: "publish",
    components,
    onComponentError: (tag, error) => failed.push(`${tag}: ${String(error)}`),
  });
  if (failed.length > 0) throw new Error(`${fixture.id}: ${failed.join("; ")}`);
  writeFileSync(path.join(target, "published", `${fixture.id}.html`), html);

  const messages = [
    message({
      type: "init",
      doc,
      pageId: fixture.pageId,
      breakpointId: "base",
      selection: [],
    }),
  ];
  if (fixture.components)
    messages.push(
      message({
        type: "components",
        version: 1,
        module: COMPONENT_MODULE,
        components: [
          {
            tag: COMPONENT_TAG,
            name: COMPONENT_NAME,
            file: "code/components/StatCard.tsx",
            props: {},
            slot: true,
          },
        ],
      }),
    );
  writeFileSync(path.join(target, "canvas", `${fixture.id}.json`), JSON.stringify(messages));
}

writeFileSync(
  path.join(target, "code", path.posix.basename(COMPONENT_MODULE)),
  componentModuleSource(RUNTIME_KEY),
);

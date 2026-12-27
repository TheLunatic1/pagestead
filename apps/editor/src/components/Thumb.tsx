import { createRegistry } from "@pagestead/commands";
import { compileCss, compileSurroundings, compileTokens } from "@pagestead/css";
import type { StarterComponent } from "@pagestead/library";
import { PageRenderer } from "@pagestead/renderer";
import { type Document, emptyDocument } from "@pagestead/schema";
import { memo, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDoc } from "../session.ts";

const MAX_HEIGHT = 132;
const MIN_HEIGHT = 44;
/** The widest a component with no width of its own is laid out before it is scaled down. */
const ROOM = 960;

const FRAME_CSS = `
:host { display: block; position: relative; overflow: hidden; background: #fff; color: #111;
  font: 16px/1.5 ui-sans-serif, system-ui, sans-serif; }
.fit { position: absolute; top: 0; transform-origin: 0 0; box-sizing: border-box; padding: 12px; }
`;

/**
 * A miniature drawn in a shadow root: the site's rules (its classes, its tokens on
 * `:host`) style the miniature and nothing in the Studio around it.
 */
function Miniature(props: { css: string; width?: number; children: React.ReactNode }) {
  const host = useRef<HTMLDivElement | null>(null);
  const fit = useRef<HTMLDivElement | null>(null);
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  const [box, setBox] = useState({ scale: 1, left: 0, height: MIN_HEIGHT });

  useLayoutEffect(() => {
    const element = host.current;
    if (element) setRoot(element.shadowRoot ?? element.attachShadow({ mode: "open" }));
  }, []);

  useLayoutEffect(() => {
    const frame = host.current;
    const content = fit.current;
    if (!root || !frame || !content) return;
    const measure = () => {
      const width = content.offsetWidth || 1;
      const scale = Math.min(1, frame.clientWidth / width);
      const height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, content.offsetHeight * scale));
      const left = Math.max(0, (frame.clientWidth - width * scale) / 2);
      setBox((old) =>
        old.scale === scale && old.height === height && old.left === left
          ? old
          : { scale, left, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(content);
    return () => observer.disconnect();
  }, [root]);

  return (
    <div className="cmp-thumb" ref={host} style={{ height: box.height }} inert aria-hidden="true">
      {root &&
        createPortal(
          <>
            <style>{FRAME_CSS + props.css}</style>
            <div
              className="fit"
              ref={fit}
              style={{
                width: props.width ?? "max-content",
                maxWidth: props.width ?? ROOM,
                left: box.left,
                transform: `scale(${box.scale})`,
              }}
            >
              {props.children}
            </div>
          </>,
          root,
        )}
    </div>
  );
}

/** The site's rules for one scope, with the tokens on the miniature instead of the page. */
const scoped = (css: string): string => css.replaceAll(":root", ":host");

/** A component of the site as it looks now; it follows every edit of its master. */
export const ComponentThumb = memo(function ComponentThumb({ id }: { id: string }) {
  const doc = useDeferredValue(useDoc((current) => current));
  const css = useMemo(
    () => scoped(compileSurroundings(doc, id) + compileCss(doc, { mode: "canvas", pageId: id })),
    [doc, id],
  );
  if (!Object.hasOwn(doc.components, id)) return null;
  return (
    <Miniature css={css}>
      <PageRenderer doc={doc} pageId={id} mode="canvas" mount="inline" />
    </Miniature>
  );
});

const registry = createRegistry();
const starters = new Map<string, { doc: Document; pageId: string; css: string }>();

function starterPreview(starter: StarterComponent) {
  const hit = starters.get(starter.id);
  if (hit) return hit;
  const options = { actor: { kind: "system", id: "preview" }, permissions: "*" } as const;
  const page = registry.execute(
    "page.create",
    { path: "/", title: starter.name },
    { doc: emptyDocument(), ...options },
  );
  const { pageId, rootNodeId } = page.result as { pageId: string; rootNodeId: string };
  const { doc } = registry.execute(
    "node.insert",
    { parentId: rootNodeId, node: starter.node },
    { doc: page.doc, ...options },
  );
  const preview = { doc, pageId, css: compileCss(doc, { mode: "canvas" }) };
  starters.set(starter.id, preview);
  return preview;
}

/** A starter component before the site has it, in the site's own theme. */
export const StarterThumb = memo(function StarterThumb({ starter }: { starter: StarterComponent }) {
  const tokens = useDoc((doc) => scoped(compileTokens(doc)));
  const preview = starterPreview(starter);
  return (
    <Miniature css={tokens + preview.css} width={starter.previewWidth > ROOM ? ROOM : undefined}>
      <PageRenderer doc={preview.doc} pageId={preview.pageId} mode="canvas" mount="inline" />
    </Miniature>
  );
});

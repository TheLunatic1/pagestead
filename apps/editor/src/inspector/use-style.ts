import { type Document, type StyleDecl, styleDeclId, variantSourceId } from "@pagestead/schema";
import { useCallback, useMemo } from "react";
import { t } from "../i18n.ts";
import { localSource, type StyleState, useDoc, useUi } from "../session.ts";
import {
  mergeOrigins,
  resolveClass,
  resolveClassSide,
  resolveSide,
  resolveStyle,
  type ShorthandPart,
  type StyleOrigin,
} from "../style-origin.ts";
import { formatColor, parseCssColor } from "./color.ts";
import { expandBox } from "./css-values.ts";
import {
  activeClass,
  clearPreview,
  commitStyle,
  MIXED_SAMPLE,
  previewStyle,
  selectedElements,
  useInspector,
} from "./state.ts";

/**
 * A longhand read through the shorthand that may carry it (`padding-top` under `padding`).
 * Keep each one a constant: a new object every render would recompute the value every time.
 */
export interface Side {
  shorthand: string;
  part: ShorthandPart;
}

/** What is being styled, as the controls need it. */
export interface StyleScope {
  selection: readonly string[];
  /** The class being styled, as picked; `activeClass` decides whether it still applies. */
  classId: string | null;
  breakpointId: string;
  styleState: StyleState;
  /** The variant being restyled while its component is edited; null for the element itself. */
  variantId: string | null;
}

export function useScope(): StyleScope {
  const { selection, breakpointId, styleState, variantId } = useUi((s) => ({
    selection: s.selection,
    breakpointId: s.breakpointId,
    styleState: s.styleState,
    variantId: s.variantEdit,
  }));
  const classId = useInspector((s) => s.classId);
  return useMemo(
    () => ({ selection, classId, breakpointId, styleState, variantId }),
    [selection, classId, breakpointId, styleState, variantId],
  );
}

const variantViews = new WeakMap<Document, Map<string, Document>>();

/**
 * The document as an element looks in one variant: what the variant declares for each
 * element is laid over the element's own style, which is how the page shows it.
 */
function variantView(doc: Document, variantId: string): Document {
  let views = variantViews.get(doc);
  if (!views) {
    views = new Map();
    variantViews.set(doc, views);
  }
  const known = views.get(variantId);
  if (known) return known;
  const suffix = `.${variantId}`;
  const styles: Record<string, StyleDecl> = { ...doc.styles };
  for (const decl of Object.values(doc.styles)) {
    if (!decl.sourceId.endsWith(suffix)) continue;
    const nodeId = decl.sourceId.slice(0, -suffix.length);
    if (variantSourceId(nodeId, variantId) !== decl.sourceId || !doc.nodes[nodeId]) continue;
    const id = styleDeclId(nodeId, decl.breakpointId, decl.state, decl.property);
    styles[id] = { ...decl, id, sourceId: nodeId };
  }
  const view = { ...doc, styles };
  views.set(variantId, view);
  return view;
}

interface Resolved {
  value: string | undefined;
  origin: StyleOrigin["origin"];
  breakpointId: string | undefined;
  className: string | undefined;
  overriddenBy: StyleOrigin["overriddenBy"];
  mixed: boolean;
  /** The property itself is declared at exactly this breakpoint and state: reset has something to remove. */
  declared: boolean;
  here: string;
  from: string;
  /** The class being styled, by name; "" when the elements themselves are. */
  target: string;
}

/** Read one property for the scope. Pure, so it can run as a document selector. */
export function readStyle(
  doc: Document,
  scope: StyleScope,
  property: string,
  side?: Side,
): Resolved {
  const { breakpointId, styleState } = scope;
  const ids = selectedElements(doc, scope.selection);
  const classId = activeClass(doc, scope.selection, scope.classId);
  const sources = classId ? [classId] : ids.map((id) => localSource(id, scope.variantId));
  const shownDoc = scope.variantId === null || classId ? doc : variantView(doc, scope.variantId);
  let merged: ReturnType<typeof mergeOrigins>;
  if (classId) {
    const first = ids[0] === undefined ? undefined : doc.nodes[ids[0]];
    const shown = side
      ? resolveClassSide(
          doc,
          classId,
          breakpointId,
          styleState,
          property,
          side.shorthand,
          side.part,
        )
      : resolveClass(doc, classId, undefined, breakpointId, styleState, property);
    // Whether the element shows the class's value is about the property as written.
    const { overriddenBy } = resolveClass(doc, classId, first, breakpointId, styleState, property);
    merged = { ...shown, overriddenBy, mixed: false };
  } else {
    merged = mergeOrigins(
      ids.slice(0, MIXED_SAMPLE).map((id) => {
        const node = doc.nodes[id]!;
        return side
          ? resolveSide(
              shownDoc,
              node,
              breakpointId,
              styleState,
              property,
              side.shorthand,
              side.part,
            )
          : resolveStyle(shownDoc, node, breakpointId, styleState, property);
      }),
    );
  }
  const label = (id: string | undefined) =>
    id === undefined ? "" : (doc.breakpoints[id]?.label ?? id);
  return {
    value: merged.value,
    origin: merged.origin,
    breakpointId: merged.breakpointId,
    className: merged.className,
    overriddenBy: merged.overriddenBy,
    mixed: merged.mixed,
    declared: sources
      .slice(0, MIXED_SAMPLE)
      .some((id) => doc.styles[styleDeclId(id, breakpointId, styleState, property)] !== undefined),
    here: label(breakpointId),
    from: label(merged.breakpointId),
    target: classId ? (doc.styleSources[classId]?.name ?? "") : "",
  };
}

/** What one style control needs: the value, where it comes from, and how to change it. */
export interface StyleBinding extends Omit<Resolved, "here" | "from" | "target"> {
  property: string;
  /** What to show when nothing is declared: the browser's computed value, or "Mixed". */
  placeholder: string;
  /** Where the value comes from, in words. */
  title: string;
  preview(value: string): void;
  commit(value: string): void;
  reset(): void;
}

function originTitle(resolved: Resolved): string {
  if (resolved.mixed) return t("inspector.origin.mixed");
  let text: string;
  if (resolved.origin === "unset") text = t("inspector.origin.unset");
  else if (resolved.target !== "")
    text =
      resolved.origin === "local"
        ? t("inspector.origin.classLocal", { name: resolved.target, breakpoint: resolved.here })
        : t("inspector.origin.classInherited", {
            name: resolved.target,
            breakpoint: resolved.from,
          });
  else if (resolved.origin === "local")
    text = t("inspector.origin.local", { breakpoint: resolved.here });
  else if (resolved.origin === "inherited")
    text = t("inspector.origin.inherited", { breakpoint: resolved.from });
  else
    text =
      resolved.from === resolved.here || resolved.from === ""
        ? t("inspector.origin.class", { name: resolved.className ?? "" })
        : t("inspector.origin.classAt", {
            name: resolved.className ?? "",
            breakpoint: resolved.from,
          });
  if (resolved.overriddenBy === "element") text += ` · ${t("inspector.origin.overriddenElement")}`;
  if (resolved.overriddenBy === "class") text += ` · ${t("inspector.origin.overriddenClass")}`;
  return text;
}

/** The browser reports colors as rgb(); people know hex, and a picker opens in what it is given. */
function seen(property: string, computed: string): string {
  const color = property.endsWith("color") ? parseCssColor(computed) : null;
  if (!color) return computed;
  return color.a === 0 ? "transparent" : formatColor(color, "hex");
}

/**
 * One CSS property of whatever is being styled (the selected elements, or a class), at
 * the active breakpoint and state. A component using it re-renders only when this
 * property's value or origin changes.
 */
export function useStyle(property: string, side?: Side): StyleBinding {
  const scope = useScope();
  const select = useCallback(
    (doc: Document) => readStyle(doc, scope, property, side),
    [scope, property, side],
  );
  const resolved = useDoc(select);
  const first = scope.selection[0];
  const computed = useUi((s) =>
    s.computed !== null && s.computed.id === first ? s.computed.styles[property] : undefined,
  );
  // A color being dragged shows everywhere at once. Only colors: a number field counts
  // its drag from the value it was given, which must not move under it.
  const live = useUi((s) => (property.endsWith("color") ? s.live?.[property] : undefined));
  return useMemo(() => {
    const { here: _here, from: _from, target: _target, ...rest } = resolved;
    return {
      ...rest,
      ...(live === undefined ? {} : { value: live, mixed: false }),
      property,
      // The computed value is the element's: it says nothing about a class on its own.
      placeholder: resolved.mixed
        ? t("inspector.mixed")
        : resolved.target === ""
          ? seen(property, computed ?? "")
          : "",
      title: originTitle(resolved),
      preview: (value: string) => {
        // Back at the value the page already has: nothing is left to preview.
        if (!resolved.mixed && value === (resolved.value ?? "")) clearPreview();
        else previewStyle({ [property]: value });
      },
      commit: (value: string) => {
        const next = value.trim();
        // Declaring the value already in effect from elsewhere would only add noise.
        if (next !== "" && !resolved.mixed && !resolved.declared && next === resolved.value)
          clearPreview();
        else commitStyle({ [property]: next });
      },
      reset: () => commitStyle({ [property]: "" }),
    };
  }, [resolved, property, computed, live]);
}

/** The raw values of several properties, for editors that write them together. */
export function useValues<const P extends readonly string[]>(
  properties: P,
): Record<P[number], string> {
  const scope = useScope();
  const key = properties.join("|");
  const select = useCallback(
    (doc: Document) => {
      const out: Record<string, string> = {};
      for (const property of key.split("|"))
        out[property] = readStyle(doc, scope, property).value ?? "";
      return out;
    },
    [scope, key],
  );
  return useDoc(select) as Record<P[number], string>;
}

/**
 * A four-sided shorthand as one value: what all four sides share, or mixed. Setting it
 * writes the shorthand and clears the four longhands, so no side keeps an older value.
 */
export function useBox(
  shorthand: string,
  longhands: readonly [string, string, string, string],
): StyleBinding {
  const scope = useScope();
  const key = longhands.join("|");
  const select = useCallback(
    (doc: Document): Resolved => {
      const names = key.split("|");
      const sides = names.map((longhand, index) =>
        readStyle(doc, scope, longhand, {
          shorthand,
          part: (value) => expandBox(value)?.[index],
        }),
      );
      const whole = readStyle(doc, scope, shorthand);
      const [first] = sides;
      const same = sides.every((side) => !side.mixed && side.value === first?.value);
      const set =
        sides.find((side) => side.origin === "local") ?? sides.find((s) => s.origin !== "unset");
      return {
        ...(set ?? whole),
        value: same ? first?.value : undefined,
        mixed: !same,
        declared: whole.declared || sides.some((side) => side.declared),
      };
    },
    [scope, shorthand, key],
  );
  const resolved = useDoc(select);
  const first = scope.selection[0];
  const computed = useUi((s) =>
    s.computed !== null && s.computed.id === first ? s.computed.styles[shorthand] : undefined,
  );
  return useMemo(() => {
    const { here: _here, from: _from, target: _target, ...rest } = resolved;
    const cleared = Object.fromEntries(key.split("|").map((longhand) => [longhand, ""]));
    return {
      ...rest,
      property: shorthand,
      placeholder: resolved.mixed
        ? t("inspector.mixed")
        : resolved.target === ""
          ? (computed ?? "")
          : "",
      title: originTitle(resolved),
      preview: (value: string) => previewStyle({ [shorthand]: value }),
      commit: (value: string) => {
        commitStyle({ ...cleared, [shorthand]: value.trim() });
      },
      reset: () => {
        commitStyle({ ...cleared, [shorthand]: "" });
      },
    };
  }, [resolved, shorthand, key, computed]);
}

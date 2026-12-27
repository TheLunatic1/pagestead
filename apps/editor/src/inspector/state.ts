import type { BatchStep } from "@pagestead/commands";
import { classSource, isLeafKind } from "@pagestead/doc";
import { type Document, styleDeclId } from "@pagestead/schema";
import { t } from "../i18n.ts";
import { bridge, dispatch, dispatchAll, getDoc, localSource, notify, ui } from "../session.ts";
import { createStore, useSelector } from "../store.ts";
import { declarationProblem, type Supports } from "./css-text.ts";
import { expandBox } from "./css-values.ts";

/** Which side of a border the border controls are editing. */
export type BorderSide = "all" | "top" | "right" | "bottom" | "left";

export interface InspectorState {
  /** The class being styled; null styles the selected elements themselves. */
  classId: string | null;
  /** Sections folded shut, by name. Kept across selections: a layout is a habit. */
  closed: Readonly<Record<string, boolean>>;
  /** Sections whose advanced drawer is open, by name. */
  advanced: Readonly<Record<string, boolean>>;
  /** Editing one side of the margin or padding sets all four. */
  linked: Readonly<{ margin: boolean; padding: boolean; radius: boolean }>;
  borderSide: BorderSide;
  cssMode: "list" | "text";
}

const PREFS_KEY = "cms.studio.inspector.v1";

function loadPrefs(): Partial<InspectorState> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    if (typeof raw !== "object" || raw === null) return {};
    const { closed, advanced, cssMode } = raw as Record<string, unknown>;
    const flags = (value: unknown): Record<string, boolean> => {
      const out: Record<string, boolean> = {};
      if (typeof value === "object" && value !== null)
        for (const [key, on] of Object.entries(value)) if (on === true) out[key] = true;
      return out;
    };
    return {
      closed: flags(closed),
      advanced: flags(advanced),
      cssMode: cssMode === "text" ? "text" : "list",
    };
  } catch {
    // Private mode, or a value someone else wrote: the defaults are fine.
    return {};
  }
}

export const inspector = createStore<InspectorState>({
  classId: null,
  closed: {},
  advanced: {},
  linked: { margin: false, padding: false, radius: true },
  borderSide: "all",
  cssMode: "list",
  ...loadPrefs(),
});

inspector.subscribe(() => {
  const { closed, advanced, cssMode } = inspector.get();
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ closed, advanced, cssMode }));
  } catch {
    // Storage is full or blocked: the layout simply is not remembered.
  }
});

const subscribe = (listener: () => void) => inspector.subscribe(listener);

export function useInspector<R>(selector: (state: InspectorState) => R): R {
  return useSelector(subscribe, inspector.get, selector);
}

export function toggleSection(name: string): void {
  const closed = { ...inspector.get().closed, [name]: !inspector.get().closed[name] };
  inspector.set({ closed });
}

export function toggleAdvanced(name: string): void {
  const advanced = { ...inspector.get().advanced, [name]: !inspector.get().advanced[name] };
  inspector.set({ advanced });
}

// ---------------------------------------------------------------------------
// What is being styled

/** At most this many elements are read for "mixed"; an edit still reaches every one. */
export const MIXED_SAMPLE = 64;

/** The selected nodes that can carry style: elements and components, never text. */
export function selectedElements(doc: Document, selection: readonly string[]): string[] {
  return selection.filter((id) => {
    const node = doc.nodes[id];
    return node !== undefined && !isLeafKind(node.kind);
  });
}

/**
 * The class being styled, if the first selected element still carries it. Picking
 * another element that does not have the class goes back to styling the element.
 */
export function activeClass(
  doc: Document,
  selection: readonly string[],
  classId: string | null,
): string | null {
  if (classId === null || !classSource(doc, classId)) return null;
  const first = selectedElements(doc, selection)[0];
  return first !== undefined && doc.nodes[first]!.classes.includes(classId) ? classId : null;
}

/** The style sources an edit writes to: the class, or every selected element. */
export function styleSources(): string[] {
  const doc = getDoc();
  const { selection } = ui.get();
  const classId = activeClass(doc, selection, inspector.get().classId);
  return classId ? [classId] : selectedElements(doc, selection).map((id) => localSource(id));
}

export function setStyleTarget(classId: string | null): void {
  inspector.set({ classId });
}

// ---------------------------------------------------------------------------
// Writing

/**
 * The preview sheet of the canvas holds one rule for one element. With a state being
 * styled the canvas shows that state through a rule of weight (0,2,0); a preview written
 * as `[data-n]:not(#_)` outweighs it and still matches without the pointer being there.
 */
const STATE_PREVIEW = ":not(#_)";

/**
 * Show declarations on the canvas without committing them (scrubbing, dragging in the
 * color picker). A class has no element of its own, so its preview is drawn on the
 * first selected element; the commit then reaches every user of the class.
 */
export function previewStyle(declarations: Readonly<Record<string, string>>): void {
  const { selection, styleState } = ui.get();
  const id = selectedElements(getDoc(), selection)[0];
  if (id === undefined) return;
  ui.set({ scrubbing: true, live: { ...declarations } });
  bridge.post({
    type: "stylePreview",
    sourceId: id,
    state: styleState === "" ? "" : STATE_PREVIEW,
    declarations: { ...declarations },
  });
}

export function clearPreview(): void {
  bridge.post({ type: "stylePreviewClear" });
  ui.set({ scrubbing: false, live: null });
}

const supports: Supports = (property, value) =>
  typeof CSS === "undefined" || CSS.supports(property, value);

/** Whether `property: value` is CSS the browser accepts and the site can store. */
export function isValidDeclaration(property: string, value: string): boolean {
  return declarationProblem(property, value, supports) === null;
}

/**
 * Set declarations on what is being styled, at the active breakpoint and state; `make`
 * says what to set for each style source, given what that source declares there. An
 * empty value removes the declaration. Whatever the number of elements and properties,
 * it is one command or one batch: one undo step. A value that is not valid CSS is
 * reported and nothing at all is written. Returns whether the edit was accepted.
 */
export function commitStyleEach(
  make: (declared: (property: string) => string | undefined) => Readonly<Record<string, string>>,
  before: readonly BatchStep[] = [],
): boolean {
  const { breakpointId, styleState } = ui.get();
  const doc = getDoc();
  const steps: BatchStep[] = [...before];
  for (const sourceId of styleSources()) {
    const declared = (property: string) =>
      doc.styles[styleDeclId(sourceId, breakpointId, styleState, property)]?.value;
    const set: Record<string, string> = {};
    const unset: string[] = [];
    for (const [property, raw] of Object.entries(make(declared))) {
      const value = raw.trim();
      const current = declared(property);
      if (value === "") {
        if (current !== undefined) unset.push(property);
      } else if (current !== value) {
        if (!isValidDeclaration(property, value)) {
          notify(t("inspector.invalid", { property, value }), "error");
          clearPreview();
          return false;
        }
        set[property] = value;
      }
    }
    const where = { sourceId, breakpointId, state: styleState };
    if (Object.keys(set).length > 0)
      steps.push({ name: "style.set", input: { ...where, declarations: set } });
    if (unset.length > 0)
      steps.push({ name: "style.unset", input: { ...where, properties: unset } });
  }
  if (steps.length === 1) dispatch(steps[0]!.name, steps[0]!.input);
  else if (steps.length > 1) dispatchAll(steps);
  clearPreview();
  return true;
}

/** `before`: what has to happen first for the declarations to mean anything, in the same step. */
export function commitStyle(
  declarations: Readonly<Record<string, string>>,
  before: readonly BatchStep[] = [],
): boolean {
  return commitStyleEach(() => declarations, before);
}

/**
 * Set one side of a four-sided shorthand. Where the shorthand is declared in the same
 * place and would be printed after its longhands (`border-width` after
 * `border-top-width`), it would win over the side just set; it is then replaced by its
 * four longhands, so every side keeps the value it had.
 */
export function commitSide(
  shorthand: string,
  longhands: readonly [string, string, string, string],
  index: number,
  value: string,
): boolean {
  return commitStyleEach((declared) => {
    const longhand = longhands[index]!;
    const whole = declared(shorthand);
    if (whole === undefined || shorthand < longhand) return { [longhand]: value };
    const sides = expandBox(whole) ?? [whole, whole, whole, whole];
    const out: Record<string, string> = { [shorthand]: "" };
    longhands.forEach((name, at) => {
      out[name] = at === index ? value : (declared(name) ?? sides[at]!);
    });
    return out;
  });
}

// ---------------------------------------------------------------------------
// Classes on the selection

const idOf = (result: unknown): string | undefined =>
  typeof result === "object" && result !== null && "id" in result && typeof result.id === "string"
    ? result.id
    : undefined;

/** Put an existing class on every selected element that does not have it yet. */
export function addClass(classId: string): void {
  const doc = getDoc();
  // A class remembered from another element must not take over as the target just because it
  // was put on this one: what is being styled stays what it was.
  const remembered = inspector.get().classId;
  if (remembered !== null && activeClass(doc, ui.get().selection, remembered) === null)
    inspector.set({ classId: null });
  const steps: BatchStep[] = [];
  for (const id of selectedElements(doc, ui.get().selection)) {
    const classes = doc.nodes[id]!.classes;
    if (!classes.includes(classId))
      steps.push({ name: "node.setClasses", input: { id, classes: [...classes, classId] } });
  }
  if (steps.length === 1) dispatch(steps[0]!.name, steps[0]!.input);
  else if (steps.length > 1) dispatchAll(steps);
}

/** Create a class and put it on the selection, as one step. Returns its id, or undefined if refused. */
export function createClass(name: string): string | undefined {
  const doc = getDoc();
  const ids = selectedElements(doc, ui.get().selection);
  const steps: BatchStep[] = [{ name: "class.create", input: { name } }];
  for (const id of ids)
    steps.push({
      name: "node.setClasses",
      input: { id, classes: [...doc.nodes[id]!.classes, { $ref: "steps[0].result.id" }] },
    });
  return idOf(dispatchAll(steps)?.[0]);
}

/** Take a class off every selected element. The class itself stays in the site. */
export function removeClass(classId: string): void {
  const doc = getDoc();
  // A class remembered from another element must not take over as the target just because it
  // was put on this one: what is being styled stays what it was.
  const remembered = inspector.get().classId;
  if (remembered !== null && activeClass(doc, ui.get().selection, remembered) === null)
    inspector.set({ classId: null });
  const steps: BatchStep[] = [];
  for (const id of selectedElements(doc, ui.get().selection)) {
    const classes = doc.nodes[id]!.classes;
    if (classes.includes(classId))
      steps.push({
        name: "node.setClasses",
        input: { id, classes: classes.filter((other) => other !== classId) },
      });
  }
  if (inspector.get().classId === classId) inspector.set({ classId: null });
  if (steps.length === 1) dispatch(steps[0]!.name, steps[0]!.input);
  else if (steps.length > 1) dispatchAll(steps);
}

// ---------------------------------------------------------------------------
// Element settings

/** Set or remove (empty value) attributes on every selected element, as one step. */
export function setAttributes(values: Readonly<Record<string, string>>): void {
  const doc = getDoc();
  const steps: BatchStep[] = [];
  for (const id of selectedElements(doc, ui.get().selection)) {
    const props = doc.nodes[id]!.props;
    const set: Record<string, string> = {};
    const unset: string[] = [];
    for (const [name, value] of Object.entries(values)) {
      if (value === "") {
        if (Object.hasOwn(props, name)) unset.push(name);
      } else if (props[name] !== value) set[name] = value;
    }
    if (Object.keys(set).length + unset.length > 0)
      steps.push({ name: "node.setProps", input: { id, set, unset } });
  }
  if (steps.length === 1) dispatch(steps[0]!.name, steps[0]!.input);
  else if (steps.length > 1) dispatchAll(steps);
}

/** Change which HTML element every selected element is. */
export function setTag(tag: string): void {
  const doc = getDoc();
  const steps: BatchStep[] = selectedElements(doc, ui.get().selection)
    .filter((id) => doc.nodes[id]!.kind === "element" && doc.nodes[id]!.tag !== tag)
    .map((id) => ({ name: "node.setTag", input: { id, tag } }));
  if (steps.length === 1) dispatch(steps[0]!.name, steps[0]!.input);
  else if (steps.length > 1) dispatchAll(steps);
}

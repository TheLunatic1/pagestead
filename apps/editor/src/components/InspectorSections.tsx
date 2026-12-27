import { acceptsChildren, isSlotFill } from "@pagestead/canvas-protocol";
import { children, componentOf, instanceVariants, masterOf, propValues } from "@pagestead/doc";
import {
  BASE_BREAKPOINT,
  BIND_HTML,
  BIND_IF,
  type Component,
  type ComponentProp,
  type Document,
  type Node,
  styleDeclId,
  VARIANT_PROP,
} from "@pagestead/schema";
import { Button, IconButton, Input, Segmented, Select } from "@pagestead/ui";
import { PencilRuler, RotateCcw, Unlink, X } from "lucide-react";
import { useCallback } from "react";
import { useCan } from "../access/access.ts";
import { t } from "../i18n.ts";
import { ColorField } from "../inspector/ColorPicker.tsx";
import { Section } from "../inspector/rows.tsx";
import { dispatch, dispatchAll, editComponent, getDropContext, useDoc, useUi } from "../session.ts";
import { detachInstance } from "./actions.ts";

const PROP = /^props\.([a-z][a-z0-9-]*)$/;

/** The prop a binding reads, if it reads one. */
const boundProp = (expression: string | undefined): string | undefined =>
  expression === undefined ? undefined : PROP.exec(expression)?.[1];

/** What the master itself holds where a prop is bound: the value an instance starts from. */
function masterDefault(doc: Document, component: Component, name: string): string {
  for (const node of Object.values(doc.nodes)) {
    if (node.pageId !== component.id) continue;
    for (const [key, expression] of Object.entries(node.bindings)) {
      if (boundProp(expression) !== name) continue;
      if (key === "text") return node.text ?? "";
      if (key === BIND_IF) return "true";
      if (key === BIND_HTML) return children(doc, node.id)[0]?.text ?? "";
      const value = node.props[key];
      return typeof value === "string" ? value : "";
    }
  }
  return "";
}

interface PropValue extends ComponentProp {
  set: boolean;
  value: string;
  /** What shows while it is not set. */
  fallback: string;
}

interface InstanceInfo {
  componentId: string;
  name: string;
  props: PropValue[];
  groups: { group: string; chosen: string; options: { id: string; name: string }[] }[];
  others: { id: string; name: string }[];
  overridden: boolean;
}

function instanceInfo(doc: Document, id: string): InstanceInfo | null {
  const node = doc.nodes[id];
  const component = componentOf(doc, node);
  if (!node || !component) return null;
  const chosen = instanceVariants(component, node);
  const shown = propValues(component, {}, chosen);
  const groups = new Map<string, InstanceInfo["groups"][number]>();
  for (const variant of component.variants) {
    let entry = groups.get(variant.group);
    if (!entry) {
      entry = { group: variant.group, chosen: "", options: [] };
      groups.set(variant.group, entry);
    }
    entry.options.push({ id: variant.id, name: variant.name });
    if (chosen.includes(variant)) entry.chosen = variant.id;
  }
  const styled = Object.values(doc.styles).some((decl) => decl.sourceId === id);
  return {
    componentId: component.id,
    name: component.name,
    props: component.props.map((prop) => {
      const own = Object.hasOwn(node.props, prop.name) ? node.props[prop.name] : undefined;
      const set = typeof own === "string" || typeof own === "boolean";
      const fallback =
        shown[prop.name] === undefined
          ? masterDefault(doc, component, prop.name)
          : String(shown[prop.name]);
      return { ...prop, set, value: set ? String(own) : "", fallback };
    }),
    groups: [...groups.values()],
    others: Object.values(doc.components)
      .filter((other) => other.id !== component.id)
      .map((other) => ({ id: other.id, name: other.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    overridden:
      styled ||
      Object.hasOwn(node.props, VARIANT_PROP) ||
      component.props.some((prop) => Object.hasOwn(node.props, prop.name)),
  };
}

function ValueControl(props: {
  prop: PropValue;
  testId: string;
  onChange(value: string | boolean): void;
}) {
  const { prop, testId, onChange } = props;
  const label = prop.label ?? prop.name;
  switch (prop.type) {
    case "boolean": {
      const on = (prop.set ? prop.value : prop.fallback) !== "false";
      return (
        <span data-testid={testId} data-value={on ? "on" : "off"}>
          <Segmented
            ariaLabel={label}
            size="sm"
            value={on ? "on" : "off"}
            onChange={(next) => onChange(next === "on")}
            options={[
              { value: "on", label: t("inspector.instance.on") },
              { value: "off", label: t("inspector.instance.off") },
            ]}
          />
        </span>
      );
    }
    case "select":
      return (
        <Select
          ariaLabel={label}
          data-testid={testId}
          size="sm"
          value={prop.set ? prop.value : prop.fallback}
          placeholder="—"
          options={(prop.options ?? []).map((option) => ({ value: option, label: option }))}
          onChange={onChange}
        />
      );
    case "color":
      return (
        <ColorField
          ariaLabel={label}
          data-testid={testId}
          value={prop.value}
          placeholder={prop.fallback}
          onPreview={() => {}}
          onCommit={onChange}
        />
      );
    default:
      return (
        <Input
          aria-label={label}
          data-testid={testId}
          mono={prop.type === "image" || prop.type === "link"}
          value={prop.value}
          placeholder={prop.fallback}
          onCommit={onChange}
        />
      );
  }
}

/** One property with its value, marked and put back like a style. */
function PropRow(props: {
  prop: PropValue;
  /** Starts the test ids: `<scope>-prop-<name>`. */
  scope: string;
  onChange(value: string | boolean | null): void;
}) {
  const { prop, scope, onChange } = props;
  return (
    <div className="style-row" data-origin={prop.set ? "local" : "unset"}>
      <span className="origin-dot" data-origin={prop.set ? "local" : "unset"} />
      <span className="style-name" title={prop.name}>
        {prop.label ?? prop.name}
      </span>
      <div className="style-control">
        <ValueControl prop={prop} testId={`${scope}-prop-${prop.name}`} onChange={onChange} />
      </div>
      <IconButton
        className="style-reset"
        size="sm"
        label={t("inspector.reset", { property: prop.label ?? prop.name })}
        disabled={!prop.set}
        data-testid={`${scope}-prop-reset-${prop.name}`}
        onClick={() => onChange(null)}
      >
        <RotateCcw size={11} />
      </IconButton>
    </div>
  );
}

/**
 * An instance in the Inspector: the values this one use sets for the component's
 * properties, its variant, and the way to the component itself. A value set here is
 * marked like a local style and can be put back to the component's.
 */
export function InstanceSection({ id }: { id: string }) {
  const info = JSON.parse(
    useDoc(useCallback((doc: Document) => JSON.stringify(instanceInfo(doc, id)), [id])),
  ) as InstanceInfo | null;
  const design = useCan("design.write");
  if (!info) return null;
  const setProp = (name: string, value: string | boolean | null) =>
    dispatch("instance.setProp", { id, props: { [name]: value } });
  return (
    <Section name="instance" title={t("inspector.instance")}>
      <div
        className="cmp-insp-head"
        data-testid="instance-section"
        data-component={info.componentId}
      >
        <span className="cmp-chip" title={t("inspector.instance.of", { name: info.name })}>
          {info.name}
        </span>
        {design && (
          <>
            <Button
              size="sm"
              data-testid="instance-edit"
              onClick={() => editComponent(info.componentId)}
            >
              <PencilRuler size={12} />
              {t("inspector.instance.edit")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              title={t("inspector.instance.detach.title")}
              data-testid="instance-detach"
              onClick={() => detachInstance(id)}
            >
              <Unlink size={12} />
              {t("inspector.instance.detach")}
            </Button>
          </>
        )}
      </div>
      {design &&
        info.groups.map((entry) => (
          <div
            className="style-row"
            key={entry.group}
            data-origin={entry.chosen === "" ? "unset" : "local"}
          >
            <span className="origin-dot" data-origin={entry.chosen === "" ? "unset" : "local"} />
            <span className="style-name" title={entry.group}>
              {entry.group}
            </span>
            <div className="style-control">
              <Select
                ariaLabel={entry.group}
                size="sm"
                data-testid={`instance-variant-${entry.group}`}
                value={entry.chosen}
                options={[
                  { value: "", label: t("inspector.instance.default") },
                  ...entry.options.map((option) => ({ value: option.id, label: option.name })),
                ]}
                onChange={(variantId) =>
                  dispatch("instance.setVariant", {
                    id,
                    variantId: variantId === "" ? null : variantId,
                    group: entry.group,
                  })
                }
              />
            </div>
            <IconButton
              className="style-reset"
              size="sm"
              label={t("inspector.reset", { property: entry.group })}
              disabled={entry.chosen === ""}
              data-testid={`instance-variant-reset-${entry.group}`}
              onClick={() =>
                dispatch("instance.setVariant", { id, variantId: null, group: entry.group })
              }
            >
              <RotateCcw size={11} />
            </IconButton>
          </div>
        ))}
      {info.props.length === 0 && info.groups.length === 0 && (
        <p className="insp-note">{t("inspector.instance.noProps")}</p>
      )}
      {info.props.map((prop) => (
        <PropRow
          key={prop.name}
          scope="instance"
          prop={prop}
          onChange={(value) => setProp(prop.name, value)}
        />
      ))}
      {design && info.others.length > 0 && (
        <div className="style-row" data-origin="unset">
          <span className="origin-dot" data-origin="unset" />
          <span className="style-name">{t("inspector.instance.swap")}</span>
          <div className="style-control">
            <Select
              ariaLabel={t("inspector.instance.swap")}
              size="sm"
              data-testid="instance-swap"
              value={info.componentId}
              options={[
                { value: info.componentId, label: info.name },
                ...info.others.map((other) => ({ value: other.id, label: other.name })),
              ]}
              onChange={(componentId) =>
                componentId !== info.componentId && dispatch("instance.swap", { id, componentId })
              }
            />
          </div>
        </div>
      )}
      {design && (
        <>
          <div className="insp-buttons">
            <Button
              size="sm"
              disabled={!info.overridden}
              data-testid="instance-reset-all"
              onClick={() =>
                dispatch("instance.reset", { id, props: "all", variants: true, styles: true })
              }
            >
              <RotateCcw size={12} />
              {t("inspector.instance.resetAll")}
            </Button>
          </div>
          <p className="insp-note">{t("inspector.instance.styleNote")}</p>
        </>
      )}
    </Section>
  );
}

type Target = "text" | "html" | "show" | string;

interface MasterInfo {
  componentId: string;
  /** What of this element is a property already. */
  bound: { target: Target; prop: string }[];
  /** What could be made one with a click. */
  offers: { target: Target; type: ComponentProp["type"]; base: string; label: string }[];
  /** The colors that could be: the CSS property, and the value it has now. */
  colors: { property: string; value: string; base: string; label: string }[];
  slot: string | null;
  canSlot: boolean;
  props: (ComponentProp & { shown: string })[];
  variants: { id: string; name: string; props: Record<string, string> }[];
  /** Names a new property cannot have: the other properties', and the tokens'. */
  taken: string[];
  slots: string[];
}

const targetOf = (key: string): Target =>
  key === BIND_IF ? "show" : key === BIND_HTML ? "html" : key;

/** The CSS variable a value reads and what it falls back to: `var(--tone, red)`. */
const VAR = /^var\(\s*--([A-Za-z0-9_-]+)\s*,\s*(.*)\)$/s;

/**
 * A color prop is a CSS variable the master's styles read, with the color it has now as
 * the fallback: `color: var(--text-color, red)`. An instance that sets nothing looks as
 * before, and so does the component once the property is taken away again.
 */
function colorOffers(doc: Document, component: Component, id: string): MasterInfo["colors"] {
  const known = new Set(component.props.filter((p) => p.type === "color").map((p) => p.name));
  const own = (property: string) => doc.styles[styleDeclId(id, BASE_BREAKPOINT, "", property)];
  const background = own("background") && !own("background-color") ? "background" : null;
  const candidates = [
    { property: "color", none: "inherit", base: "text-color", label: "inspector.master.color" },
    {
      property: background ?? "background-color",
      none: "transparent",
      base: "background",
      label: "inspector.master.background",
    },
  ] as const;
  return candidates.flatMap(({ property, none, base, label }) => {
    const value = own(property)?.value ?? none;
    const read = VAR.exec(value);
    if (read && known.has(read[1]!)) return [];
    // What is left of a property that was removed is only its fallback.
    const orphan = read && !Object.values(doc.tokens).some((token) => token.name === read[1]);
    return [{ property, value: orphan ? read[2]! : value, base, label: t(label) }];
  });
}

function masterInfo(doc: Document, id: string): MasterInfo | null {
  const node = doc.nodes[id];
  const component = masterOf(doc, node);
  if (!node || !component || node.kind !== "element") return null;
  const tag = (node.tag ?? "div").toLowerCase();
  const kids = children(doc, id);
  const text: Node | undefined =
    kids.length === 1 && kids[0]!.kind === "text" ? kids[0] : undefined;
  const bound: MasterInfo["bound"] = [];
  for (const [key, expression] of Object.entries(node.bindings)) {
    const prop = boundProp(expression);
    if (prop !== undefined) bound.push({ target: targetOf(key), prop });
  }
  const textProp = boundProp(text?.bindings.text);
  if (textProp !== undefined) bound.push({ target: "text", prop: textProp });
  const has = (target: Target) => bound.some((entry) => entry.target === target);
  const offers: MasterInfo["offers"] = [];
  if (text && !has("text") && !has("html"))
    offers.push({
      target: "text",
      type: "text",
      base: /^h[1-6]$/.test(tag) ? "title" : tag === "a" || tag === "button" ? "label" : "text",
      label: t("inspector.master.text"),
    });
  if (tag === "img" && !has("src"))
    offers.push({
      target: "src",
      type: "image",
      base: "image",
      label: t("inspector.master.image"),
    });
  if (tag === "a" && !has("href"))
    offers.push({ target: "href", type: "link", base: "link", label: t("inspector.master.link") });
  if (text && !has("text") && !has("html"))
    offers.push({
      target: "html",
      type: "richtext",
      base: "text",
      label: t("inspector.master.html"),
    });
  const isRoot = doc.nodes[node.parentId ?? ""]?.parentId === null;
  if (!isRoot && !has("show"))
    offers.push({
      target: "show",
      type: "boolean",
      base: "show",
      label: t("inspector.master.show"),
    });
  const slot = component.slots.find((entry) => entry.nodeId === id)?.name ?? null;
  return {
    componentId: component.id,
    bound,
    offers,
    colors: colorOffers(doc, component, id),
    slot,
    canSlot: slot === null && !isRoot && !text && acceptsChildren(doc, id, getDropContext()),
    props: component.props.map((prop) => ({
      ...prop,
      shown: prop.default ?? masterDefault(doc, component, prop.name),
    })),
    variants: component.variants.map(({ id, name, props }) => ({ id, name, props })),
    taken: [
      ...component.props.map((prop) => prop.name),
      ...Object.values(doc.tokens).map((token) => token.name),
    ],
    slots: component.slots.map((entry) => entry.name),
  };
}

function unique(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * A text property that offers a list, from "Small, Medium, Large"; without one it is free
 * text again. What the component shows now is always among them, or it could not be chosen.
 */
function withChoices(prop: ComponentProp, text: string, shown: string): ComponentProp {
  const { options: _old, ...rest } = prop;
  const listed = text.split(",").map((entry) => entry.trim());
  const options = [...new Set(listed.filter((entry) => entry !== ""))];
  if (options.length === 0) return { ...rest, type: "text" };
  if (shown !== "" && !options.includes(shown)) options.unshift(shown);
  return { ...rest, type: "select", options };
}

/** What a new property is called on instances until it is renamed: `text-color`, "Text color". */
const labelOf = (name: string): string =>
  name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ");

const whatLabel = (target: Target): string =>
  target === "text"
    ? t("inspector.master.what.text")
    : target === "html"
      ? t("inspector.master.what.html")
      : target === "show"
        ? t("inspector.master.what.show")
        : t("inspector.master.what.attr", { name: target });

/**
 * An element of a component's master in the Inspector: what of it each instance may
 * set. One click makes its text, image or link a property, or the element a slot.
 */
export function MasterSection({ id }: { id: string }) {
  const info = JSON.parse(
    useDoc(useCallback((doc: Document) => JSON.stringify(masterInfo(doc, id)), [id])),
  ) as MasterInfo | null;
  const variantId = useUi((s) => s.variantEdit);
  if (!info) return null;
  const component = info.componentId;
  const variant = info.variants.find((entry) => entry.id === variantId);
  const list: ComponentProp[] = info.props.map(({ shown: _shown, ...prop }) => prop);
  const change = (name: string, next: (prop: ComponentProp) => ComponentProp) =>
    dispatch("component.setProps", {
      id: component,
      props: list.map((prop) => (prop.name === name ? next(prop) : prop)),
    });
  return (
    <Section name="master" title={t("inspector.master")}>
      <div data-testid="master-section" className="cmp-master">
        {info.bound.map((entry) => (
          <div
            className="cmp-bound"
            key={entry.target}
            data-testid={`master-bound-${entry.target}`}
          >
            <span className="origin-dot" data-origin="local" />
            <span>
              {t("inspector.master.bound", { what: whatLabel(entry.target), name: entry.prop })}
            </span>
            <IconButton
              size="sm"
              label={t("inspector.master.unbind", { name: entry.prop })}
              data-testid={`master-unbind-${entry.target}`}
              onClick={() =>
                dispatch("component.unbindProp", {
                  id: component,
                  nodeId: id,
                  target: entry.target,
                })
              }
            >
              <X size={12} />
            </IconButton>
          </div>
        ))}
        {(info.offers.length > 0 || info.colors.length > 0 || info.canSlot) && (
          <div className="insp-buttons cmp-offers">
            {info.offers.map((offer) => (
              <Button
                key={offer.target}
                size="sm"
                data-testid={`master-bind-${offer.target}`}
                onClick={() => {
                  const name = unique(offer.base, info.taken);
                  dispatch("component.bindProp", {
                    id: component,
                    nodeId: id,
                    target: offer.target,
                    prop: { name, type: offer.type, label: labelOf(name) },
                  });
                }}
              >
                {offer.label}
              </Button>
            ))}
            {info.colors.map((color) => (
              <Button
                key={color.property}
                size="sm"
                data-testid={`master-color-${color.base}`}
                onClick={() => {
                  const name = unique(color.base, info.taken);
                  dispatchAll([
                    {
                      name: "component.setProps",
                      input: {
                        id: component,
                        props: [...list, { name, type: "color", label: labelOf(name) }],
                      },
                    },
                    {
                      name: "style.set",
                      input: {
                        sourceId: id,
                        declarations: { [color.property]: `var(--${name}, ${color.value})` },
                      },
                    },
                  ]);
                }}
              >
                {color.label}
              </Button>
            ))}
            {info.canSlot && (
              <Button
                size="sm"
                data-testid="master-slot-make"
                onClick={() =>
                  dispatch("component.addSlot", {
                    id: component,
                    nodeId: id,
                    name: unique("content", info.slots),
                  })
                }
              >
                {t("inspector.master.slot.make")}
              </Button>
            )}
          </div>
        )}
        {info.slot !== null && (
          <div className="cmp-bound" data-testid="master-slot">
            <span className="origin-dot" data-origin="local" />
            <span>{t("inspector.master.slot.is", { name: info.slot })}</span>
            <IconButton
              size="sm"
              label={t("inspector.master.slot.remove")}
              data-testid="master-slot-remove"
              onClick={() => dispatch("component.removeSlot", { id: component, name: info.slot })}
            >
              <X size={12} />
            </IconButton>
          </div>
        )}
        <h4 className="ui-micro cmp-props-title">{t("inspector.master.props")}</h4>
        {info.props.length === 0 && <p className="insp-note">{t("inspector.master.props.none")}</p>}
        {info.props.map((prop) => (
          <div className="cmp-prop" key={prop.name} data-testid={`master-prop-${prop.name}`}>
            <code title={prop.type}>{prop.name}</code>
            <Input
              aria-label={t("inspector.master.prop.label", { name: prop.name })}
              value={prop.label ?? ""}
              placeholder={prop.name}
              onCommit={(label) =>
                change(prop.name, ({ label: _old, ...rest }) =>
                  label.trim() === "" ? rest : { ...rest, label: label.trim() },
                )
              }
            />
            <span className="ui-micro">{prop.type}</span>
            <IconButton
              size="sm"
              label={t("inspector.master.prop.remove", { name: prop.name })}
              data-testid={`master-prop-remove-${prop.name}`}
              onClick={() =>
                dispatch("component.setProps", {
                  id: component,
                  props: list.filter((other) => other.name !== prop.name),
                })
              }
            >
              <X size={12} />
            </IconButton>
            {(prop.type === "text" || prop.type === "select") && (
              <div className="cmp-choices">
                <Input
                  aria-label={t("inspector.master.prop.choices", { name: prop.name })}
                  data-testid={`master-prop-choices-${prop.name}`}
                  value={(prop.options ?? []).join(", ")}
                  placeholder={t("inspector.master.prop.choices.hint")}
                  onCommit={(text) =>
                    change(prop.name, (old) => withChoices(old, text, prop.shown))
                  }
                />
              </div>
            )}
          </div>
        ))}
        {variant && info.props.length > 0 && (
          <div data-testid="master-variant-values">
            <h4 className="ui-micro cmp-props-title">
              {t("inspector.master.variant", { name: variant.name })}
            </h4>
            <p className="insp-note">{t("inspector.master.variant.hint")}</p>
            {info.props.map(({ shown, ...prop }) => {
              const set = Object.hasOwn(variant.props, prop.name);
              return (
                <PropRow
                  key={prop.name}
                  scope="variant"
                  prop={{
                    ...prop,
                    set,
                    value: set ? variant.props[prop.name]! : "",
                    fallback: shown,
                  }}
                  onChange={(value) => {
                    const { [prop.name]: _old, ...rest } = variant.props;
                    dispatch("component.updateVariant", {
                      id: component,
                      variantId: variant.id,
                      props: value === null ? rest : { ...rest, [prop.name]: String(value) },
                    });
                  }}
                />
              );
            })}
          </div>
        )}
      </div>
    </Section>
  );
}

/** Which component section the Inspector shows for the selected node, if any. */
export function useComponentRole(id: string): "instance" | "master" | "slot" | null {
  const editing = useUi((s) => s.returnPageId !== null);
  return useDoc(
    useCallback(
      (doc: Document) => {
        const node = doc.nodes[id];
        if (!node) return null;
        if (componentOf(doc, node)) return "instance";
        if (isSlotFill(doc, node)) return "slot";
        return editing && node.kind === "element" && masterOf(doc, node) ? "master" : null;
      },
      [id, editing],
    ),
  );
}

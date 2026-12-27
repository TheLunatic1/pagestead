import { children, collectionOf, entryPage, entryScope, fieldOf, listQuery } from "@pagestead/doc";
import type { Collection, Document, Field, JsonValue, Node } from "@pagestead/schema";
import { Input, Select } from "@pagestead/ui";
import { useCallback } from "react";
import { t } from "../i18n.ts";
import { Section } from "../inspector/rows.tsx";
import { dispatch, dispatchAll, getDoc, useDoc } from "../session.ts";
import { labelOf } from "./FieldsDialog.tsx";

const OWN = "";

function Row(props: { name: string; set: boolean; children: React.ReactNode }) {
  return (
    <div className="style-row" data-origin={props.set ? "local" : "unset"}>
      <span className="origin-dot" data-origin={props.set ? "local" : "unset"} />
      <span className="style-name">{props.name}</span>
      <div className="style-control">{props.children}</div>
      <span className="style-reset" />
    </div>
  );
}

const of = (collection: Collection, ...types: Field["type"][]) =>
  collection.fields.filter((field) => types.includes(field.type));
const asOption = (field: Field) => ({ value: `entry.${field.name}`, label: labelOf(field) });

/** Props of a node with some changed; null takes one out. */
function setProps(node: Node, set: Record<string, JsonValue | null>): void {
  const props: Record<string, JsonValue> = {};
  const unset: string[] = [];
  for (const [name, value] of Object.entries(set))
    if (value === null) unset.push(name);
    else props[name] = value;
  dispatch("node.setProps", { id: node.id, set: props, unset });
}

/** Which entries a list shows, in what order, and how many. */
function ListRows({ node }: { node: Node }) {
  const collections = JSON.parse(
    useDoc((doc) =>
      JSON.stringify(
        Object.values(doc.collections).map(({ id, name }) => ({ value: id, label: name })),
      ),
    ),
  ) as { value: string; label: string }[];
  const list = listQuery(node);
  const collection = useDoc((doc) => collectionOf(doc, list?.collectionId));
  const around = useDoc(useCallback((doc: Document) => entryScope(doc, node.id), [node.id]));
  // As it is written, not as it is read: a filter that looks at the entry around the list
  // has no value of its own here.
  const written = Array.isArray(node.props.where) ? node.props.where[0] : undefined;
  const { entry } = (written ?? {}) as { entry?: JsonValue };
  const filter = list?.query.where?.[0] && {
    ...list.query.where[0],
    entry: typeof entry === "string" ? entry : undefined,
  };
  const one = around?.singular ?? around?.name ?? "";
  const setFilter = (
    next: { field: string; op: string; value?: JsonValue; entry?: string } | null,
  ) => setProps(node, { where: next ? [next as Record<string, JsonValue>] : null });
  /** What is most likely meant: entries that point to the one the list is drawn in. */
  const startFilter = (name: string) => {
    if (around && name === "id") {
      const refers = around.fields.find((field) => field.collection === collection?.id);
      return { field: name, op: "is", entry: refers?.name ?? "id" };
    }
    const points = collection && fieldOf(collection, name)?.collection;
    return points !== undefined && points === around?.id
      ? { field: name, op: "is", entry: "id" }
      : { field: name, op: "set" };
  };
  return (
    <>
      <Row name={t("content.bind.list")} set>
        <Select
          ariaLabel={t("content.bind.list")}
          size="sm"
          value={list?.collectionId ?? ""}
          placeholder={t("content.bind.list.pick")}
          options={collections}
          onChange={(id) =>
            setProps(node, { collection: id, sort: null, where: null, except: null })
          }
          data-testid="bind-collection"
        />
      </Row>
      {collection && (
        <>
          <Row name={t("content.bind.sort")} set={list?.query.sort !== undefined}>
            <Select
              ariaLabel={t("content.bind.sort")}
              size="sm"
              value={list?.query.sort ?? OWN}
              options={[
                { value: OWN, label: t("content.bind.sort.default") },
                ...of(
                  collection,
                  "text",
                  "number",
                  "date",
                  "datetime",
                  "select",
                  "boolean",
                ).flatMap((field) => [
                  {
                    value: field.name,
                    label: t("content.fields.sort.up", { name: labelOf(field) }),
                  },
                  {
                    value: `-${field.name}`,
                    label: t("content.fields.sort.down", { name: labelOf(field) }),
                  },
                ]),
              ]}
              onChange={(sort) => setProps(node, { sort: sort === OWN ? null : sort })}
              data-testid="bind-sort"
            />
          </Row>
          <Row name={t("content.bind.limit")} set={list?.query.limit !== undefined}>
            <Input
              type="number"
              min={1}
              aria-label={t("content.bind.limit")}
              placeholder={t("content.bind.limit.all")}
              value={list?.query.limit === undefined ? "" : String(list.query.limit)}
              onCommit={(text) => {
                const limit = Number(text);
                setProps(node, {
                  limit: text.trim() !== "" && Number.isInteger(limit) && limit > 0 ? limit : null,
                });
              }}
              data-testid="bind-limit"
            />
          </Row>
          <Row name={t("content.bind.filter")} set={filter !== undefined}>
            <Select
              ariaLabel={t("content.bind.filter")}
              size="sm"
              value={filter?.field ?? OWN}
              options={[
                { value: OWN, label: t("content.bind.filter.any") },
                ...collection.fields.map((field) => ({ value: field.name, label: labelOf(field) })),
                ...(around ? [{ value: "id", label: t("content.bind.filter.self") }] : []),
              ]}
              onChange={(field) => setFilter(field === OWN ? null : startFilter(field))}
              data-testid="bind-filter"
            />
          </Row>
          {filter && (
            <Row name="" set>
              <div className="bind-filter">
                <Select
                  ariaLabel={t("content.bind.filter")}
                  size="sm"
                  value={filter.op}
                  options={(["is", "not", "has", "gt", "lt", "set", "unset"] as const).map(
                    (op) => ({
                      value: op,
                      label: t(`content.bind.op.${op}`),
                    }),
                  )}
                  onChange={(op) =>
                    setFilter({
                      field: filter.field,
                      op,
                      ...(op === "set" || op === "unset"
                        ? {}
                        : filter.entry !== undefined
                          ? { entry: filter.entry }
                          : { value: filter.value ?? "" }),
                    })
                  }
                  data-testid="bind-filter-op"
                />
                {filter.op !== "set" && filter.op !== "unset" && around && (
                  <Select
                    ariaLabel={t("content.bind.filter.with")}
                    size="sm"
                    value={filter.entry ?? OWN}
                    options={[
                      { value: OWN, label: t("content.bind.filter.typed") },
                      { value: "id", label: t("content.bind.filter.this", { name: one }) },
                      ...around.fields
                        .filter((field) => !["image", "richtext", "json"].includes(field.type))
                        .map((field) => ({
                          value: field.name,
                          label: `${one} › ${labelOf(field)}`,
                        })),
                    ]}
                    onChange={(from) =>
                      setFilter({
                        field: filter.field,
                        op: filter.op,
                        ...(from === OWN ? { value: "" } : { entry: from }),
                      })
                    }
                    data-testid="bind-filter-entry"
                  />
                )}
                {filter.op !== "set" && filter.op !== "unset" && filter.entry === undefined && (
                  <Input
                    aria-label={t("content.bind.filter.value")}
                    placeholder={t("content.bind.filter.value")}
                    value={String(filter.value ?? "")}
                    onCommit={(value) => setFilter({ field: filter.field, op: filter.op, value })}
                    data-testid="bind-filter-value"
                  />
                )}
              </div>
            </Row>
          )}
          {around?.id === collection.id && (
            <Row name={t("content.bind.except")} set={node.props.except === true}>
              <Select
                ariaLabel={t("content.bind.except")}
                size="sm"
                value={node.props.except === true ? "out" : OWN}
                options={[
                  { value: OWN, label: t("content.bind.except.in") },
                  { value: "out", label: t("content.bind.except.out") },
                ]}
                onChange={(next) => setProps(node, { except: next === "out" ? true : null })}
                data-testid="bind-except"
              />
            </Row>
          )}
        </>
      )}
    </>
  );
}

/** The path an element's text shows, when it is one field and nothing else. */
function textPath(node: Node, kids: readonly Node[]): string {
  const html = node.bindings["cms:html"];
  if (html !== undefined) return html;
  const text = kids.length === 1 && kids[0]!.kind === "text" ? (kids[0]!.text ?? "") : "";
  return /^\s*\{\s*([\w.]+)\s*\}\s*$/.exec(text)?.[1] ?? OWN;
}

function setText(node: Node, collection: Collection, path: string): void {
  const doc = getDoc();
  const field = fieldOf(collection, path.replace(/^entry\./, ""));
  const steps = [];
  if (field?.type === "richtext")
    // The element holds what the entry says; text of its own would never show.
    dispatchAll([{ name: "node.bind", input: { id: node.id, set: { "cms:html": path } } }]);
  else {
    if (node.bindings["cms:html"] !== undefined)
      steps.push({ name: "node.bind", input: { id: node.id, set: { "cms:html": null } } });
    // Back to words of its own: what was shown until now is a place to start.
    const kids = children(doc, node.id);
    const shown = fieldOf(collection, textPath(node, kids).replace(/^entry\./, ""));
    const text = path === OWN ? (shown ? labelOf(shown) : t("content.type.text")) : `{${path}}`;
    const own = kids.find((kid) => kid.kind === "text");
    steps.push(
      own
        ? { name: "node.setText", input: { id: own.id, text } }
        : { name: "node.insert", input: { parentId: node.id, node: { kind: "text", text } } },
    );
    dispatchAll(steps);
  }
}

/**
 * What of an entry the selected element shows: offered wherever there is one to show,
 * inside a list and on a page made for entries.
 */
export function BindingSection({ id }: { id: string }) {
  const node = useDoc(useCallback((doc: Document) => doc.nodes[id], [id]));
  const kids = useDoc(useCallback((doc: Document) => children(doc, id), [id]));
  const collection = useDoc(useCallback((doc: Document) => entryScope(doc, id), [id]));
  const hasPage = useDoc((doc) =>
    Object.values(doc.pages).some((page) => page.collectionId === collection?.id),
  );
  if (!node) return null;
  if (node.kind === "collection-list")
    return (
      <Section name="content" title={t("content.bind.title")}>
        <ListRows node={node} />
      </Section>
    );
  if (!collection || node.parentId === null) return null;
  const tag = (node.tag ?? "div").toLowerCase();
  const bind = (set: Record<string, string | null>) => dispatch("node.bind", { id, set });
  const holdsText = tag !== "img" && kids.every((kid) => kid.kind === "text");
  const path = holdsText ? textPath(node, kids) : OWN;
  const texts = collection.fields.filter(
    (field) => !["image", "json", "reference"].includes(field.type),
  );
  const names = of(collection, "reference").flatMap((field) => {
    const other = collectionOf(getDoc(), field.collection);
    return (other ? of(other, "text", "longtext") : []).map((each) => ({
      value: `entry.${field.name}.${each.name}`,
      label: `${labelOf(field)} › ${labelOf(each)}`,
    }));
  });
  return (
    <Section name="content" title={t("content.bind.title")}>
      {holdsText && (
        <Row name={t("content.bind.text")} set={path !== OWN}>
          <Select
            ariaLabel={t("content.bind.text")}
            size="sm"
            value={path}
            options={[
              { value: OWN, label: t("content.bind.text.own") },
              ...texts.map(asOption),
              ...names,
            ]}
            onChange={(next) => setText(node, collection, next)}
            data-testid="bind-text"
          />
        </Row>
      )}
      {tag === "img" && (
        <Row name={t("content.bind.src")} set={node.bindings.src !== undefined}>
          <Select
            ariaLabel={t("content.bind.src")}
            size="sm"
            value={node.bindings.src ?? OWN}
            options={[
              { value: OWN, label: t("content.bind.src.own") },
              ...of(collection, "image").map(asOption),
            ]}
            onChange={(next) =>
              bind({ src: next || null, alt: next === OWN ? null : `${next}_alt` })
            }
            data-testid="bind-src"
          />
        </Row>
      )}
      {tag === "a" && (
        <Row name={t("content.bind.href")} set={node.bindings.href !== undefined}>
          <Select
            ariaLabel={t("content.bind.href")}
            size="sm"
            value={node.bindings.href ?? OWN}
            options={[
              { value: OWN, label: t("content.bind.href.own") },
              ...(hasPage ? [{ value: "entry.url", label: t("content.bind.href.page") }] : []),
              ...of(collection, "url", "file").map(asOption),
              ...of(collection, "reference")
                .filter((field) => entryPage(getDoc(), field.collection ?? "") !== undefined)
                .map((field) => ({
                  value: `entry.${field.name}.url`,
                  label: t("content.bind.href.other", { name: labelOf(field) }),
                })),
            ]}
            onChange={(next) => bind({ href: next || null })}
            data-testid="bind-href"
          />
        </Row>
      )}
      <Row name={t("content.bind.if")} set={node.bindings["cms:if"] !== undefined}>
        <Select
          ariaLabel={t("content.bind.if")}
          size="sm"
          value={node.bindings["cms:if"] ?? OWN}
          options={[
            { value: OWN, label: t("content.bind.if.always") },
            ...collection.fields.map((field) => ({
              value: `entry.${field.name}`,
              label: t("content.bind.if.field", { name: labelOf(field) }),
            })),
          ]}
          onChange={(next) => bind({ "cms:if": next || null })}
          data-testid="bind-if"
        />
      </Row>
      <p className="insp-note">{t("content.bind.note", { name: collection.name })}</p>
    </Section>
  );
}

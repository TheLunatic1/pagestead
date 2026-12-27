import {
  DEFAULT_PRESET_ID,
  type TokenUse,
  themePreset,
  tokenOrder,
  tokenUses,
} from "@pagestead/commands";
import { DARK_MODE, siteFonts, themePresetOf, tokenGroups } from "@pagestead/css";
import { styleOwner } from "@pagestead/doc";
import type { Document, Token } from "@pagestead/schema";
import {
  Button,
  Dialog,
  IconButton,
  Input,
  Menu,
  type MenuItem,
  NumberField,
  Popover,
  Select,
} from "@pagestead/ui";
import { GripVertical, MoreHorizontal, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, dispatchAll, getDoc, select, setPage, ui, useDoc } from "../session.ts";
import { ColorInput } from "./ColorInput.tsx";
import { fontOptions } from "./font-options.ts";
import { ShadowEditor } from "./ShadowEditor.tsx";
import { Confirm, InMode, Prompt, TOKEN_NAME } from "./shared.tsx";

type Kind = Token["kind"];

const KIND_ORDER: readonly Kind[] = [
  "color",
  "font",
  "font-size",
  "spacing",
  "radius",
  "shadow",
  "size",
  "other",
];

const NEW_VALUE: Record<Kind, string> = {
  color: "#888888",
  font: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  "font-size": "1rem",
  spacing: "16px",
  radius: "8px",
  shadow: "0 4px 12px rgba(0, 0, 0, 0.12)",
  size: "100px",
  other: "1",
};

interface Section {
  /** `kind:<kind>` for the tokens filed by kind, `group:<name>` for a named group. */
  key: string;
  label: string;
  kind: Kind | null;
  group: string | null;
  tokens: Token[];
}

function sectionsOf(tokens: readonly Token[], groups: Record<string, string>): Section[] {
  const byKind = new Map<Kind, Token[]>();
  const named = new Map<string, Token[]>();
  for (const token of tokens) {
    const group = Object.hasOwn(groups, token.id) ? groups[token.id]! : null;
    const map: Map<string, Token[]> = group === null ? byKind : named;
    const key = group ?? token.kind;
    const list = map.get(key);
    if (list) list.push(token);
    else map.set(key, [token]);
  }
  const sections: Section[] = [];
  for (const kind of KIND_ORDER) {
    const list = byKind.get(kind);
    if (list)
      sections.push({
        key: `kind:${kind}`,
        label: t(`theme.group.${kind}`),
        kind,
        group: null,
        tokens: list,
      });
  }
  for (const [group, list] of named)
    sections.push({ key: `group:${group}`, label: group, kind: null, group, tokens: list });
  return sections;
}

type DialogState =
  | { kind: "rename" | "group" | "delete" | "uses"; id: string }
  | { kind: "font"; id: string; mode: string | null }
  | null;

const update = (id: string, value: string) => dispatch("token.update", { id, value });
const updateMode = (id: string, mode: string, value: string | null) =>
  dispatch("token.update", { id, modes: { [mode]: value } });

function describeUse(use: TokenUse, doc: Document): string {
  if (use.kind === "siteCss") return t("theme.token.use.siteCss");
  if (use.kind === "pageCss")
    return t("theme.token.use.pageCss", { page: doc.pages[use.pageId]?.title ?? use.pageId });
  if (use.kind === "token") {
    const name = doc.tokens[use.tokenId]?.name ?? use.tokenId;
    return use.mode === null
      ? t("theme.token.use.token", { name })
      : t("theme.token.use.token.mode", { name, mode: use.mode });
  }
  if (use.kind === "component")
    return t("theme.token.use.component", {
      name: doc.components[use.componentId]?.name ?? use.componentId,
    });
  if (use.kind === "instance") return describeNode(doc, use.nodeId);
  const source = doc.styleSources[use.sourceId];
  if (source)
    return source.kind === "tag"
      ? t("theme.token.use.tag", { name: source.name })
      : t("theme.token.use.class", { name: source.name });
  return describeNode(doc, styleOwner(doc, use.sourceId) ?? use.sourceId);
}

function describeNode(doc: Document, id: string): string {
  const node = doc.nodes[id];
  const scope = node?.pageId ?? "";
  return t("theme.token.use.node", {
    tag: `<${node?.tag ?? "?"}>`,
    page: doc.pages[scope]?.title ?? doc.components[scope]?.name ?? "",
  });
}

/** The element to show for a use, when it is one element that uses the token. */
function usedBy(doc: Document, use: TokenUse) {
  if (use.kind === "instance") return doc.nodes[use.nodeId];
  return use.kind === "style" ? doc.nodes[styleOwner(doc, use.sourceId) ?? ""] : undefined;
}

function Uses({ id, onClose }: { id: string; onClose(): void }) {
  const doc = getDoc();
  const token = doc.tokens[id];
  const uses = useMemo(() => tokenUses(doc, id), [doc, id]);
  if (!token) return null;
  const go = (use: TokenUse) => {
    const node = usedBy(doc, use);
    if (!node) return;
    if (ui.get().pageId !== node.pageId) setPage(node.pageId);
    select([node.id]);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      data-testid="token-uses"
      title={
        uses.length === 0
          ? t("theme.token.uses.none", { name: token.name })
          : t("theme.token.uses.title", { name: token.name, count: uses.length })
      }
    >
      <ul className="theme-uses ui-scroll">
        {uses.map((use, index) => {
          const isNode = usedBy(doc, use) !== undefined;
          const label = describeUse(use, doc);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the list is rebuilt whole
            <li key={index}>
              {isNode ? (
                <button type="button" className="theme-use" onClick={() => go(use)}>
                  <span>{label}</span>
                  <code>{use.kind === "style" ? use.property : ""}</code>
                </button>
              ) : (
                <span className="theme-use">
                  <span>{label}</span>
                  <code>{use.kind === "style" ? use.property : ""}</code>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

function FontValue({
  token,
  mode,
  onCustom,
}: {
  token: Token;
  mode: string | null;
  onCustom(): void;
}) {
  const fonts = useDoc(siteFonts);
  const value = mode === null ? token.value : (token.modes[mode] ?? "");
  const CUSTOM = "\0custom";
  return (
    <Select
      size="sm"
      ariaLabel={t("theme.font.pick", { name: token.name })}
      value={value}
      data-testid={`token-font-${token.name}`}
      options={[...fontOptions(fonts, value), { value: CUSTOM, label: t("theme.font.custom") }]}
      onChange={(next) => {
        if (next === CUSTOM) onCustom();
        else if (mode === null) update(token.id, next);
        else updateMode(token.id, mode, next);
      }}
    />
  );
}

function ValueEditor({
  token,
  mode,
  onCustomFont,
}: {
  token: Token;
  mode: string | null;
  onCustomFont(): void;
}) {
  const value = mode === null ? token.value : (token.modes[mode] ?? "");
  const commit = (next: string) => {
    if (next === value) return;
    if (mode === null) update(token.id, next);
    else updateMode(token.id, mode, next);
  };
  const label =
    mode === null
      ? t("theme.token.light", { name: token.name })
      : t("theme.token.dark", { name: token.name });
  const testId = `token-${mode ?? "value"}-${token.name}`;
  if (token.kind === "color")
    return <ColorInput ariaLabel={label} value={value} onCommit={commit} data-testid={testId} />;
  if (token.kind === "font") return <FontValue token={token} mode={mode} onCustom={onCustomFont} />;
  if (token.kind === "font-size" || token.kind === "spacing" || token.kind === "radius")
    return (
      <NumberField
        ariaLabel={label}
        value={value}
        min={0}
        defaultUnit="px"
        units={["px", "rem", "em"]}
        onCommit={(next) => next !== "" && commit(next)}
        data-testid={testId}
      />
    );
  if (token.kind === "shadow")
    return (
      <Popover
        side="bottom"
        align="end"
        className="theme-shadow-pop"
        trigger={
          <button
            type="button"
            className="theme-shadow-open"
            aria-label={t("theme.shadow.edit", { name: token.name })}
            data-testid={`${testId}-open`}
          >
            <span className="theme-shadow-chip" style={{ boxShadow: value }} />
            <span className="theme-shadow-text">{value}</span>
          </button>
        }
      >
        <ShadowEditor value={value} onCommit={commit} data-testid={testId} />
      </Popover>
    );
  return (
    <Input
      mono
      aria-label={label}
      value={value}
      onCommit={(text) => commit(text.trim())}
      data-testid={testId}
    />
  );
}

/** What the token looks like, drawn with the token itself so the panel cannot lie. */
function Specimen({ token }: { token: Token }) {
  const ref = `var(--${token.name})`;
  if (token.kind === "font")
    return (
      <span className="theme-specimen theme-specimen--font" style={{ fontFamily: ref }}>
        {t("theme.specimen")}
      </span>
    );
  if (token.kind === "font-size")
    return (
      <span className="theme-specimen theme-specimen--size" style={{ fontSize: ref }}>
        {t("theme.specimen")}
      </span>
    );
  if (token.kind === "spacing")
    return (
      <span className="theme-specimen theme-specimen--space">
        <span style={{ width: ref }} />
      </span>
    );
  if (token.kind === "radius")
    return (
      <span
        className="theme-specimen theme-specimen--radius"
        style={{ borderTopLeftRadius: ref }}
      />
    );
  return null;
}

interface RowProps {
  token: Token;
  section: Section;
  showDark: boolean;
  presetName: string | null;
  dropBefore: boolean;
  onDialog(state: DialogState): void;
  onDragOver(id: string | null): void;
  onDrop(draggedId: string): void;
}

const DRAG_TYPE = "application/x-cms-token";

function Row({
  token,
  section,
  showDark,
  presetName,
  dropBefore,
  onDialog,
  onDragOver,
  onDrop,
}: RowProps) {
  const hasDark = Object.hasOwn(token.modes, DARK_MODE);
  const uses = useDoc((doc) => tokenUses(doc, token.id).length);
  const items: MenuItem[] = [
    {
      id: "rename",
      label: t("theme.token.rename"),
      onSelect: () => onDialog({ kind: "rename", id: token.id }),
    },
    {
      id: "uses",
      label: t("theme.token.uses", { count: uses }),
      onSelect: () => onDialog({ kind: "uses", id: token.id }),
    },
    {
      id: "group",
      label: t("theme.token.group"),
      onSelect: () => onDialog({ kind: "group", id: token.id }),
    },
    hasDark
      ? {
          id: "dark-remove",
          label: t("theme.token.dark.remove"),
          onSelect: () => updateMode(token.id, DARK_MODE, null),
        }
      : {
          id: "dark-add",
          label: t("theme.token.dark.add"),
          onSelect: () => updateMode(token.id, DARK_MODE, token.value),
        },
    ...(presetName !== null
      ? [
          {
            id: "reset",
            label: t("theme.token.reset", { preset: presetName }),
            onSelect: () => dispatch("token.reset", { id: token.id }),
          } satisfies MenuItem,
        ]
      : []),
    { type: "separator" },
    {
      id: "delete",
      label: t("theme.token.delete"),
      danger: true,
      onSelect: () => onDialog({ kind: "delete", id: token.id }),
    },
  ];
  const sideBySide = token.kind === "color";
  return (
    <li
      className="theme-row"
      data-kind={token.kind}
      data-drop={dropBefore || undefined}
      data-testid={`token-row-${token.name}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        onDragOver(token.id);
      }}
      onDrop={(event) => {
        const id = event.dataTransfer.getData(DRAG_TYPE);
        if (id === "") return;
        event.preventDefault();
        onDrop(id);
      }}
    >
      <div className="theme-row-main" data-side={sideBySide || undefined}>
        <span
          className="theme-grip"
          draggable
          role="img"
          aria-label={t("theme.token.drag", { name: token.name })}
          title={t("theme.token.drag", { name: token.name })}
          data-testid={`token-grip-${token.name}`}
          onDragStart={(event) => {
            event.dataTransfer.setData(DRAG_TYPE, token.id);
            event.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => onDragOver(null)}
        >
          <GripVertical size={12} />
        </span>
        <span className="theme-name" title={`--${token.name}`}>
          {token.name}
        </span>
        <InMode mode={null}>
          <ValueEditor
            token={token}
            mode={null}
            onCustomFont={() => onDialog({ kind: "font", id: token.id, mode: null })}
          />
        </InMode>
        {sideBySide &&
          showDark &&
          (hasDark ? (
            <InMode mode={DARK_MODE}>
              <ValueEditor
                token={token}
                mode={DARK_MODE}
                onCustomFont={() => onDialog({ kind: "font", id: token.id, mode: DARK_MODE })}
              />
            </InMode>
          ) : (
            <button
              type="button"
              className="theme-same"
              title={t("theme.token.dark.none", { name: token.name })}
              aria-label={t("theme.token.dark.none", { name: token.name })}
              onClick={() => updateMode(token.id, DARK_MODE, token.value)}
            >
              <Plus size={11} />
            </button>
          ))}
        <Menu
          align="end"
          items={items}
          trigger={
            <IconButton
              size="sm"
              label={t("theme.token.menu", { name: token.name })}
              data-testid={`token-menu-${token.name}`}
            >
              <MoreHorizontal size={13} />
            </IconButton>
          }
        />
      </div>
      {!sideBySide && hasDark && (
        <div className="theme-row-dark">
          <span className="ui-micro">{t("theme.col.dark")}</span>
          <InMode mode={DARK_MODE}>
            <ValueEditor
              token={token}
              mode={DARK_MODE}
              onCustomFont={() => onDialog({ kind: "font", id: token.id, mode: DARK_MODE })}
            />
          </InMode>
        </div>
      )}
      <Specimen token={token} />
      {section.kind === null && (
        <span className="ui-micro theme-kind">{t(`theme.kind.${token.kind}`)}</span>
      )}
    </li>
  );
}

function AddToken({ section }: { section: Section }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>(section.kind ?? "other");
  const [value, setValue] = useState(NEW_VALUE[section.kind ?? "other"]);
  const taken = useDoc((doc) => Object.values(doc.tokens).some((token) => token.name === name));
  const ready = TOKEN_NAME.test(name) && !taken;
  const create = () => {
    if (!ready) return;
    const made = dispatch("token.create", {
      name,
      kind,
      value,
      ...(section.group !== null ? { group: section.group } : {}),
    });
    if (made === undefined) return;
    setOpen(false);
    setName("");
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      trigger={
        <IconButton
          size="sm"
          label={t("theme.add", { group: section.label })}
          data-testid={`token-add-${section.key}`}
        >
          <Plus size={13} />
        </IconButton>
      }
    >
      <form
        className="form-pop"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <label className="ui-micro" htmlFor={`token-new-${section.key}`}>
          {t("theme.add.name")}
        </label>
        <Input
          id={`token-new-${section.key}`}
          mono
          autoFocus
          value={name}
          onChange={setName}
          invalid={name !== "" && !ready}
          title={t("theme.add.name.hint")}
          data-testid="token-new-name"
        />
        {section.kind === null && (
          <Select
            size="sm"
            ariaLabel={t("theme.add.kind")}
            value={kind}
            onChange={(next) => {
              setKind(next as Kind);
              setValue(NEW_VALUE[next as Kind]);
            }}
            options={KIND_ORDER.map((entry) => ({ value: entry, label: t(`theme.kind.${entry}`) }))}
          />
        )}
        <label className="ui-micro" htmlFor={`token-new-value-${section.key}`}>
          {t("theme.add.value")}
        </label>
        <Input
          id={`token-new-value-${section.key}`}
          mono
          value={value}
          onChange={setValue}
          data-testid="token-new-value"
        />
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={!ready}
          data-testid="token-new-create"
        >
          {t("theme.add.create")}
        </Button>
      </form>
    </Popover>
  );
}

export function TokensView({ onBrowsePresets }: { onBrowsePresets(): void }) {
  const tokens = useDoc(tokenOrder);
  const groups = useDoc(tokenGroups);
  const presetId = useDoc(themePresetOf);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const sections = useMemo(() => sectionsOf(tokens, groups), [tokens, groups]);
  const preset = themePreset(presetId ?? DEFAULT_PRESET_ID);
  const showDark = tokens.some((token) => Object.hasOwn(token.modes, DARK_MODE));
  const active = dialog ? tokens.find((token) => token.id === dialog.id) : undefined;
  const close = () => setDialog(null);

  if (tokens.length === 0)
    return (
      <div className="theme-empty">
        <p>{t("theme.empty")}</p>
        <Button
          variant="primary"
          onClick={() => dispatch("theme.applyPreset", { preset: DEFAULT_PRESET_ID })}
          data-testid="theme-start"
        >
          {t("theme.empty.start")}
        </Button>
        <Button variant="ghost" onClick={onBrowsePresets}>
          {t("theme.empty.browse")}
        </Button>
      </div>
    );

  const drop = (section: Section, dragged: string, beforeId: string | null) => {
    setDropId(null);
    const token = tokens.find((entry) => entry.id === dragged);
    if (!token || dragged === beforeId) return;
    const from = Object.hasOwn(groups, token.id) ? groups[token.id]! : null;
    // Sections by kind hold one kind each; a named group takes any token.
    if (section.kind !== null && section.kind !== token.kind) return;
    const steps = [];
    if (from !== section.group)
      steps.push({ name: "token.group", input: { ids: [token.id], group: section.group } });
    steps.push({ name: "token.reorder", input: { id: token.id, beforeId } });
    dispatchAll(steps);
  };

  return (
    <div className="theme-tokens">
      {sections.map((section) => (
        <section
          key={section.key}
          className="theme-section"
          data-testid={`token-section-${section.key}`}
        >
          <header className="theme-section-head">
            <h3 className="ui-panel-title">{section.label}</h3>
            {section.kind === "color" && showDark && (
              <span className="theme-cols ui-micro">
                <span>{t("theme.col.light")}</span>
                <span>{t("theme.col.dark")}</span>
              </span>
            )}
            <AddToken section={section} />
          </header>
          <ul
            className="theme-rows"
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault();
            }}
            onDrop={(event) => {
              const id = event.dataTransfer.getData(DRAG_TYPE);
              if (id === "" || event.defaultPrevented) return;
              event.preventDefault();
              drop(section, id, null);
            }}
          >
            {section.tokens.map((token) => (
              <Row
                key={token.id}
                token={token}
                section={section}
                showDark={showDark}
                presetName={
                  preset?.tokens.some((entry) => entry.name === token.name) ? preset.name : null
                }
                dropBefore={dropId === token.id}
                onDialog={setDialog}
                onDragOver={setDropId}
                onDrop={(dragged) => drop(section, dragged, token.id)}
              />
            ))}
          </ul>
        </section>
      ))}

      {dialog?.kind === "uses" && <Uses id={dialog.id} onClose={close} />}
      <Prompt
        open={dialog?.kind === "rename" && active !== undefined}
        title={t("theme.token.rename.title", { name: active?.name ?? "" })}
        description={t("theme.token.rename.hint", { name: active?.name ?? "" })}
        label={t("theme.add.name")}
        initial={active?.name ?? ""}
        confirm={t("theme.token.rename.confirm")}
        problem={(text) =>
          !TOKEN_NAME.test(text) ||
          tokens.some((token) => token.name === text && token.id !== active?.id)
            ? t("theme.add.name.hint")
            : null
        }
        onClose={close}
        onSubmit={(name) => active && dispatch("token.rename", { id: active.id, name })}
        data-testid="token-rename"
      />
      <Prompt
        open={dialog?.kind === "group" && active !== undefined}
        title={t("theme.token.group.title", { name: active?.name ?? "" })}
        description={t("theme.token.group.hint")}
        label={t("theme.token.group")}
        initial={active && Object.hasOwn(groups, active.id) ? groups[active.id]! : ""}
        confirm={t("theme.token.group.confirm")}
        allowEmpty
        onClose={close}
        onSubmit={(group) =>
          active &&
          dispatch("token.group", { ids: [active.id], group: group === "" ? null : group })
        }
        data-testid="token-group"
      />
      <Prompt
        open={dialog?.kind === "font" && active !== undefined}
        title={t("theme.font.pick", { name: active?.name ?? "" })}
        label={t("theme.font.custom")}
        initial={
          active && dialog?.kind === "font"
            ? dialog.mode === null
              ? active.value
              : (active.modes[dialog.mode] ?? "")
            : ""
        }
        confirm={t("theme.token.group.confirm")}
        onClose={close}
        onSubmit={(value) => {
          if (!active || dialog?.kind !== "font") return;
          if (dialog.mode === null) update(active.id, value);
          else updateMode(active.id, dialog.mode, value);
        }}
        data-testid="token-font-custom"
      />
      <DeleteToken token={dialog?.kind === "delete" ? active : undefined} onClose={close} />
    </div>
  );
}

function DeleteToken({ token, onClose }: { token: Token | undefined; onClose(): void }) {
  const count = useDoc((doc) => (token ? tokenUses(doc, token.id).length : 0));
  return (
    <Confirm
      open={token !== undefined}
      title={t("theme.token.delete.title", { name: token?.name ?? "" })}
      description={
        count === 0 ? t("theme.token.delete.unused") : t("theme.token.delete.used", { count })
      }
      confirm={count === 0 ? t("theme.token.delete.confirm") : t("theme.token.delete.detach")}
      onClose={onClose}
      onConfirm={() =>
        token &&
        dispatch("token.remove", { id: token.id, inUse: count === 0 ? "refuse" : "detach" })
      }
      data-testid="token-delete"
    />
  );
}

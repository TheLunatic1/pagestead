import { type ComponentInfo, defaultProps } from "@pagestead/canvas-protocol";
import { createRegistry } from "@pagestead/commands";
import { compileCss } from "@pagestead/css";
import {
  ELEMENT_GROUPS,
  families,
  LIBRARY,
  type LibraryFamily,
  type LibraryItem,
  libraryNode,
  previewHeight,
  SECTION_GROUPS,
  variantOf,
} from "@pagestead/library";
import { PageRenderer } from "@pagestead/renderer";
import { type Document, emptyDocument } from "@pagestead/schema";
import { Button, Input, Menu, type MenuItem, Popover, Tabs } from "@pagestead/ui";
import {
  Braces,
  ChevronDown,
  Eye,
  EyeOff,
  FolderCog,
  MoreHorizontal,
  Package,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCan } from "../access/access.ts";
import {
  addState,
  chooseGroup,
  chooseVariant,
  noteUsed,
  themeVariables,
  togglePinned,
  useAddState,
} from "../add-state.ts";
import { emptyContainerTarget, fillsWidth, isWholeSection } from "../add-target.ts";
import { openCode } from "../code/state.ts";
import { ComponentTiles, useFindsComponent } from "../components/ComponentsPanel.tsx";
import { CONTENT_GROUP, CONTENT_ITEM, listItem, sampleEntries } from "../content/design.ts";
import { postPreview } from "../drag-preview.ts";
import { type MessageKey, t } from "../i18n.ts";
import { openImport } from "../imports/state.ts";
import {
  bridge,
  getDoc,
  insertItem,
  layersDrop,
  primary,
  requestDrop,
  type UiState,
  ui,
  useDoc,
  useUi,
} from "../session.ts";
import {
  asLibraryItem,
  isOwnItemId,
  orderedCategories,
  ownIdOf,
  setHidden,
  useLibrary,
} from "../user-library.ts";

const DRAG_THRESHOLD = 4;

interface Preview {
  doc: Document;
  pageId: string;
  css: string;
}

const previews = new Map<string, Preview>();
const previewRegistry = createRegistry();

/**
 * A throwaway document holding just this item, built with the same commands as a real
 * insert. Undefined for an item that cannot be inserted (a saved one edited by hand).
 */
function previewOf(item: LibraryItem): Preview | undefined {
  try {
    return buildPreview(item);
  } catch {
    return undefined;
  }
}

function buildPreview(item: LibraryItem): Preview {
  const hit = previews.get(item.id);
  if (hit) return hit;
  let doc = emptyDocument();
  // A list of the site's own content is drawn with that content, and changes with it.
  const collection =
    item.group === CONTENT_GROUP
      ? getDoc().collections[item.id.slice(CONTENT_ITEM.length)]
      : undefined;
  if (collection)
    doc = {
      ...doc,
      collections: { [collection.id]: collection },
      entries: sampleEntries(getDoc(), collection),
    };
  const run = (name: string, input: unknown) => {
    const result = previewRegistry.execute(name, input, {
      doc,
      actor: { kind: "system", id: "preview" },
      permissions: "*",
    });
    doc = result.doc;
    return result.result;
  };
  const page = run("page.create", { path: "/", title: item.name }) as {
    pageId: string;
    rootNodeId: string;
  };
  run("node.insert", { parentId: page.rootNodeId, node: libraryNode(item, doc) });
  const preview = { doc, pageId: page.pageId, css: compileCss(doc, { mode: "canvas" }) };
  if (!collection) previews.set(item.id, preview);
  return preview;
}

const MEASURED_KEY = "cms.addPanel.previewHeights";

/** Heights measured here for items the library has no stored height for, kept across visits. */
const measuredHeights: Map<string, number> = (() => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(MEASURED_KEY) ?? "{}");
    return new Map(
      Object.entries(stored as Record<string, unknown>).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    );
  } catch {
    return new Map();
  }
})();

function rememberHeight(key: string, height: number): void {
  if (measuredHeights.get(key) === height) return;
  measuredHeights.set(key, height);
  // A person's own library is small; the oldest entries go first if it ever is not.
  while (measuredHeights.size > 500) {
    const oldest = measuredHeights.keys().next().value;
    if (oldest === undefined) break;
    measuredHeights.delete(oldest);
  }
  try {
    localStorage.setItem(MEASURED_KEY, JSON.stringify(Object.fromEntries(measuredHeights)));
  } catch {
    // Without storage it is measured again next time.
  }
}

/** A short, stable name for what an own item looks like now: an edit gives it a new one. */
function contentKey(item: LibraryItem): string {
  const text = JSON.stringify(item.node);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return `${item.id}:${text.length}:${hash}`;
}

const boxHeight = (natural: number, scale: number) =>
  Math.min(150, Math.max(36, Math.round(natural * scale)));

/**
 * The item itself, drawn by the page renderer and scaled down. It is laid out at the
 * item's natural width so the miniature has the proportions of the real thing, and in
 * the site's own theme (`theme`: its tokens as custom properties).
 *
 * Only thumbnails near the visible part of the list are mounted: one that scrolls far
 * away is taken down again, so a library of a few hundred items costs what a screenful
 * costs.
 *
 * The box has its height before the thumbnail is drawn, and keeps it: a built-in item's
 * comes from the library's stored heights, so a tile never moves under the pointer while
 * the list fills in. Only an item with no known height (a person's own, the first time
 * it is shown) is measured, once, and remembered.
 */
const Thumbnail = memo(function Thumbnail({
  item,
  theme,
}: {
  item: LibraryItem;
  theme: Record<string, string>;
}) {
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const builtIn = previewHeight(item.id);
  const key = useMemo(() => (builtIn === undefined ? contentKey(item) : ""), [builtIn, item]);
  const [measured, setMeasured] = useState(() => measuredHeights.get(key));
  const natural = builtIn ?? measured;
  const [scale, setScale] = useState(0.2);

  useEffect(() => {
    const element = outer.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
      { rootMargin: "400px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The scale follows the tile's width, drawn or not, so the reserved height is right
  // from the first paint.
  useLayoutEffect(() => {
    const frame = outer.current;
    if (!frame) return;
    const measure = () => setScale(frame.clientWidth / item.previewWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [item.previewWidth]);

  useLayoutEffect(() => {
    const content = inner.current;
    if (!visible || !content || natural !== undefined) return;
    const height = content.offsetHeight;
    if (height <= 0) return;
    rememberHeight(key, height);
    setMeasured(height);
  }, [visible, natural, key]);

  const box = { scale, height: boxHeight(natural ?? 300, scale) };
  const preview = useMemo(() => (visible ? previewOf(item) : undefined), [visible, item]);
  return (
    <div
      className="thumb"
      ref={outer}
      style={{ height: box.height, ...theme }}
      data-mounted={preview ? "" : undefined}
      aria-hidden="true"
    >
      {preview && (
        <div
          className="thumb-page"
          ref={inner}
          inert
          style={{ width: item.previewWidth, transform: `scale(${box.scale})` }}
        >
          <style>{preview.css}</style>
          <PageRenderer doc={preview.doc} pageId={preview.pageId} mode="canvas" mount="inline" />
        </div>
      )}
    </div>
  );
});

/**
 * A code component as something the Add panel can insert: one `code-component` node
 * carrying the defaults its schema declares.
 */
function componentItem(info: ComponentInfo): LibraryItem {
  return {
    id: `code-${info.tag}`,
    name: info.name,
    category: "components",
    group: t("add.components.group"),
    keywords: [info.tag, info.file, "component", "code", "react"],
    node: { kind: "code-component", tag: info.tag, props: defaultProps(info.props) },
    previewWidth: 400,
  };
}

/**
 * No live preview for a code component: drawing one would mean running the site's code
 * in this window, and that code only ever runs inside the sandboxed canvas.
 */
function ComponentTile({ info }: { info: ComponentInfo }) {
  const where = info.error
    ? info.error.line === undefined
      ? info.error.file
      : `${info.error.file}:${info.error.line}`
    : "";
  return (
    <div className="thumb thumb-code" data-broken={info.error ? "" : undefined} aria-hidden="true">
      <Braces size={16} />
      <code>&lt;{info.tag}&gt;</code>
      {info.error && <span>{t("add.components.broken", { where })}</span>}
    </div>
  );
}

/** Frame coordinates of a Studio pointer position, if it is over the canvas frame. */
function overCanvas(x: number, y: number): { x: number; y: number } | undefined {
  const frame = bridge.element;
  if (!frame) return undefined;
  const box = frame.getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return undefined;
  const zoom = box.width / (frame.offsetWidth || box.width);
  return { x: (x - box.left) / zoom, y: (y - box.top) / zoom };
}

/**
 * Add `item` to the page and remember that it was used. With no place given: inside the
 * selected container when that is empty, otherwise where the Studio puts new things.
 */
function addItem(item: LibraryItem, target?: Parameters<typeof insertItem>[1]): void {
  insertItem(item, target ?? emptyContainerTarget(getDoc(), primary(), item));
  noteUsed(item.id);
}

/**
 * Press on an item: a click adds it at the default place; moving first starts a drag,
 * which the canvas resolves to a place on the page and the Layers panel to a place in
 * the tree.
 */
function startPress(item: LibraryItem, down: React.PointerEvent<HTMLElement>): void {
  if (down.button !== 0) return;
  const start = { x: down.clientX, y: down.clientY };
  const picture = down.currentTarget;
  let dragging = false;
  let wasOver = false;
  let queued = 0;
  let last = start;

  const forward = () => {
    queued = 0;
    const at = overCanvas(last.x, last.y);
    if (at && !wasOver) postPreview(picture, fillsWidth(item));
    if (at)
      bridge.post({
        type: "externalDrag",
        phase: "move",
        x: at.x,
        y: at.y,
        label: item.name,
        band: isWholeSection(item),
      });
    else if (wasOver) bridge.post({ type: "externalDrag", phase: "cancel", x: 0, y: 0, label: "" });
    wasOver = at !== undefined;
    ui.set({
      addDrag: { itemId: item.id, label: item.name, x: last.x, y: last.y, overCanvas: wasOver },
    });
  };
  const onMove = (event: PointerEvent) => {
    last = { x: event.clientX, y: event.clientY };
    if (!dragging) {
      if (Math.hypot(last.x - start.x, last.y - start.y) < DRAG_THRESHOLD) return;
      dragging = true;
      ui.set({ dragging: true });
    }
    // One message per frame is all the canvas can use.
    if (queued === 0) queued = requestAnimationFrame(forward);
  };
  const finish = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("keydown", onKey, true);
    cancelAnimationFrame(queued);
    ui.set({ addDrag: null, dragging: false, dropLabel: "" });
  };
  const onUp = (event: PointerEvent) => {
    finish();
    if (!dragging) return addItem(item);
    const at = overCanvas(event.clientX, event.clientY);
    if (!at) {
      if (wasOver) bridge.post({ type: "externalDrag", phase: "cancel", x: 0, y: 0, label: "" });
      const layer = layersDrop.resolve?.(event.clientX, event.clientY);
      if (layer) addItem(item, layer);
      return;
    }
    void requestDrop(at.x, at.y, item.name, isWholeSection(item)).then((target) => {
      if (target) addItem(item, target);
    });
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    finish();
    bridge.post({ type: "externalDrag", phase: "cancel", x: 0, y: 0, label: "" });
  };
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("keydown", onKey, true);
}

/** The chip that follows the pointer until the drag reaches the canvas, which draws its own. */
export function AddDragGhost() {
  const drag = useUi((s) => s.addDrag);
  if (!drag || drag.overCanvas) return null;
  return (
    <div
      className="add-ghost"
      style={{ transform: `translate(${drag.x + 14}px, ${drag.y + 16}px)` }}
    >
      {drag.label}
    </div>
  );
}

function matches(item: LibraryItem, query: string): boolean {
  const text = `${item.name} ${item.group} ${item.keywords.join(" ")}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

type Tab = UiState["addTab"];

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** The built-in categories by the name the library gives them. */
const GROUP_LABELS: Record<string, MessageKey> = {
  Layout: "add.group.layout",
  Text: "add.group.text",
  Buttons: "add.group.buttons",
  Media: "add.group.media",
  Forms: "add.group.forms",
  Navigation: "add.group.navigation",
  Interactive: "add.group.interactive",
  Members: "add.group.members",
  Store: "add.group.store",
  Embeds: "add.group.embeds",
  Header: "add.group.header",
  Hero: "add.group.hero",
  Features: "add.group.features",
  Logos: "add.group.logos",
  Stats: "add.group.stats",
  Pricing: "add.group.pricing",
  Testimonials: "add.group.testimonials",
  Team: "add.group.team",
  Gallery: "add.group.gallery",
  Blog: "add.group.blog",
  FAQ: "add.group.faq",
  Contact: "add.group.contact",
  "Call to action": "add.group.cta",
  Footer: "add.group.footer",
  [CONTENT_GROUP]: "add.group.content",
};

/** A built-in category in the Studio's language; a person's own category as they named it. */
function groupLabel(item: Pick<LibraryItem, "category" | "group">): string {
  const key = item.category === "mine" ? undefined : GROUP_LABELS[item.group];
  return key ? t(key) : item.group;
}

/** One tile: a thing and the variant of it that is showing. */
interface Tile {
  /** Stable across variants, unique in the list. */
  key: string;
  /** What kind of tile this is, for test ids: "add" in the catalogue, "pinned", "recent". */
  slot: "add" | "pinned" | "recent";
  family: LibraryFamily;
  item: LibraryItem;
}

interface Group {
  key: string;
  label: string;
  tiles: Tile[];
  /** Shown when the group has no tiles (a category made but not yet filled). */
  hint?: string;
}

function tilesOf(
  items: readonly LibraryItem[],
  variants: Readonly<Record<string, string>>,
): Tile[] {
  return families(items).map((family) => {
    const key = `${family.items[0]!.category}/${family.id}`;
    const chosen = family.items.find((item) => item.id === variants[key]);
    return { key, slot: "add", family, item: chosen ?? family.items[0]! };
  });
}

/** What the "…" on a tile offers: pin it, manage an own item, or hide a built-in one. */
function tileMenu(
  item: LibraryItem,
  hidden: readonly string[],
  pinned: readonly string[],
): MenuItem[] {
  const isPinned = pinned.includes(item.id);
  const pin: MenuItem = {
    id: "pin",
    label: t(isPinned ? "add.item.unpin" : "add.item.pin"),
    icon: isPinned ? <PinOff size={13} /> : <Pin size={13} />,
    onSelect: () => togglePinned(item.id),
  };
  if (item.category === "components") return [pin];
  if (isOwnItemId(item.id)) {
    const itemId = ownIdOf(item.id);
    return [
      pin,
      {
        id: "edit",
        label: t("add.item.edit"),
        icon: <Pencil size={13} />,
        onSelect: () => ui.set({ dialog: { kind: "library-edit", itemId } }),
      },
      {
        id: "delete",
        label: t("add.item.delete"),
        icon: <Trash2 size={13} />,
        danger: true,
        onSelect: () => ui.set({ dialog: { kind: "library-delete", itemId } }),
      },
    ];
  }
  return [
    pin,
    hidden.includes(item.id)
      ? {
          id: "show",
          label: t("add.item.show"),
          icon: <Eye size={13} />,
          onSelect: () => void setHidden(hidden.filter((id) => id !== item.id)),
        }
      : {
          id: "hide",
          label: t("add.item.hide"),
          icon: <EyeOff size={13} />,
          onSelect: () => void setHidden([...hidden, item.id]),
        },
  ];
}

/** The variants of a tile, one row of choices per axis (a button: style, then size). */
function VariantPicker({ tile }: { tile: Tile }) {
  const { family, item } = tile;
  const current = item.family?.axes ?? {};
  return (
    <Popover
      side="bottom"
      align="end"
      className="variant-pop"
      trigger={
        <button
          type="button"
          className="add-variants"
          aria-label={t("add.variants.open", { name: family.name, count: family.items.length })}
          title={t("add.variants.count", { count: family.items.length })}
          data-testid={`variants-${family.id}`}
        >
          {family.items.length}
          <ChevronDown size={10} />
        </button>
      }
    >
      <div className="variant-axes" data-testid={`variant-picker-${family.id}`}>
        {family.axes.map(([axis, options]) => (
          <fieldset key={axis} className="variant-axis">
            <legend className="ui-micro">{axis}</legend>
            <div className="chips">
              {options.map((option) => (
                <button
                  key={option}
                  type="button"
                  className="chip"
                  aria-pressed={current[axis] === option}
                  data-active={current[axis] === option || undefined}
                  data-testid={`variant-${slug(axis)}-${slug(option)}`}
                  onClick={() =>
                    chooseVariant(tile.key, variantOf(family, { ...current, [axis]: option }).id)
                  }
                >
                  {option}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </Popover>
  );
}

const TileView = memo(function TileView({
  tile,
  theme,
  info,
  hidden,
  pinned,
}: {
  tile: Tile;
  theme: Record<string, string>;
  info: ComponentInfo | undefined;
  hidden: readonly string[];
  pinned: readonly string[];
}) {
  const { item, family, slot } = tile;
  const isHidden = hidden.includes(item.id);
  const isPinned = pinned.includes(item.id);
  const many = slot === "add" && family.items.length > 1;
  const choice = many ? Object.values(item.family?.axes ?? {}).join(" · ") : "";
  return (
    <div
      className="add-tile"
      data-hidden={isHidden || undefined}
      data-pinned={isPinned || undefined}
      data-testid={slot === "add" ? `tile-${item.id}` : `tile-${slot}-${item.id}`}
    >
      {/* Not a <button>: the thumbnail is the real item, and an item may hold buttons,
          links and form fields of its own, which HTML does not allow inside a button. */}
      {/* biome-ignore lint/a11y/useSemanticElements: see above */}
      <div
        role="button"
        tabIndex={0}
        className="add-item"
        data-testid={`${slot}-${item.id}`}
        title={t("add.hint")}
        onPointerDown={(event) => startPress(item, event)}
        // Keyboard users add with Enter/Space; pointer presses are handled above.
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            addItem(item);
          }
        }}
      >
        {item.category === "components" && info ? (
          <ComponentTile info={info} />
        ) : (
          <Thumbnail item={item} theme={theme} />
        )}
        <span className="add-name">
          {many ? family.name : item.name}
          {choice && <small data-testid={`variant-of-${family.id}`}>{choice}</small>}
          {isHidden && <em>{t("add.hidden.tag")}</em>}
        </span>
      </div>
      {many && <VariantPicker tile={tile} />}
      <Menu
        align="end"
        items={tileMenu(item, hidden, pinned)}
        trigger={
          <button
            type="button"
            className="add-more"
            aria-label={t("add.item.menu", { name: item.name })}
            data-testid={slot === "add" ? `more-${item.id}` : `more-${slot}-${item.id}`}
          >
            <MoreHorizontal size={13} />
          </button>
        }
      />
    </div>
  );
});

export function AddPanel() {
  const [query, setQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const { components, hosted, tab } = useUi((s) => ({
    components: s.components,
    // The in-page demo has no site folder, so no code to list.
    hosted: s.connection !== "demo",
    tab: s.addTab,
  }));
  const { own, hidden, categories } = useLibrary((s) => ({
    own: s.items,
    hidden: s.hidden,
    categories: s.categories,
  }));
  const {
    recent,
    pinned,
    variants,
    groups: chosenGroups,
  } = useAddState((s) => ({
    recent: s.recent,
    pinned: s.pinned,
    variants: s.variants,
    groups: s.groups,
  }));
  // Compared by content, so an edit that does not touch the theme redraws no thumbnail.
  const themeText = useDoc((doc) => JSON.stringify(themeVariables(doc)));
  const theme = useMemo(() => JSON.parse(themeText) as Record<string, string>, [themeText]);

  const collections = useDoc((doc) => doc.collections);
  const pages = useDoc((doc) => doc.pages);

  const coder = useCan("code.write");
  const packs = useCan("admin") && hosted;
  const category: Tab = tab === "components" && !hosted ? "elements" : tab;
  const search = query.trim();
  const foundComponent = useFindsComponent(search);
  const infos = useMemo(
    () => new Map(components.map((info) => [`code-${info.tag}`, info])),
    [components],
  );
  const ownItems = useMemo(() => own.map(asLibraryItem), [own]);
  const ownCategories = useMemo(
    () => orderedCategories({ items: own, categories }),
    [own, categories],
  );
  const everything = useMemo(() => {
    const builtIn = showHidden ? LIBRARY : LIBRARY.filter((item) => !hidden.includes(item.id));
    // Lists of the site's own collections come first: nothing else in the panel is about it.
    const lists = Object.values(collections).map((collection) =>
      listItem({ ...getDoc(), pages, collections }, collection),
    );
    return [...lists, ...builtIn, ...ownItems, ...components.map(componentItem)];
  }, [components, ownItems, hidden, showHidden, collections, pages]);

  /** The categories of the open tab, as the chips above the list. */
  const chips = useMemo((): { value: string; label: string }[] => {
    if (category === "elements")
      return [
        ...(Object.keys(collections).length > 0 ? [CONTENT_GROUP] : []),
        ...ELEMENT_GROUPS,
      ].map((group) => ({ value: group, label: t(GROUP_LABELS[group]!) }));
    if (category === "sections")
      return SECTION_GROUPS.map((group) => ({ value: group, label: t(GROUP_LABELS[group]!) }));
    if (category === "mine") return ownCategories.map((group) => ({ value: group, label: group }));
    return [];
  }, [category, ownCategories, collections]);
  const wanted = chosenGroups[category] ?? "";
  const filter = chips.some((chip) => chip.value === wanted) ? wanted : "";

  const groups = useMemo((): Group[] => {
    const out: Group[] = [];
    if (search !== "") {
      const map = new Map<string, LibraryItem[]>();
      for (const item of everything.filter((entry) => matches(entry, search))) {
        const key = `${t(`add.${item.category}`)} · ${groupLabel(item)}`;
        map.set(key, [...(map.get(key) ?? []), item]);
      }
      for (const [label, items] of map)
        out.push({ key: `search/${label}`, label, tiles: tilesOf(items, variants) });
      return out;
    }
    const inTab = everything.filter((item) => item.category === category);
    if (filter === "") {
      const single =
        (slot: Tile["slot"]) =>
        (item: LibraryItem): Tile => ({
          key: `${slot}/${item.id}`,
          slot,
          family: { id: item.id, name: item.name, items: [item], axes: [] },
          item,
        });
      const byId = new Map(inTab.map((item) => [item.id, item]));
      const pick = (ids: readonly string[]) =>
        ids.map((id) => byId.get(id)).filter((item): item is LibraryItem => item !== undefined);
      const pins = pick(pinned);
      if (pins.length > 0)
        out.push({ key: "pinned", label: t("add.pinned"), tiles: pins.map(single("pinned")) });
      const recents = pick(recent)
        .filter((item) => !pinned.includes(item.id))
        .slice(0, 4);
      if (recents.length > 0)
        out.push({ key: "recent", label: t("add.recent"), tiles: recents.map(single("recent")) });
    }
    const map = new Map<string, LibraryItem[]>();
    // A person's categories come in their order, and an empty one is still listed.
    if (category === "mine") for (const group of ownCategories) map.set(group, []);
    for (const item of inTab) map.set(item.group, [...(map.get(item.group) ?? []), item]);
    for (const [group, items] of map) {
      if (filter !== "" && group !== filter) continue;
      out.push({
        key: `group/${group}`,
        label: items[0] ? groupLabel(items[0]) : group,
        tiles: tilesOf(items, variants),
        hint: t("add.mine.emptyCategory"),
      });
    }
    return out;
  }, [search, category, filter, everything, pinned, recent, variants, ownCategories]);

  const empty =
    search !== ""
      ? t("add.empty", { query })
      : category === "components"
        ? t("add.components.empty")
        : category === "mine"
          ? t("add.mine.empty")
          : t("add.empty", { query });

  return (
    <div className="panel add-panel" data-testid="add-panel">
      <div className="panel-head">
        <Input
          value={query}
          onChange={setQuery}
          placeholder={t("add.search")}
          aria-label={t("add.search")}
          prefix={<Search size={13} />}
          data-testid="add-panel-search"
        />
        {search === "" && (
          <Tabs
            value={category}
            onChange={(value) => ui.set({ addTab: value as Tab })}
            items={[
              { value: "elements", label: t("add.elements") },
              { value: "sections", label: t("add.sections") },
              { value: "mine", label: t("add.mine") },
              { value: "site", label: t("add.site") },
              ...(hosted ? [{ value: "components", label: t("add.components") }] : []),
            ]}
          />
        )}
        {search === "" && (chips.length > 0 || category === "mine") && (
          <div className="add-chips" data-testid="add-categories">
            {chips.length > 0 && (
              <button
                type="button"
                className="chip"
                aria-pressed={filter === ""}
                data-active={filter === "" || undefined}
                data-testid="add-group-all"
                onClick={() => chooseGroup(category, "")}
              >
                {t("add.group.all")}
              </button>
            )}
            {chips.map((chip) => (
              <button
                key={chip.value}
                type="button"
                className="chip"
                aria-pressed={filter === chip.value}
                data-active={filter === chip.value || undefined}
                data-testid={`add-group-${slug(chip.value)}`}
                onClick={() => chooseGroup(category, chip.value)}
              >
                {chip.label}
              </button>
            ))}
            {category === "mine" && (
              <button
                type="button"
                className="chip chip-action"
                data-testid="add-manage-categories"
                onClick={() => addState.set({ dialog: "categories" })}
              >
                <FolderCog size={11} />
                {t("add.categories.manage")}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="panel-body ui-scroll" data-testid="add-list">
        {category === "site" && search === "" && <ComponentTiles />}
        {category === "components" && search === "" && coder && (
          <Button size="sm" onClick={openCode} data-testid="add-write-component">
            <Plus size={12} /> {t("code.write")}
          </Button>
        )}
        {groups.length === 0 && !foundComponent && (category !== "site" || search !== "") && (
          <p className="panel-empty" data-testid="add-empty">
            {empty}
          </p>
        )}
        {groups.map((group) => (
          <section
            key={group.key}
            className="add-group"
            data-testid={`add-section-${slug(group.key)}`}
          >
            <h3 className="ui-micro">{group.label}</h3>
            {group.tiles.length === 0 && <p className="add-group-hint">{group.hint}</p>}
            <div
              className="add-grid"
              data-wide={group.tiles.every((tile) => tile.item.previewWidth >= 900) || undefined}
            >
              {group.tiles.map((tile) => (
                <TileView
                  key={tile.key}
                  tile={tile}
                  theme={theme}
                  info={infos.get(tile.item.id)}
                  hidden={hidden}
                  pinned={pinned}
                />
              ))}
            </div>
          </section>
        ))}
        {foundComponent && (
          <section className="add-group" data-testid="add-section-components">
            <h3 className="ui-micro">{t("add.site")}</h3>
            <ComponentTiles query={search} />
          </section>
        )}
      </div>
      {packs && (
        <div className="add-foot">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => openImport("packs")}
            data-testid="add-packs"
          >
            <Package size={12} /> {t("packs.open")}
          </Button>
        </div>
      )}
      {hidden.length > 0 && (
        <div className="add-foot" data-testid="add-hidden-bar">
          <Button
            size="sm"
            variant="ghost"
            active={showHidden}
            onClick={() => setShowHidden(!showHidden)}
            data-testid="add-show-hidden"
          >
            {showHidden ? <EyeOff size={12} /> : <Eye size={12} />}
            {t(showHidden ? "add.hidden.hide" : "add.hidden.show", { count: hidden.length })}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setShowHidden(false);
              void setHidden([]);
            }}
            data-testid="add-restore"
          >
            {t("add.hidden.restore")}
          </Button>
        </div>
      )}
    </div>
  );
}

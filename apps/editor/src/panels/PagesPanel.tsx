import type { BatchStep } from "@pagestead/commands";
import { pageOrder, pathProblem } from "@pagestead/commands";
import type { Page } from "@pagestead/schema";
import { Button, IconButton, Input, Menu, type MenuItem, Popover, Select } from "@pagestead/ui";
import {
  ArrowDown,
  ArrowUp,
  Braces,
  ChevronDown,
  ChevronRight,
  Copy,
  EyeOff,
  FileQuestion,
  FileText,
  Folder,
  Home,
  MoreHorizontal,
  Plus,
  Settings2,
  Trash2,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { pageName } from "../content/page-name.ts";
import { t } from "../i18n.ts";
import { dispatch, dispatchAll, getDoc, setPage, useDoc, useUi } from "../session.ts";
import {
  entryPosition,
  moveEntry,
  type PageEntry,
  type PageRow,
  pageRows,
  pagesTree,
} from "../shell/pages-tree.ts";
import { openDialog } from "../shell/shell.ts";

const NOT_FOUND = "/404";
const DRAG_THRESHOLD = 4;
const BLANK = "";

const isDynamic = (path: string) => /[[\]*]/.test(path);
const isHidden = (page: Page) =>
  typeof page.meta.robots === "string" &&
  /(^|[\s,])(noindex|none)([\s,]|$)/i.test(page.meta.robots);

/** "About us" -> "/about-us". */
export function pathFromTitle(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `/${slug}`;
}

/** Why a new or changed page cannot have this path, in words for the form; "" when it can. */
export function pathError(path: string, exceptId?: string): string {
  const problem = pathProblem(path);
  if (problem) return t("pages.path.invalid", { problem });
  const lower = path.toLowerCase();
  const taken = Object.values(getDoc().pages).find(
    (page) => page.id !== exceptId && page.path.toLowerCase() === lower,
  );
  return taken ? t("pages.path.taken", { title: taken.title || taken.path }) : "";
}

function pageIdOf(result: unknown): string | undefined {
  const value = Array.isArray(result) ? result[0] : result;
  return typeof value === "object" && value !== null && "pageId" in value
    ? String((value as { pageId: unknown }).pageId)
    : undefined;
}

function NewPage({ pages }: { pages: readonly Page[] }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [path, setPath] = useState("");
  const [from, setFrom] = useState(BLANK);
  // Until the path is typed by hand it follows the title.
  const [pathTouched, setPathTouched] = useState(false);
  const shown = pathTouched ? path : title.trim() === "" ? "" : pathFromTitle(title);
  const clean = shown.startsWith("/") ? shown : `/${shown}`;
  const error = shown === "" ? "" : pathError(clean);
  const valid = shown !== "" && error === "";
  const reset = () => {
    setTitle("");
    setPath("");
    setFrom(BLANK);
    setPathTouched(false);
  };
  const create = () => {
    if (!valid) return;
    const name = title.trim() || t("pages.untitled");
    const result =
      from === BLANK
        ? dispatch("page.create", { path: clean, title: name })
        : dispatch("page.duplicate", { id: from, path: clean, title: name });
    const id = pageIdOf(result);
    if (!id) return;
    setPage(id);
    setOpen(false);
    reset();
  };
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      trigger={
        <IconButton label={t("pages.new")} size="sm" active={open} data-testid="pages-new">
          <Plus size={14} />
        </IconButton>
      }
    >
      <form
        className="form-pop pages-new"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <label className="ui-micro" htmlFor="pages-new-title">
          {t("pages.field.title")}
        </label>
        <Input
          id="pages-new-title"
          autoFocus
          value={title}
          onChange={setTitle}
          placeholder={t("pages.field.title.placeholder")}
          data-testid="pages-new-title"
        />
        <label className="ui-micro" htmlFor="pages-new-path">
          {t("pages.field.path")}
        </label>
        <Input
          id="pages-new-path"
          mono
          value={shown}
          invalid={error !== ""}
          placeholder="/about"
          onChange={(next) => {
            setPathTouched(true);
            setPath(next);
          }}
          data-testid="pages-new-path"
        />
        {error && (
          <p className="form-error" role="alert" data-testid="pages-new-error">
            {error}
          </p>
        )}
        <span className="ui-micro">{t("pages.new.from")}</span>
        <Select
          ariaLabel={t("pages.new.from")}
          size="sm"
          value={from}
          onChange={setFrom}
          data-testid="pages-new-from"
          options={[
            { value: BLANK, label: t("pages.new.blank") },
            ...pages.map((page) => ({
              value: page.id,
              label: t("pages.new.copyOf", { title: page.title || page.path }),
            })),
          ]}
        />
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={!valid}
          data-testid="pages-new-create"
        >
          {t("pages.new.create")}
        </Button>
      </form>
    </Popover>
  );
}

function rowIcon(entry: PageEntry) {
  const page = entry.page;
  if (!page) return <Folder size={13} />;
  if (page.path === "/") return <Home size={13} />;
  if (page.path === NOT_FOUND) return <FileQuestion size={13} />;
  if (isDynamic(page.path)) return <Braces size={13} />;
  return <FileText size={13} />;
}

/** The pages of the site as a tree by path: open, create, arrange and manage them. */
export function PagesPanel() {
  // The record objects themselves: a page that did not change keeps its identity.
  const table = useDoc((doc) => doc.pages);
  const current = useUi((s) => s.returnPageId ?? s.pageId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [drop, setDrop] = useState<{ path: string; index: number; y: number } | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const dragged = useRef(false);

  const { ordered, tree, rows } = useMemo(() => {
    const ordered = pageOrder({ pages: table });
    const tree = pagesTree(ordered);
    return { ordered, tree, rows: pageRows(tree, collapsed) };
  }, [table, collapsed]);
  const hasNotFound = ordered.some((page) => page.path === NOT_FOUND);

  const move = (path: string, index: number) => {
    const ids = moveEntry(tree, path, index);
    if (ids) dispatch("page.arrange", { ids });
  };

  const addNotFound = () => {
    const steps: BatchStep[] = [
      { name: "page.create", input: { path: NOT_FOUND, title: t("pages.notFound.title") } },
      {
        name: "node.insert",
        input: {
          parentId: { $ref: "steps[0].result.rootNodeId" },
          node: {
            tag: "main",
            styles: {
              "max-width": "32rem",
              margin: "15vh auto",
              padding: "0 1.5rem",
              "font-family": "system-ui, sans-serif",
            },
            children: [
              { tag: "h1", text: t("pages.notFound.title") },
              { tag: "p", text: t("pages.notFound.text") },
              { tag: "a", props: { href: "/" }, text: t("pages.notFound.link") },
            ],
          },
        },
      },
    ];
    const id = pageIdOf(dispatchAll(steps));
    if (id) setPage(id);
  };

  // Drag a row to a place among its siblings; the whole entry moves with what is under it.
  const press = (down: React.PointerEvent<HTMLElement>, row: PageRow) => {
    if (down.button !== 0 || (down.target as HTMLElement).closest("button[data-action]")) return;
    const start = { x: down.clientX, y: down.clientY };
    const { path } = row.entry;
    let dragging = false;
    let target: { index: number; y: number } | null = null;
    dragged.current = false;
    const onMove = (event: PointerEvent) => {
      if (!dragging) {
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_THRESHOLD) return;
        dragging = true;
        dragged.current = true;
      }
      const host = list.current;
      if (!host) return;
      const all = [...host.querySelectorAll<HTMLElement>("[data-page-row]")];
      const siblings = all.filter(
        (element) => element.dataset.parent === row.parent && element.dataset.path !== path,
      );
      let index = 0;
      for (const element of siblings) {
        const box = element.getBoundingClientRect();
        if (event.clientY > box.top + box.height / 2) index++;
      }
      const hostTop = host.getBoundingClientRect().top - host.scrollTop;
      const next = siblings[index];
      let y: number;
      if (next) y = next.getBoundingClientRect().top - hostTop;
      else {
        // After the last sibling: below everything that is under it.
        const last = siblings[siblings.length - 1];
        const under = last
          ? all.filter(
              (element) =>
                element === last || element.dataset.path?.startsWith(`${last.dataset.path}/`),
            )
          : [];
        const end = under[under.length - 1] ?? down.currentTarget;
        y = end.getBoundingClientRect().bottom - hostTop;
      }
      target = { index, y };
      setDrop({ path, ...target });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setDrop(null);
      if (dragging && target) move(path, target.index);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const menu = (row: PageRow, page: Page): MenuItem[] => {
    const position = entryPosition(tree, row.entry.path) ?? { index: 0, count: 1 };
    return [
      {
        id: "settings",
        label: t("pages.settings"),
        icon: <Settings2 size={13} />,
        onSelect: () => openDialog({ kind: "page-settings", pageId: page.id }),
      },
      {
        id: "duplicate",
        label: t("pages.duplicate"),
        icon: <Copy size={13} />,
        onSelect: () => {
          const id = pageIdOf(dispatch("page.duplicate", { id: page.id }));
          if (id) setPage(id);
        },
      },
      {
        id: "home",
        label: t("pages.setHome"),
        icon: <Home size={13} />,
        disabled: page.path === "/" || isDynamic(page.path),
        onSelect: () => dispatch("page.setHome", { id: page.id }),
      },
      { type: "separator" },
      {
        id: "up",
        label: t("action.moveUp"),
        icon: <ArrowUp size={13} />,
        disabled: position.index === 0,
        onSelect: () => move(row.entry.path, position.index - 1),
      },
      {
        id: "down",
        label: t("action.moveDown"),
        icon: <ArrowDown size={13} />,
        disabled: position.index >= position.count - 1,
        onSelect: () => move(row.entry.path, position.index + 1),
      },
      { type: "separator" },
      {
        id: "delete",
        label: t("pages.delete"),
        icon: <Trash2 size={13} />,
        danger: true,
        disabled: ordered.length <= 1,
        onSelect: () => openDialog({ kind: "page-delete", pageId: page.id }),
      },
    ];
  };

  return (
    <div className="pages-panel" data-testid="pages-panel">
      <header className="pages-head">
        <span className="ui-micro">
          {ordered.length === 1 ? t("pages.countOne") : t("pages.count", { count: ordered.length })}
        </span>
        <NewPage pages={ordered} />
      </header>
      <div className="pages-list ui-scroll" ref={list} role="tree" aria-label={t("panel.pages")}>
        {rows.map((row) => {
          const { entry } = row;
          const page = entry.page;
          const folded = collapsed.has(entry.path);
          const label = page ? pageName(getDoc(), page) : entry.segment;
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the row's own button takes the keyboard
            <div
              key={entry.path}
              className="page-row"
              role="treeitem"
              tabIndex={-1}
              aria-level={row.depth + 1}
              aria-selected={page?.id === current}
              aria-expanded={entry.children.length > 0 ? !folded : undefined}
              data-page-row=""
              data-path={entry.path}
              data-parent={row.parent}
              data-active={page?.id === current || undefined}
              data-folder={page ? undefined : ""}
              data-dragging={drop?.path === entry.path || undefined}
              data-testid="page-row"
              style={{ paddingLeft: 6 + row.depth * 14 }}
              onPointerDown={(event) => press(event, row)}
              onClick={(event) => {
                if (dragged.current || (event.target as HTMLElement).closest("button")) return;
                if (page) setPage(page.id);
              }}
              onDoubleClick={() => {
                if (page) openDialog({ kind: "page-settings", pageId: page.id });
              }}
            >
              {entry.children.length > 0 ? (
                <button
                  type="button"
                  className="page-twist"
                  data-action=""
                  aria-label={t(folded ? "pages.expand" : "pages.collapse", { name: label })}
                  onClick={() => {
                    const next = new Set(collapsed);
                    if (folded) next.delete(entry.path);
                    else next.add(entry.path);
                    setCollapsed(next);
                  }}
                >
                  {folded ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                </button>
              ) : (
                <span className="page-twist" />
              )}
              <span className="page-icon">{rowIcon(entry)}</span>
              {page ? (
                <button
                  type="button"
                  className="page-name"
                  onClick={() => {
                    if (!dragged.current) setPage(page.id);
                  }}
                  data-testid={`page-open-${page.path}`}
                >
                  <span className="page-title">{label}</span>
                  <span className="page-path">{page.path}</span>
                </button>
              ) : (
                <span className="page-name">
                  <span className="page-title">{label}</span>
                </span>
              )}
              {page && isHidden(page) && (
                <span
                  className="page-flag"
                  role="img"
                  aria-label={t("pages.hidden")}
                  title={t("pages.hidden")}
                >
                  <EyeOff size={11} />
                </span>
              )}
              {page && (
                <span className="page-actions">
                  <IconButton
                    label={t("pages.settings.for", { title: label })}
                    size="sm"
                    data-action=""
                    onClick={() => openDialog({ kind: "page-settings", pageId: page.id })}
                    data-testid={`page-settings-${page.path}`}
                  >
                    <Settings2 size={12} />
                  </IconButton>
                  <Menu
                    align="end"
                    items={menu(row, page)}
                    trigger={
                      <IconButton
                        label={t("pages.more", { title: label })}
                        size="sm"
                        data-action=""
                        data-testid={`page-menu-${page.path}`}
                      >
                        <MoreHorizontal size={13} />
                      </IconButton>
                    }
                  />
                </span>
              )}
            </div>
          );
        })}
        {drop && <div className="page-drop" style={{ top: drop.y }} />}
      </div>
      {!hasNotFound && (
        <footer className="pages-foot">
          <span>{t("pages.notFound.missing")}</span>
          <Button size="sm" variant="ghost" onClick={addNotFound} data-testid="pages-add-404">
            <Plus size={12} /> {t("pages.notFound.add")}
          </Button>
        </footer>
      )}
    </div>
  );
}

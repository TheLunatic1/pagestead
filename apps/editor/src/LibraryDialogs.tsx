import { nodeLabel } from "@pagestead/canvas-protocol";
import { isBand, usesClasses } from "@pagestead/library";
import { Button, Dialog, IconButton, Input, Tooltip } from "@pagestead/ui";
import { ArrowDown, ArrowUp, Check, Info, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { addState, useAddState } from "./add-state.ts";
import { t } from "./i18n.ts";
import { type Dialog as DialogState, getDoc, ui, useUi } from "./session.ts";
import {
  addToLibrary,
  createCategory,
  deleteItem,
  moveCategory,
  orderedCategories,
  removeCategory,
  renameCategory,
  updateItem,
  useLibrary,
} from "./user-library.ts";

const close = () => ui.set({ dialog: null });

/** Name and category of a library item: for a new one, or to rename or move one. */
function ItemForm({ dialog }: { dialog: Exclude<DialogState, { kind: "library-delete" }> }) {
  const items = useLibrary((s) => s.items);
  const editing =
    dialog.kind === "library-edit" ? items.find((item) => item.id === dialog.itemId) : undefined;
  const adding = dialog.kind === "library-add" ? dialog.nodeId : undefined;
  const source = useMemo(() => {
    const doc = getDoc();
    const node = adding ? doc.nodes[adding] : undefined;
    if (!adding || !node) return undefined;
    return {
      label: nodeLabel(doc, adding),
      classes: usesClasses(doc, adding),
      category: t(isBand(node) ? "add.sections" : "add.elements"),
    };
  }, [adding]);
  const [name, setName] = useState(editing?.name ?? source?.label ?? "");
  const [category, setCategory] = useState(editing?.category ?? source?.category ?? "");
  const [busy, setBusy] = useState(false);
  const own = useLibrary((s) => s.categories);
  const categories = useMemo(
    // The person's own, in their order, then the two every site starts with.
    () => [
      ...new Set([
        ...orderedCategories({ items, categories: own }),
        t("add.elements"),
        t("add.sections"),
      ]),
    ],
    [items, own],
  );
  const valid = name.trim() !== "" && category.trim() !== "";

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const done = editing
      ? await updateItem(editing.id, name, category)
      : adding
        ? await addToLibrary(adding, name, category)
        : false;
    setBusy(false);
    if (!done) return;
    // Show the result: the new item, in its place in the Add panel.
    ui.set({ dialog: null, ...(adding ? { addTab: "mine" as const } : {}) });
  };

  return (
    <Dialog
      open
      onClose={close}
      title={t(editing ? "library.edit.title" : "library.add.title")}
      description={source ? t("library.add.description", { label: source.label }) : undefined}
      data-testid="library-dialog"
    >
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="ui-micro" htmlFor="library-name">
          {t("library.name")}
        </label>
        <Input
          id="library-name"
          autoFocus
          value={name}
          onChange={setName}
          maxLength={80}
          data-testid="library-name"
        />
        <label className="ui-micro" htmlFor="library-category">
          {t("library.category")}
        </label>
        <Input
          id="library-category"
          value={category}
          onChange={setCategory}
          maxLength={40}
          placeholder={t("library.category.placeholder")}
          data-testid="library-category"
        />
        <div className="chips" data-testid="library-categories">
          {categories.map((option) => (
            <button
              key={option}
              type="button"
              className="chip"
              data-active={option === category.trim() || undefined}
              onClick={() => setCategory(option)}
            >
              {option}
            </button>
          ))}
        </div>
        {source?.classes && (
          <Tooltip content={t("library.classes.why")}>
            <p className="dialog-note" data-testid="library-classes-note">
              <Info size={12} /> {t("library.classes")}
            </p>
          </Tooltip>
        )}
        <div className="ui-dialog__footer">
          <Button type="button" variant="ghost" size="sm" onClick={close}>
            {t("library.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!valid || busy}
            data-testid="library-save"
          >
            {t(editing ? "library.update" : "library.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteConfirm({ itemId }: { itemId: string }) {
  const item = useLibrary((s) => s.items.find((entry) => entry.id === itemId));
  if (!item) return null;
  return (
    <Dialog
      open
      onClose={close}
      title={t("library.delete.title", { name: item.name })}
      description={t("library.delete.description")}
      data-testid="library-delete-dialog"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={close}>
            {t("library.cancel")}
          </Button>
          <Button
            variant="danger"
            size="sm"
            data-testid="library-delete-confirm"
            onClick={() => {
              close();
              void deleteItem(itemId);
            }}
          >
            {t("library.delete.confirm")}
          </Button>
        </>
      }
    />
  );
}

/** One row of the category manager: rename in place, move up or down, remove when empty. */
function CategoryRow({
  name,
  count,
  first,
  last,
}: {
  name: string;
  count: number;
  first: boolean;
  last: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null) void renameCategory(name, draft);
    setDraft(null);
  };
  return (
    <li className="category-row" data-testid={`category-${name}`}>
      {draft === null ? (
        <span className="category-name">
          {name}
          <small>{t("library.categories.count", { count })}</small>
        </span>
      ) : (
        <form
          className="category-name"
          onSubmit={(event) => {
            event.preventDefault();
            commit();
          }}
        >
          <Input
            autoFocus
            value={draft}
            onChange={setDraft}
            maxLength={40}
            aria-label={t("library.categories.rename", { name })}
            data-testid="category-rename-input"
          />
        </form>
      )}
      {draft === null ? (
        <IconButton
          label={t("library.categories.rename", { name })}
          onClick={() => setDraft(name)}
          data-testid={`category-rename-${name}`}
        >
          <Pencil size={13} />
        </IconButton>
      ) : (
        <IconButton label={t("library.update")} onClick={commit} data-testid="category-rename-save">
          <Check size={13} />
        </IconButton>
      )}
      <IconButton
        label={t("library.categories.up", { name })}
        disabled={first}
        onClick={() => void moveCategory(name, -1)}
        data-testid={`category-up-${name}`}
      >
        <ArrowUp size={13} />
      </IconButton>
      <IconButton
        label={t("library.categories.down", { name })}
        disabled={last}
        onClick={() => void moveCategory(name, 1)}
        data-testid={`category-down-${name}`}
      >
        <ArrowDown size={13} />
      </IconButton>
      <IconButton
        label={
          count > 0 ? t("library.categories.removeWhy") : t("library.categories.remove", { name })
        }
        disabled={count > 0}
        onClick={() => void removeCategory(name)}
        data-testid={`category-remove-${name}`}
      >
        <Trash2 size={13} />
      </IconButton>
    </li>
  );
}

/** Create, rename, reorder and remove the person's own categories. */
function CategoryManager() {
  const { items, categories } = useLibrary((s) => ({ items: s.items, categories: s.categories }));
  const [name, setName] = useState("");
  const order = orderedCategories({ items, categories });
  const fresh = name.trim() !== "" && !order.includes(name.trim());
  const done = () => addState.set({ dialog: null });
  return (
    <Dialog
      open
      onClose={done}
      title={t("library.categories.title")}
      description={t("library.categories.description")}
      data-testid="library-categories-dialog"
      footer={
        <Button variant="primary" size="sm" onClick={done} data-testid="library-categories-done">
          {t("library.categories.done")}
        </Button>
      }
    >
      {order.length === 0 ? (
        <p className="dialog-note">{t("library.categories.none")}</p>
      ) : (
        <ul className="category-list">
          {order.map((category, index) => (
            <CategoryRow
              key={category}
              name={category}
              count={items.filter((item) => item.category === category).length}
              first={index === 0}
              last={index === order.length - 1}
            />
          ))}
        </ul>
      )}
      <form
        className="category-new"
        onSubmit={(event) => {
          event.preventDefault();
          if (!fresh) return;
          void createCategory(name);
          setName("");
        }}
      >
        <Input
          value={name}
          onChange={setName}
          maxLength={40}
          placeholder={t("library.categories.new")}
          aria-label={t("library.categories.new")}
          data-testid="category-new-name"
        />
        <Button type="submit" size="sm" disabled={!fresh} data-testid="category-new-add">
          {t("library.categories.add")}
        </Button>
      </form>
    </Dialog>
  );
}

export function LibraryDialogs() {
  const dialog = useUi((s) => s.dialog);
  const own = useAddState((s) => s.dialog);
  if (own === "categories") return <CategoryManager />;
  if (!dialog) return null;
  if (dialog.kind === "library-delete") return <DeleteConfirm itemId={dialog.itemId} />;
  // Keyed: opening the form for another item starts from that item's values.
  return (
    <ItemForm key={dialog.kind === "library-add" ? dialog.nodeId : dialog.itemId} dialog={dialog} />
  );
}

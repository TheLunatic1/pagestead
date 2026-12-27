import type { Document } from "@pagestead/schema";
import { IconButton, Input, Popover } from "@pagestead/ui";
import { Plus, X } from "lucide-react";
import { useCallback, useState } from "react";
import { t } from "../i18n.ts";
import { useDoc } from "../session.ts";
import { attachableClasses } from "./class-list.ts";
import {
  activeClass,
  addClass,
  createClass,
  removeClass,
  selectedElements,
  setStyleTarget,
} from "./state.ts";
import { useScope } from "./use-style.ts";

const CLASS_NAME = /^-?[_a-zA-Z][_a-zA-Z0-9-]*$/;

/** Classes as `id\nname`: on the first selected element (in cascade order), and all the others. */
function useClasses(): {
  own: readonly string[];
  others: readonly string[];
  active: string | null;
} {
  const scope = useScope();
  const own = useDoc(
    useCallback(
      (doc: Document) => {
        const id = selectedElements(doc, scope.selection)[0];
        const node = id === undefined ? undefined : doc.nodes[id];
        return (node?.classes ?? []).map((cls) => `${cls}\n${doc.styleSources[cls]?.name ?? cls}`);
      },
      [scope.selection],
    ),
  );
  const others = useDoc(
    useCallback(
      (doc: Document) => attachableClasses(doc, selectedElements(doc, scope.selection)[0]),
      [scope.selection],
    ),
  );
  const active = useDoc(
    useCallback(
      (doc: Document) => activeClass(doc, scope.selection, scope.classId),
      [scope.selection, scope.classId],
    ),
  );
  return { own, others, active };
}

/** Pick an existing class or name a new one; both are a click away, typing only for the name. */
function AddClass({ others }: { others: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const name = query.trim().replace(/^\./, "");
  const matches = others.filter((entry) => entry.split("\n")[1]!.includes(name));
  const exact = others.find((entry) => entry.split("\n")[1] === name);
  const valid = CLASS_NAME.test(name);
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const create = () => {
    if (exact) addClass(exact.split("\n")[0]!);
    else if (valid) {
      const id = createClass(name);
      // A class made here is made to be styled: it becomes the target at once.
      if (id) setStyleTarget(id);
      else return;
    } else return;
    close();
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : close())}
      side="bottom"
      align="end"
      className="insp-class-pop"
      trigger={
        <IconButton size="sm" label={t("inspector.class.add")} data-testid="class-add">
          <Plus size={12} />
        </IconButton>
      }
    >
      <div className="insp-class-menu" data-testid="class-menu">
        <Input
          mono
          autoFocus
          aria-label={t("inspector.class.name")}
          data-testid="class-name"
          placeholder={t("inspector.class.name")}
          prefix="."
          invalid={name !== "" && !valid}
          value={query}
          onChange={setQuery}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              create();
            }
          }}
        />
        {name !== "" && !exact && (
          <button
            type="button"
            className="ui-item"
            disabled={!valid}
            onClick={create}
            data-testid="class-create"
          >
            {valid ? t("inspector.class.create", { name }) : t("inspector.class.invalid")}
          </button>
        )}
        <div className="insp-class-list ui-scroll">
          {matches.map((entry) => {
            const [id = "", label = ""] = entry.split("\n");
            return (
              <button
                key={id}
                type="button"
                className="ui-item ui-item--mono"
                data-testid="class-option"
                onClick={() => {
                  addClass(id);
                  close();
                }}
              >
                .{label}
              </button>
            );
          })}
          {others.length === 0 && name === "" && (
            <p className="insp-note">{t("inspector.class.none")}</p>
          )}
        </div>
      </div>
    </Popover>
  );
}

/**
 * What the controls below style: the selected element itself, or one of its classes.
 * Styling a class restyles every element that carries it. Classes are added and taken
 * off here; a chip is both the class's name and the switch that targets it.
 */
export function TargetBar() {
  const { own, others, active } = useClasses();
  return (
    <div className="insp-target" data-testid="style-target">
      <span className="ui-micro">{t("inspector.target")}</span>
      <fieldset className="insp-chips" aria-label={t("inspector.target")}>
        <button
          type="button"
          className="insp-chip"
          aria-pressed={active === null}
          onClick={() => setStyleTarget(null)}
          data-testid="target-element"
        >
          {t("inspector.target.element")}
        </button>
        {own.map((entry) => {
          const [id = "", name = ""] = entry.split("\n");
          return (
            <span
              className="insp-chip insp-chip--class"
              key={id}
              data-active={active === id || undefined}
            >
              <button
                type="button"
                className="insp-chip-name"
                aria-pressed={active === id}
                title={t("inspector.target.class", { name })}
                onClick={() => setStyleTarget(id)}
                data-testid={`target-class-${name}`}
              >
                .{name}
              </button>
              <button
                type="button"
                className="insp-chip-remove"
                aria-label={t("inspector.class.remove", { name })}
                title={t("inspector.class.remove", { name })}
                onClick={() => removeClass(id)}
                data-testid={`class-remove-${name}`}
              >
                <X size={10} />
              </button>
            </span>
          );
        })}
        <AddClass others={others} />
      </fieldset>
      {active !== null && (
        <p className="insp-note insp-target-note" data-testid="target-note">
          {t("inspector.target.note")}
        </p>
      )}
    </div>
  );
}

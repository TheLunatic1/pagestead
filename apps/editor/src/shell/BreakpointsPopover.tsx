import { BASE_BREAKPOINT, type Breakpoint } from "@pagestead/schema";
import { Button, IconButton, Input, Popover, Select } from "@pagestead/ui";
import { Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useState } from "react";
import { t } from "../i18n.ts";
import { dispatch, setBreakpoint, useDoc, useUi } from "../session.ts";
import { breakpointKind } from "./stage-math.ts";

type Kind = "max" | "min";

const KINDS = (): { value: Kind; label: string }[] => [
  { value: "max", label: t("breakpoints.kind.max") },
  { value: "min", label: t("breakpoints.kind.min") },
];

const widthOf = (bp: Breakpoint) => (breakpointKind(bp) === "min" ? bp.minWidth : bp.maxWidth);

function parseWidth(text: string): number | undefined {
  const value = Number(text.trim());
  return Number.isInteger(value) && value >= 1 && value <= 10000 ? value : undefined;
}

/** One breakpoint: every field commits on its own, as one command. */
function Row({
  breakpoint,
  styles,
  others,
}: {
  breakpoint: Breakpoint;
  styles: number;
  others: Breakpoint[];
}) {
  const [removing, setRemoving] = useState(false);
  const active = useUi((s) => s.breakpointId === breakpoint.id);
  const base = breakpoint.id === BASE_BREAKPOINT;
  const kind = breakpointKind(breakpoint);
  const update = (input: Record<string, unknown>) =>
    dispatch("breakpoint.update", { id: breakpoint.id, ...input });
  // Where the styles go by default: the next wider breakpoint of the same kind, else base.
  const heir =
    others
      .filter((bp) => bp.id !== BASE_BREAKPOINT && breakpointKind(bp) === kind)
      .filter((bp) =>
        kind === "max"
          ? (bp.maxWidth ?? 0) > (breakpoint.maxWidth ?? 0)
          : (bp.minWidth ?? 0) < (breakpoint.minWidth ?? 0),
      )
      .sort((a, b) =>
        kind === "max"
          ? (a.maxWidth ?? 0) - (b.maxWidth ?? 0)
          : (b.minWidth ?? 0) - (a.minWidth ?? 0),
      )[0] ?? others.find((bp) => bp.id === BASE_BREAKPOINT);

  if (removing)
    return (
      <li className="bp-row bp-confirm" data-testid={`bp-confirm-${breakpoint.id}`}>
        <p>
          {styles === 0
            ? t("breakpoints.remove.empty", { label: breakpoint.label })
            : t("breakpoints.remove.ask", { label: breakpoint.label, count: styles })}
        </p>
        <div className="bp-confirm-actions">
          {styles > 0 && heir && (
            <Button
              size="sm"
              onClick={() => {
                dispatch("breakpoint.remove", { id: breakpoint.id, moveStylesTo: heir.id });
              }}
              data-testid="bp-remove-move"
            >
              {t("breakpoints.remove.move", { label: heir.label })}
            </Button>
          )}
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              dispatch("breakpoint.remove", { id: breakpoint.id });
            }}
            data-testid="bp-remove-delete"
          >
            {styles === 0 ? t("breakpoints.remove.confirm") : t("breakpoints.remove.delete")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRemoving(false)}>
            {t("shell.cancel")}
          </Button>
        </div>
      </li>
    );

  return (
    <li
      className="bp-row"
      data-active={active || undefined}
      data-testid={`bp-row-${breakpoint.id}`}
    >
      <button
        type="button"
        className="bp-dot"
        aria-label={t("breakpoints.use", { label: breakpoint.label })}
        title={t("breakpoints.use", { label: breakpoint.label })}
        onClick={() => setBreakpoint(breakpoint.id)}
      />
      <Input
        aria-label={t("breakpoints.label")}
        value={breakpoint.label}
        maxLength={40}
        onCommit={(label) => {
          if (label.trim() !== "" && label.trim() !== breakpoint.label) update({ label });
        }}
        data-testid={`bp-label-${breakpoint.id}`}
      />
      {base ? (
        <span className="bp-base">{t("breakpoints.base")}</span>
      ) : (
        <>
          <Select
            ariaLabel={t("breakpoints.kind")}
            size="sm"
            value={kind}
            options={KINDS()}
            onChange={(next) => {
              const width = widthOf(breakpoint);
              if (next === kind || width === undefined) return;
              update(
                next === "min"
                  ? { minWidth: width, maxWidth: null }
                  : { maxWidth: width, minWidth: null },
              );
            }}
          />
          <Input
            mono
            aria-label={t("breakpoints.width")}
            inputMode="numeric"
            className="bp-width"
            value={String(widthOf(breakpoint) ?? "")}
            onCommit={(text) => {
              const width = parseWidth(text);
              if (width === undefined || width === widthOf(breakpoint)) return;
              update(kind === "min" ? { minWidth: width } : { maxWidth: width });
            }}
            data-testid={`bp-width-${breakpoint.id}`}
          />
          <span className="bp-unit">px</span>
          <IconButton
            label={t("breakpoints.remove", { label: breakpoint.label })}
            size="sm"
            onClick={() => setRemoving(true)}
            data-testid={`bp-remove-${breakpoint.id}`}
          >
            <Trash2 size={12} />
          </IconButton>
        </>
      )}
    </li>
  );
}

function AddForm() {
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<Kind>("max");
  const [width, setWidth] = useState("");
  const parsed = parseWidth(width);
  const valid = label.trim() !== "" && parsed !== undefined;
  const add = () => {
    if (!valid) return;
    const input = kind === "min" ? { minWidth: parsed } : { maxWidth: parsed };
    if (dispatch("breakpoint.add", { label: label.trim(), ...input }) === undefined) return;
    setLabel("");
    setWidth("");
  };
  return (
    <form
      className="bp-add"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <Input
        aria-label={t("breakpoints.label")}
        placeholder={t("breakpoints.add.label")}
        value={label}
        maxLength={40}
        onChange={setLabel}
        data-testid="bp-add-label"
      />
      <Select
        ariaLabel={t("breakpoints.kind")}
        size="sm"
        value={kind}
        options={KINDS()}
        onChange={(next) => setKind(next === "min" ? "min" : "max")}
      />
      <Input
        mono
        aria-label={t("breakpoints.width")}
        placeholder="1200"
        inputMode="numeric"
        className="bp-width"
        value={width}
        invalid={width !== "" && parsed === undefined}
        onChange={setWidth}
        data-testid="bp-add-width"
      />
      <span className="bp-unit">px</span>
      <IconButton
        type="submit"
        label={t("breakpoints.add")}
        size="sm"
        disabled={!valid}
        data-testid="bp-add"
      >
        <Plus size={13} />
      </IconButton>
    </form>
  );
}

/** Add, rename, resize and remove the site's breakpoints. Every change is one command. */
export function BreakpointsPopover() {
  const [open, setOpen] = useState(false);
  const breakpoints = useDoc((doc) => doc.breakpoints);
  // Counted only while the list is open: it walks every style of the site.
  const counts = useDoc((doc) => {
    if (!open) return "";
    const count: Record<string, number> = {};
    for (const decl of Object.values(doc.styles))
      count[decl.breakpointId] = (count[decl.breakpointId] ?? 0) + 1;
    return JSON.stringify(count);
  });
  const styles: Record<string, number> = counts ? JSON.parse(counts) : {};
  const list = Object.values(breakpoints).sort(
    (a, b) =>
      Number(b.id === BASE_BREAKPOINT) - Number(a.id === BASE_BREAKPOINT) ||
      Number(breakpointKind(a) === "min") - Number(breakpointKind(b) === "min") ||
      (breakpointKind(a) === "max"
        ? (b.maxWidth ?? 0) - (a.maxWidth ?? 0)
        : (a.minWidth ?? 0) - (b.minWidth ?? 0)),
  );
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      trigger={
        <Button size="sm" variant="ghost" active={open} data-testid="breakpoints-open">
          <SlidersHorizontal size={13} /> {t("breakpoints.title")}
        </Button>
      }
    >
      <div className="bp-pop" data-testid="breakpoints-popover">
        <p className="bp-hint">{t("breakpoints.hint")}</p>
        <ul className="bp-list">
          {list.map((breakpoint) => (
            <Row
              key={breakpoint.id}
              breakpoint={breakpoint}
              styles={styles[breakpoint.id] ?? 0}
              others={list.filter((other) => other.id !== breakpoint.id)}
            />
          ))}
        </ul>
        <AddForm />
      </div>
    </Popover>
  );
}

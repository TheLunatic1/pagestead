import type { Document } from "@pagestead/schema";
import { Button, IconButton, Input, Segmented } from "@pagestead/ui";
import { Plus, X } from "lucide-react";
import { useCallback, useState } from "react";
import { t } from "../i18n.ts";
import { localSource, useDoc } from "../session.ts";
import { localDeclarations } from "../style-origin.ts";
import { declarationsToText, diffDeclarations, parseCssText } from "./css-text.ts";
import { Section } from "./rows.tsx";
import {
  activeClass,
  commitStyle,
  inspector,
  isValidDeclaration,
  selectedElements,
  useInspector,
} from "./state.ts";
import { useScope } from "./use-style.ts";

const supports = (property: string, value: string) =>
  typeof CSS === "undefined" || CSS.supports(property, value);

/** The declarations of what is being styled, here and now, as `property\nvalue` entries. */
function useDeclarations(): readonly string[] {
  const scope = useScope();
  const select = useCallback(
    (doc: Document) => {
      const first = selectedElements(doc, scope.selection)[0];
      const classId = activeClass(doc, scope.selection, scope.classId);
      if (classId === null && first === undefined) return [];
      const sourceId = classId ?? localSource(first!, scope.variantId);
      return localDeclarations(doc, sourceId, scope.breakpointId, scope.styleState).map(
        (d) => `${d.property}\n${d.value}`,
      );
    },
    [scope],
  );
  return useDoc(select);
}

const split = (entry: string): [string, string] => {
  const at = entry.indexOf("\n");
  return [entry.slice(0, at), entry.slice(at + 1)];
};

/** One row per declaration, with a row to add one: everything by mouse except the typing. */
function DeclarationList({ entries }: { entries: readonly string[] }) {
  const [draft, setDraft] = useState({ property: "", value: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const add = (next: { property: string; value: string }) => {
    const property = next.property.trim().startsWith("--")
      ? next.property.trim()
      : next.property.trim().toLowerCase();
    const value = next.value.trim();
    if (property === "" || value === "") return setDraft(next);
    if (!isValidDeclaration(property, value))
      return setProblem(t("inspector.invalid", { property, value }));
    setProblem(null);
    commitStyle({ [property]: value });
    setDraft({ property: "", value: "" });
  };
  return (
    <div className="css-list" data-testid="css-list">
      {entries.map((entry) => {
        const [property, value] = split(entry);
        return (
          <div className="css-row" key={property} data-testid="css-row" data-property={property}>
            <Input
              mono
              aria-label={t("inspector.css.property")}
              value={property}
              onCommit={(next) => {
                const name = next.trim().toLowerCase();
                if (name === "" || name === property) return;
                // The old property goes and the new one takes its value, as one step.
                commitStyle({ [property]: "", [name]: value });
              }}
            />
            <Input
              mono
              aria-label={`${property} ${t("inspector.css.value")}`}
              data-testid={`css-value-${property}`}
              value={value}
              onCommit={(next) => commitStyle({ [property]: next })}
            />
            <IconButton
              size="sm"
              label={t("inspector.css.remove", { property })}
              onClick={() => commitStyle({ [property]: "" })}
              data-testid={`css-remove-${property}`}
            >
              <X size={11} />
            </IconButton>
          </div>
        );
      })}
      <div className="css-row css-row-new">
        <Input
          mono
          aria-label={t("inspector.css.add")}
          data-testid="css-new-property"
          placeholder={t("inspector.css.property")}
          invalid={problem !== null}
          value={draft.property}
          onChange={(property) => setDraft((old) => ({ ...old, property }))}
          onCommit={(property) => add({ ...draft, property })}
        />
        <Input
          mono
          aria-label={`${t("inspector.css.add")} ${t("inspector.css.value")}`}
          data-testid="css-new-value"
          placeholder={t("inspector.css.value")}
          invalid={problem !== null}
          value={draft.value}
          onChange={(value) => setDraft((old) => ({ ...old, value }))}
          onCommit={(value) => add({ ...draft, value })}
        />
        <IconButton
          size="sm"
          label={t("inspector.css.add")}
          onClick={() => add(draft)}
          data-testid="css-add"
        >
          <Plus size={11} />
        </IconButton>
      </div>
      {problem && (
        <p className="insp-note insp-problem" role="alert" data-testid="css-problem">
          {problem}
        </p>
      )}
    </div>
  );
}

/**
 * The same declarations as text. While the text is untouched it follows the document,
 * so a change made with any control shows here; once edited it is the user's draft
 * until applied or reverted. Applying writes the difference as one step, and only when
 * every line is a valid declaration: otherwise the bad lines are listed and nothing is written.
 */
function DeclarationText({ entries }: { entries: readonly string[] }) {
  const current = declarationsToText(
    entries.map((entry) => {
      const [property, value] = split(entry);
      return { property, value };
    }),
  );
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? current;
  const parsed = draft === null ? null : parseCssText(draft, supports);
  const problems = parsed?.problems ?? [];
  const apply = () => {
    if (!parsed || problems.length > 0) return;
    const now = Object.fromEntries(entries.map(split));
    if (commitStyle(diffDeclarations(now, parsed.declarations))) setDraft(null);
  };
  return (
    <div className="css-text">
      <textarea
        className="css-textarea ui-scroll"
        aria-label={t("inspector.css.text")}
        aria-invalid={problems.length > 0 || undefined}
        data-testid="css-text"
        spellCheck={false}
        rows={Math.min(16, Math.max(4, text.split("\n").length + 1))}
        placeholder={t("inspector.css.placeholder")}
        value={text}
        onChange={(event) => setDraft(event.target.value === current ? null : event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            apply();
          } else if (event.key === "Escape") setDraft(null);
        }}
      />
      {problems.length > 0 && (
        <ul className="css-problems" role="alert" data-testid="css-text-problems">
          {problems.map((problem) => (
            <li key={`${problem.line}-${problem.text}`}>
              {t(`inspector.css.problem.${problem.reason}`, {
                line: problem.line,
                text: problem.text,
              })}
            </li>
          ))}
        </ul>
      )}
      {draft !== null && (
        <div className="insp-buttons">
          <Button
            size="sm"
            variant="primary"
            disabled={problems.length > 0}
            onClick={apply}
            data-testid="css-apply"
          >
            {t("inspector.css.apply")}
          </Button>
          <Button size="sm" onClick={() => setDraft(null)} data-testid="css-revert">
            {t("inspector.css.revert")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function CssSection() {
  const mode = useInspector((s) => s.cssMode);
  const entries = useDeclarations();
  return (
    <Section name="css" title={t("inspector.css")}>
      <Segmented
        ariaLabel={t("inspector.css.mode")}
        size="sm"
        value={mode}
        onChange={(value) => inspector.set({ cssMode: value === "text" ? "text" : "list" })}
        options={[
          { value: "list", label: t("inspector.css.list") },
          { value: "text", label: t("inspector.css.asText") },
        ]}
      />
      {mode === "text" ? (
        <DeclarationText entries={entries} />
      ) : (
        <DeclarationList entries={entries} />
      )}
    </Section>
  );
}

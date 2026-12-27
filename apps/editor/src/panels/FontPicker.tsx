import { type FontFamily, siteFonts } from "@pagestead/css";
import { Input, Popover } from "@pagestead/ui";
import { Check, ChevronDown, Download } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { tokenNameOf, tokenReference } from "../inspector/color.ts";
import { commitStyle } from "../inspector/state.ts";
import { useStyle } from "../inspector/use-style.ts";
import { notify, useDoc } from "../session.ts";
import { fontStack, SYSTEM_STACKS } from "../theme/font-options.ts";
import { type CatalogEntry, installFont, listFonts } from "../theme/state.ts";

interface Choice {
  value: string;
  label: string;
  /** What the name is written in. */
  sample: string;
}

/** The first family of a stack, without quotes: what a person calls the font. */
const familyOf = (stack: string) => (stack.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");

function Group(props: {
  title: string;
  choices: readonly Choice[];
  current: string;
  onPick(value: string): void;
}) {
  if (props.choices.length === 0) return null;
  return (
    <>
      <span className="ui-micro font-pick-title">{props.title}</span>
      {props.choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          className="font-pick-row"
          data-active={choice.value === props.current || undefined}
          style={{ fontFamily: choice.sample }}
          onClick={() => props.onPick(choice.value)}
          data-testid="font-choice"
        >
          <span>{choice.label}</span>
          {choice.value === props.current && <Check size={12} />}
        </button>
      ))}
    </>
  );
}

function FontList({ current, onDone }: { current: string; onDone(): void }) {
  const tokens = useDoc((doc) =>
    Object.values(doc.tokens)
      .filter((token) => token.kind === "font")
      .sort((a, b) => (a.name < b.name ? -1 : 1)),
  );
  const fonts = useDoc(siteFonts);
  const [catalog, setCatalog] = useState<readonly CatalogEntry[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!hasEngine()) return;
    let live = true;
    listFonts().then(
      (list) => live && setCatalog(list.catalog),
      (error: unknown) =>
        live && notify(t("theme.fonts.error", { message: errorText(error) }), "error"),
    );
    return () => {
      live = false;
    };
  }, []);

  const asked = query.trim().toLowerCase();
  const matching = <T,>(list: readonly T[], label: (item: T) => string) =>
    list.filter((item) => label(item).toLowerCase().includes(asked));
  const label = (choice: Choice) => choice.label;
  const theme = tokens.map((token) => ({
    value: tokenReference(token.name),
    label: t("font.pick.theme", {
      name: token.name.replace(/^font-/, ""),
      family: familyOf(token.value),
    }),
    sample: token.value,
  }));
  const own = fonts.map((font: FontFamily) => ({
    value: fontStack(font),
    label: font.family,
    sample: fontStack(font),
  }));
  const system = SYSTEM_STACKS.map((stack) => ({
    value: stack.value,
    label: t(stack.key),
    sample: stack.value,
  }));
  const have = new Set(fonts.map((font) => font.catalogId ?? ""));
  const more = matching(
    catalog.filter((entry) => !have.has(entry.id)),
    (entry) => `${entry.family} ${entry.category}`,
  );

  const pick = (value: string) => {
    commitStyle({ "font-family": value });
    onDone();
  };
  /** Add the font to the site and use it here: one step to undo. */
  const install = async (entry: CatalogEntry) => {
    setBusy(entry.id);
    try {
      const font = await installFont(entry.id);
      commitStyle({ "font-family": fontStack(font) }, [{ name: "font.add", input: { font } }]);
      onDone();
    } catch (error) {
      notify(t("theme.fonts.error", { message: errorText(error) }), "error");
      setBusy(null);
    }
  };

  return (
    <div className="font-pick">
      <Input
        value={query}
        onChange={setQuery}
        placeholder={t("font.pick.search")}
        aria-label={t("font.pick.search")}
        data-testid="font-pick-search"
      />
      <div className="font-pick-list ui-scroll">
        <Group
          title={t("font.pick.group.theme")}
          choices={matching(theme, label)}
          current={current}
          onPick={pick}
        />
        <Group
          title={t("font.pick.group.site")}
          choices={matching(own, label)}
          current={current}
          onPick={pick}
        />
        <Group
          title={t("font.pick.group.system")}
          choices={matching(system, label)}
          current={current}
          onPick={pick}
        />
        {more.length > 0 && (
          <span className="ui-micro font-pick-title">{t("font.pick.group.more")}</span>
        )}
        {more.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className="font-pick-row"
            disabled={busy !== null}
            onClick={() => void install(entry)}
            data-testid={`font-pick-${entry.id}`}
          >
            <span>{entry.family}</span>
            <span className="ui-micro">
              {busy === entry.id ? t("theme.fonts.installing") : entry.category}
            </span>
            <Download size={12} />
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The font of the selected text, by name, and every font it could have instead: in the
 * floating toolbar, and as wide as its row (`field`) in the Inspector.
 */
export function FontPicker({ field = false }: { field?: boolean }) {
  const style = useStyle("font-family");
  const [open, setOpen] = useState(false);
  const token = tokenNameOf(style.value ?? "");
  const stack = useDoc((doc) =>
    token ? Object.values(doc.tokens).find((each) => each.name === token)?.value : undefined,
  );
  const name = useMemo(
    () =>
      familyOf(
        stack ?? (style.value?.startsWith("var(") ? style.placeholder : style.value) ?? "",
      ) || familyOf(style.placeholder),
    [stack, style.value, style.placeholder],
  );
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      trigger={
        <button
          type="button"
          className="floatbar-font"
          data-field={field || undefined}
          aria-label={t("font.pick")}
          title={t("font.pick")}
          data-testid={field ? "style-font-family" : "tb-font"}
        >
          <span>{name}</span>
          <ChevronDown size={12} />
        </button>
      }
    >
      <FontList current={style.value ?? ""} onDone={() => setOpen(false)} />
    </Popover>
  );
}

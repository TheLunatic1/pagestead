import { markdown } from "@pagestead/doc";
import { IconButton, Segmented } from "@pagestead/ui";
import {
  Bold,
  Code,
  Heading2,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Quote,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { errorText } from "../engine.ts";
import { type MessageKey, t } from "../i18n.ts";
import { openImages, type PickedImage } from "../media/library.ts";
import { uploadImage } from "../media.ts";
import { notify } from "../session.ts";
import { markLines, wrap } from "./text.ts";

const IDLE = 900;

/**
 * Text you can edit for a while before it is recorded: when typing pauses, when the field
 * is left, and when it goes away with something unsaved in it.
 */
export function useDraft(value: string, commit: (text: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const live = useRef<{ draft: string | null; commit: (text: string) => void }>({
    draft: null,
    commit,
  });
  live.current.commit = commit;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = () => {
    clearTimeout(timer.current);
    const text = live.current.draft;
    if (text === null) return;
    live.current.draft = null;
    live.current.commit(text);
    setDraft(null);
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  return {
    text: draft ?? value,
    change(text: string) {
      live.current.draft = text;
      setDraft(text);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => flushRef.current(), IDLE);
    },
    flush,
  };
}

const TOOLS: readonly {
  id: MessageKey;
  icon: React.ReactNode;
  key?: string;
  apply(text: string): string;
  /** Works on whole lines, not on the exact selection. */
  lines?: boolean;
}[] = [
  { id: "content.md.bold", icon: <Bold size={13} />, key: "b", apply: (s) => wrap(s, "**", "**") },
  {
    id: "content.md.italic",
    icon: <Italic size={13} />,
    key: "i",
    apply: (s) => wrap(s, "_", "_"),
  },
  {
    id: "content.md.heading",
    icon: <Heading2 size={13} />,
    lines: true,
    apply: (s) => markLines(s, "## "),
  },
  {
    id: "content.md.list",
    icon: <List size={13} />,
    lines: true,
    apply: (s) => markLines(s, "- "),
  },
  {
    id: "content.md.numbered",
    icon: <ListOrdered size={13} />,
    lines: true,
    apply: (s) => markLines(s, "1. "),
  },
  {
    id: "content.md.quote",
    icon: <Quote size={13} />,
    lines: true,
    apply: (s) => markLines(s, "> "),
  },
  { id: "content.md.code", icon: <Code size={13} />, apply: (s) => wrap(s, "`", "`") },
  {
    id: "content.md.link",
    icon: <LinkIcon size={13} />,
    key: "k",
    apply: (s) => (/^https?:\/\/\S+$/.test(s) ? `[](${s})` : `[${s}](https://)`),
  },
];

/** Rich text as Markdown: what is typed is what the entry's file holds. */
export function MarkdownEditor(props: {
  label: string;
  value: string;
  onCommit(text: string): void;
  "data-testid"?: string;
}) {
  const { text, change, flush } = useDraft(props.value, props.onCommit);
  const [view, setView] = useState("write");
  const area = useRef<HTMLTextAreaElement | null>(null);
  const rendered = view === "preview" ? markdown(text) : undefined;
  const words = text.split(/\s+/).filter(Boolean).length;

  const replace = (start: number, end: number, by: string) => {
    const element = area.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(start, end);
    // Through the browser, so its own undo inside the field covers it.
    if (!document.execCommand("insertText", false, by)) {
      element.setRangeText(by, start, end, "end");
      change(element.value);
    }
    element.setSelectionRange(start, start + by.length);
  };
  const use = (tool: (typeof TOOLS)[number]) => {
    const element = area.current;
    if (!element) return;
    let { selectionStart: start, selectionEnd: end } = element;
    if (tool.lines) {
      start = element.value.lastIndexOf("\n", start - 1) + 1;
      const next = element.value.indexOf("\n", end);
      end = next < 0 ? element.value.length : next;
    }
    replace(start, end, tool.apply(element.value.slice(start, end)));
  };
  const insertImage = ({ url, alt = "" }: PickedImage) => {
    const element = area.current;
    // A bracket would end the description early.
    const said = alt.replace(/[[\]\\]/g, "");
    if (element) replace(element.selectionStart, element.selectionEnd, `![${said}](${url})`);
  };
  const addImage = async (file: File) => {
    try {
      insertImage(await uploadImage(file.name, file));
    } catch (error) {
      notify(errorText(error), "error");
    }
  };

  return (
    <div className="md">
      <div className="md-bar">
        {view === "write" &&
          TOOLS.map((tool) => (
            <IconButton
              key={tool.id}
              size="sm"
              label={t(tool.id)}
              shortcut={tool.key ? `Ctrl+${tool.key.toUpperCase()}` : undefined}
              // The selection in the text must survive the press.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => use(tool)}
              data-testid={`md-${tool.id.slice("content.md.".length)}`}
            >
              {tool.icon}
            </IconButton>
          ))}
        {view === "write" && (
          <IconButton
            size="sm"
            label={t("content.md.image")}
            onClick={() => openImages(insertImage)}
            data-testid="md-image"
          >
            <ImageIcon size={13} />
          </IconButton>
        )}
        <span className="md-space" />
        <span className="md-count">
          {words} {t("content.md.words")}
        </span>
        <Segmented
          size="sm"
          ariaLabel={props.label}
          value={view}
          onChange={setView}
          options={[
            { value: "write", label: t("content.md.write") },
            { value: "preview", label: t("content.md.preview") },
          ]}
        />
      </div>
      {rendered ? (
        <div
          className="md-preview ui-scroll"
          data-testid="md-preview"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: `markdown` escapes all markup in the text
          dangerouslySetInnerHTML={{ __html: rendered.html }}
        />
      ) : (
        <textarea
          ref={area}
          className="md-text ui-scroll"
          aria-label={props.label}
          data-testid={props["data-testid"]}
          value={text}
          onChange={(event) => change(event.target.value)}
          onBlur={flush}
          onKeyDown={(event) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
            const tool = TOOLS.find((each) => each.key === event.key.toLowerCase());
            if (!tool) return;
            event.preventDefault();
            event.stopPropagation();
            use(tool);
          }}
          onDrop={(event) => {
            const file = [...event.dataTransfer.files].find((each) =>
              each.type.startsWith("image/"),
            );
            if (!file) return;
            event.preventDefault();
            void addImage(file);
          }}
        />
      )}
    </div>
  );
}

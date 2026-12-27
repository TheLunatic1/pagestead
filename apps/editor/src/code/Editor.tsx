import { indentWithTab } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { Problem } from "./state.ts";

const language = (path: string) => {
  const end = path.slice(path.lastIndexOf(".") + 1);
  if (end === "css") return css();
  if (end === "json") return json();
  if (end === "md") return markdown();
  return /^[tj]sx?$|^mjs$/.test(end)
    ? javascript({ jsx: /x$/.test(end), typescript: end.startsWith("t") })
    : [];
};

/** One file in CodeMirror. It is loaded only when somebody opens the code. */
export default function Editor({
  path,
  text,
  problems,
  onChange,
  onSave,
}: {
  path: string;
  text: string;
  problems: readonly Problem[];
  onChange(text: string): void;
  onSave(): void;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const calls = useRef({ onChange, onSave });
  calls.current = { onChange, onSave };

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new file is a new editor
  useEffect(() => {
    if (!host.current) return;
    const theme = new Compartment();
    const dark = () => (document.documentElement.dataset.studioTheme === "light" ? [] : oneDark);
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                calls.current.onSave();
                return true;
              },
            },
            indentWithTab,
          ]),
          basicSetup,
          language(path),
          theme.of(dark()),
          EditorState.tabSize.of(2),
          EditorView.contentAttributes.of({ "aria-label": path }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) calls.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    editor.focus();
    const observer = new MutationObserver(() =>
      editor.dispatch({ effects: theme.reconfigure(dark()) }),
    );
    observer.observe(document.documentElement, { attributeFilter: ["data-studio-theme"] });
    return () => {
      observer.disconnect();
      editor.destroy();
      view.current = null;
    };
  }, [path]);

  // The file was loaded again, or written by somebody else.
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== text)
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } });
  }, [text]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const { doc } = editor.state;
    const marks = problems.map(({ line, message }): Diagnostic => {
      const at = doc.line(Math.min(Math.max(line ?? 1, 1), doc.lines));
      return { from: at.from, to: at.to, severity: "error", message };
    });
    editor.dispatch(setDiagnostics(editor.state, marks));
  }, [problems]);

  return <div className="code-editor" ref={host} data-testid="code-editor" />;
}

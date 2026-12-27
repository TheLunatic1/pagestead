import { api, errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { notify } from "../session.ts";
import { createStore, useSelector } from "../store.ts";
import { type Group, newFile } from "./files.ts";

export interface CodeFile {
  path: string;
  size: number;
}
export interface Problem {
  file?: string;
  line?: number;
  message: string;
}
export interface FunctionsView {
  functions: {
    route: string;
    file: string;
    methods: string[];
    schedule: string | null;
    events: string[];
    problem?: string;
  }[];
  problems: Problem[];
  waiting: string[];
  state: string;
  env: { name: string; source: "studio" | "host" }[];
}

interface CodeState {
  open: boolean;
  files: readonly CodeFile[];
  packages: readonly { name: string; version: string }[];
  problems: readonly Problem[];
  /** Written by an AI and allowed by nobody yet. */
  held: readonly { path: string; by: string }[];
  functions: FunctionsView | null;
  /** The open file, as it is on disk and as it is in the editor. */
  file: { path: string; saved: string; version: string } | null;
  text: string;
  busy: boolean;
}

export const code = createStore<CodeState>({
  open: false,
  files: [],
  packages: [],
  problems: [],
  held: [],
  functions: null,
  file: null,
  text: "",
  busy: false,
});
export const useCode = <R>(selector: (state: CodeState) => R): R =>
  useSelector(code.subscribe, code.get, selector);

export const isDirty = ({ file, text }: CodeState = code.get()) =>
  file !== null && file.saved !== text;

/** Whatever happens in `work` while the screen waits; says what went wrong. */
export async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  code.set({ busy: true });
  try {
    return await work();
  } catch (error) {
    notify(errorText(error), "error");
    return undefined;
  } finally {
    code.set({ busy: false });
  }
}

export async function refreshCode(): Promise<void> {
  const [{ problems, ...list }, functions] = await Promise.all([
    api<{
      files: CodeFile[];
      packages: { name: string; version: string }[];
      problems: Problem[];
      held: { path: string; by: string }[];
    }>("GET", "code"),
    // An Engine without server functions has no such route.
    api<FunctionsView>("GET", "functions").catch(() => null),
  ]);
  code.set({
    ...list,
    functions,
    problems: [...problems, ...(functions?.problems ?? [])],
  });
}

export function openCode(): void {
  code.set({ open: true });
  void attempt(refreshCode);
}

export async function openFile(path: string): Promise<void> {
  await attempt(async () => {
    const { text, version } = await api<{ text: string; version: string }>(
      "GET",
      `code/file?path=${encodeURIComponent(path)}`,
    );
    code.set({ file: { path, saved: text, version }, text });
  });
}

export async function saveFile(): Promise<void> {
  const { file, text } = code.get();
  if (!file || !isDirty()) return;
  await attempt(async () => {
    const { version } = await api<{ version: string }>("PUT", "code/file", {
      path: file.path,
      text,
      version: file.version,
    });
    code.set({ file: { path: file.path, saved: text, version } });
    await refreshCode();
    if (!code.get().problems.some((problem) => problem.file === file.path)) notify(t("code.saved"));
  });
}

/** Exactly the text that is on the screen. */
export async function allowFile(): Promise<void> {
  const { file } = code.get();
  if (!file) return;
  await attempt(async () => {
    await api("POST", "code/allow", { path: file.path, version: file.version });
    await refreshCode();
  });
}

export async function createFile(group: Group, typed: string): Promise<boolean> {
  const { path, text } = newFile(group, typed);
  const made = await attempt(async () => {
    await api("PUT", "code/file", { path, text, version: null });
    await refreshCode();
    return true;
  });
  if (made) await openFile(path);
  return made === true;
}

export async function renameFile(to: string): Promise<boolean> {
  const { file } = code.get();
  if (!file) return false;
  const done = await attempt(async () => {
    await api("POST", "code/rename", { from: file.path, to });
    code.set({ file: { ...file, path: to } });
    await refreshCode();
    return true;
  });
  return done === true;
}

export async function deleteFile(): Promise<void> {
  const { file } = code.get();
  if (!file) return;
  await attempt(async () => {
    await api("DELETE", `code/file?path=${encodeURIComponent(file.path)}`);
    code.set({ file: null, text: "" });
    await refreshCode();
  });
}

import { ApiError, api, engineSite } from "../engine.ts";
import { t } from "../i18n.ts";
import { createStore, useSelector } from "../store.ts";

export type ImportScreen = "wordpress" | "packs";
const imports = createStore<{ open: ImportScreen | null }>({ open: null });
export const useImportScreen = () => useSelector(imports.subscribe, imports.get, (s) => s.open);
export const openImport = (open: ImportScreen) => imports.set({ open });
export const closeImport = () => imports.set({ open: null });

const address = (path: string) => `/_api/${path}?site=${encodeURIComponent(engineSite() ?? "")}`;

async function answered(response: Response): Promise<Response> {
  if (response.ok) return response;
  const { error } = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
  throw new ApiError(
    "refused",
    error?.message ?? t("error.http", { status: response.status }),
    response.status,
  );
}

/** Hand a file to the Engine, which keeps it for a while under the key it gives back. */
export async function sendFile(file: File): Promise<string> {
  const response = await answered(
    await fetch(address("files"), { method: "POST", credentials: "same-origin", body: file }),
  );
  return ((await response.json()) as { key: string }).key;
}

/** Ask for a file and give it to the person as a download. */
export async function download(method: "GET" | "POST", path: string, name: string, body?: unknown) {
  const response = await answered(
    await fetch(address(path), {
      method,
      credentials: "same-origin",
      ...(body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }),
  );
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export interface WordPressFound {
  title: string;
  posts: number;
  drafts: number;
  pages: number;
  images: number;
  left: Record<string, number>;
}
export interface WordPressReport {
  posts: number;
  pages: number;
  images: number;
  redirects: number;
  skipped: number;
  missing: { url: string; why: string }[];
  codes: string[];
}

export const lookAtWordPress = async (file: File) => {
  const key = await sendFile(file);
  const { found } = await api<{ found: WordPressFound }>("POST", "import/wordpress/look", { key });
  return { key, found };
};

/** The answer comes in lines while the Engine works. */
export async function importWordPress(
  key: string,
  collection: string,
  progress: (done: number, of: number) => void,
): Promise<WordPressReport> {
  const response = await answered(
    await fetch(address("import/wordpress"), {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, collection }),
    }),
  );
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done) throw new ApiError("broke", t("wp.broke"));
    const lines = (rest + value).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const said = JSON.parse(line) as {
        done?: number;
        of?: number;
        report?: WordPressReport;
        error?: string;
      };
      if (said.error !== undefined) throw new ApiError("refused", said.error);
      if (said.report) return said.report;
      if (said.done !== undefined) progress(said.done, said.of ?? 0);
    }
  }
}

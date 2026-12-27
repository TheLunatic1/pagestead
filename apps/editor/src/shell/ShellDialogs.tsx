import { PageDeleteDialog, PageSettingsDialog } from "./PageDialogs.tsx";
import { Preview } from "./Preview.tsx";
import { Shortcuts } from "./Shortcuts.tsx";
import { useShell } from "./shell.ts";

/** Whatever the shell has open over the Studio: page settings, a confirmation, the sheet, the preview. */
export function ShellDialogs() {
  const dialog = useShell((s) => s.dialog);
  if (!dialog) return null;
  switch (dialog.kind) {
    case "page-settings":
      return <PageSettingsDialog pageId={dialog.pageId} />;
    case "page-delete":
      return <PageDeleteDialog pageId={dialog.pageId} />;
    case "shortcuts":
      return <Shortcuts />;
    case "preview":
      return <Preview />;
  }
}

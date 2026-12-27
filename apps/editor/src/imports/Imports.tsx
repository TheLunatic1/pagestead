import { PacksDialog } from "./PacksDialog.tsx";
import { useImportScreen } from "./state.ts";
import { WordPressDialog } from "./WordPressDialog.tsx";

export function Imports() {
  const open = useImportScreen();
  return open === "wordpress" ? <WordPressDialog /> : open === "packs" ? <PacksDialog /> : null;
}

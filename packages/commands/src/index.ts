import { automationCommands } from "./automations.ts";
import { breakpointCommands } from "./breakpoints.ts";
import { classCommands } from "./classes.ts";
import { componentCommands } from "./components.ts";
import { contentCommands } from "./content.ts";
import { coreCommands } from "./core.ts";
import { elementCommands } from "./element.ts";
import { formCommands } from "./forms.ts";
import { languageCommands } from "./languages.ts";
import { mediaCommands } from "./media.ts";
import { pageCommands } from "./pages.ts";
import { CommandRegistry } from "./registry.ts";
import { storeCommands } from "./store.ts";
import { structureCommands } from "./structure.ts";
import { themeCommands } from "./theme.ts";
import { tokenCommands } from "./tokens.ts";
import { webCommands } from "./web.ts";
import { writingCommands } from "./writing.ts";

export * from "./breakpoints.ts";
export * from "./classes.ts";
export * from "./components.ts";
export * from "./content.ts";
export * from "./core.ts";
export * from "./element.ts";
export * from "./forms.ts";
export * from "./media.ts";
export * from "./pages.ts";
export * from "./presets.ts";
export { resolveRefs } from "./refs.ts";
export * from "./registry.ts";
export * from "./structure.ts";
export * from "./theme.ts";
export * from "./tokens.ts";
export * from "./web.ts";
export * from "./writing.ts";

/** A registry with every built-in command. */
export function createRegistry(): CommandRegistry {
  return new CommandRegistry().register(
    ...coreCommands,
    ...classCommands,
    ...pageCommands,
    ...breakpointCommands,
    ...structureCommands,
    ...elementCommands,
    ...tokenCommands,
    ...themeCommands,
    ...componentCommands,
    ...contentCommands,
    ...formCommands,
    ...storeCommands,
    ...languageCommands,
    ...automationCommands,
    ...mediaCommands,
    ...webCommands,
    ...writingCommands,
  );
}

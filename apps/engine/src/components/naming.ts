/** Where a site keeps its React components, site-relative. */
export const COMPONENT_DIR = "code/components";
const EXTENSIONS = /\.(tsx|jsx|ts|js)$/;
const TAG_BODY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Whether a file under `code/components/` is looked at as a component at all. Left out:
 * type declarations, tests and stories, and anything in or named with a leading `_` or
 * `.`, which is how an author keeps a helper next to the components that use it.
 */
export function isComponentFile(file: string): boolean {
  if (!file.startsWith(`${COMPONENT_DIR}/`) || !EXTENSIONS.test(file)) return false;
  const segments = file.slice(COMPONENT_DIR.length + 1).split("/");
  if (segments.some((segment) => segment.startsWith("_") || segment.startsWith("."))) return false;
  if (segments.includes("node_modules")) return false;
  return !/\.(d|test|spec|stories)\.[a-z]+$/.test(file);
}

/** The name a component is known by: its file name, or its folder's for `index.*`. */
export function componentName(file: string): string | undefined {
  const segments = file.slice(COMPONENT_DIR.length + 1).split("/");
  const base = (segments.pop() ?? "").replace(EXTENSIONS, "");
  if (base !== "index") return base;
  // `code/components/index.tsx` names nothing.
  return segments.pop();
}

/**
 * The custom tag a page uses for a component: `c-` plus the name in kebab case.
 *
 *   Hello.tsx -> c-hello          HeroBanner.tsx -> c-hero-banner
 *   Hero3D.tsx -> c-hero3d        HTMLBlock.tsx -> c-html-block
 *   pricing_table.tsx -> c-pricing-table       Hero/index.tsx -> c-hero
 *
 * A new word starts where a lowercase letter meets a capital, and where a run of
 * capitals meets a capitalised word. A digit never starts one, so `3D` stays whole.
 * Anything that is not an ASCII letter or digit separates words. Folders do not count:
 * the tag comes from the name alone, which keeps it stable when a file is moved.
 * Returns undefined when nothing usable is left (`+.tsx`, `日本語.tsx`).
 */
export function tagForFile(file: string): string | undefined {
  const name = componentName(file);
  if (name === undefined) return undefined;
  const body = name
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return TAG_BODY.test(body) ? `c-${body}` : undefined;
}

export interface NamedComponent {
  tag: string;
  /** For people: "Hero3D". */
  name: string;
  /** Site-relative POSIX path. */
  file: string;
}

export interface NamingProblem {
  file: string;
  message: string;
}

/**
 * Give every component file its tag. Two files can ask for the same one (`Hero.tsx` and
 * `hero.jsx`, or `Hero.tsx` in two folders). The first in path order keeps it, so the
 * outcome does not depend on the order the disk lists files in; each other file is
 * reported and left out until it is renamed.
 */
export function assignTags(files: readonly string[]): {
  components: NamedComponent[];
  problems: NamingProblem[];
} {
  const components: NamedComponent[] = [];
  const problems: NamingProblem[] = [];
  const owner = new Map<string, string>();
  for (const file of [...files].sort()) {
    const tag = tagForFile(file);
    if (tag === undefined) {
      problems.push({
        file,
        message:
          "this file name cannot become a component tag; use letters and digits, e.g. Hero.tsx",
      });
      continue;
    }
    const first = owner.get(tag);
    if (first !== undefined) {
      problems.push({
        file,
        message: `the tag <${tag}> already belongs to ${first}; rename one of the two files`,
      });
      continue;
    }
    owner.set(tag, file);
    components.push({ tag, name: componentName(file) ?? tag, file });
  }
  return { components, problems };
}

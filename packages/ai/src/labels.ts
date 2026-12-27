import { getRecord } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";

/** What a step is called in the chat while it runs and when it is done, for people. */
type Label = readonly [doing: string, done: string];
type Input = Record<string, unknown>;

const PLAIN: Record<string, Label> = {
  get_site_overview: ["Looking at the site", "Looked at the site"],
  query_entries: ["Reading the content", "Read the content"],
  get_base_styles: ["Reading the base styles", "Read the base styles"],
  search_commands: ["Looking up how to do it", "Looked up how to do it"],
  list_components: ["Looking at the components", "Looked at the components"],
  list_design_options: ["Looking at themes and fonts", "Looked at themes and fonts"],
  list_images: ["Looking at the images", "Looked at the images"],
  search_library: ["Searching the section library", "Searched the section library"],
  read_library_item: ["Reading a section", "Read a section"],
  set_theme: ["Changing the theme", "Changed the theme"],
  set_styles: ["Changing styles", "Changed styles"],
  build_from_template: ["Building the pages", "Built the pages"],
  look_at_page: ["Checking how it looks", "Checked how it looks"],
  apply_changes: ["Making several changes", "Made several changes"],
};

/** Tools whose label names the page: [doing, done] with the page's name put after it. */
const ON_PAGE: Record<string, Label> = {
  get_page_outline: ["Reading", "Read"],
  get_page_html: ["Reading", "Read"],
  get_node: ["Reading a part of", "Read a part of"],
  insert_html: ["Adding a section to", "Added a section to"],
  insert_library_item: ["Adding a section to", "Added a section to"],
  replace_html: ["Redesigning a section of", "Redesigned a section of"],
  update_node: ["Editing", "Edited"],
  duplicate_node: ["Copying a part of", "Copied a part of"],
  move_node: ["Moving a part of", "Moved a part of"],
  remove_nodes: ["Removing a part of", "Removed a part of"],
  place_component: ["Placing a component on", "Placed a component on"],
};

const VERBS: Record<string, Label> = {
  create: ["Creating", "Created"],
  add: ["Adding", "Added"],
  insert: ["Adding", "Added"],
  remove: ["Removing", "Removed"],
  duplicate: ["Copying", "Copied"],
  move: ["Moving", "Moved"],
  rename: ["Renaming", "Renamed"],
};

const NOUNS: Record<string, string> = {
  node: "a part of the page",
  page: "a page",
  entry: "an entry",
  collection: "a collection",
  component: "a component",
  instance: "a component",
  class: "a class",
  token: "a design token",
  style: "styles",
  baseStyle: "the base styles",
  theme: "the theme",
  breakpoint: "a breakpoint",
  redirect: "a redirect",
  media: "an image",
  font: "a font",
  site: "the site",
};

const text = (value: unknown) => (typeof value === "string" ? value : "");
const short = (value: string) => (value.length > 40 ? `${value.slice(0, 39)}…` : value);

function pageName(doc: Document, input: Input): string {
  const ids = Array.isArray(input.ids) ? input.ids : [];
  const node = [input.parentId, input.id, input.rootId, ids[0]]
    .map((id) => getRecord(doc.nodes, text(id)))
    .find(Boolean);
  const ref = text(input.page);
  const page =
    getRecord(doc.pages, node?.pageId ?? ref) ??
    Object.values(doc.pages).find((each) => each.path === (ref || "/"));
  if (page) return short(page.title || page.path);
  const component = node && getRecord(doc.components, node.pageId);
  return component ? short(component.name) : "the page";
}

/** The words for one call. `doc` is the site before the call. */
export function labelOf(tool: string, input: Input, doc: Document): Label {
  if (tool === "run_command") {
    const [noun = "", verb = ""] = text(input.command).split(".");
    const [doing, done] = Object.entries(VERBS).find(([start]) => verb.startsWith(start))?.[1] ?? [
      "Changing",
      "Changed",
    ];
    const what = NOUNS[noun] ?? "the site";
    return [`${doing} ${what}`, `${done} ${what}`];
  }
  if (tool === "create_page") {
    const name = short(text(input.title) || text(input.path));
    return name
      ? [`Creating the page ${name}`, `Created the page ${name}`]
      : ["Creating a page", "Created a page"];
  }
  if (tool === "create_class" || tool === "create_component") {
    const name = short(text(input.name));
    const what = `the ${tool.slice(7)} ${name}`.trim();
    return [`Creating ${what}`, `Created ${what}`];
  }
  if (tool === "install_font") {
    const name = short(text(input.id)) || "a font";
    return [`Installing ${name}`, `Installed ${name}`];
  }
  const onPage = Object.hasOwn(ON_PAGE, tool) ? ON_PAGE[tool] : undefined;
  if (onPage) {
    const name = pageName(doc, input);
    return [`${onPage[0]} ${name}`, `${onPage[1]} ${name}`];
  }
  return (Object.hasOwn(PLAIN, tool) ? PLAIN[tool] : undefined) ?? ["Working", "Done"];
}

/** Before the input is there: what is about to happen, without a page's name. */
export function startLabel(tool: string): string {
  const onPage = Object.hasOwn(ON_PAGE, tool) ? ON_PAGE[tool] : undefined;
  if (onPage) return `${onPage[0]} the page`;
  if (tool === "run_command") return "Making a change";
  if (tool === "create_page") return "Creating a page";
  if (tool.startsWith("create_")) return `Creating a ${tool.slice(7)}`;
  if (tool === "install_font") return "Installing a font";
  return (Object.hasOwn(PLAIN, tool) ? PLAIN[tool]?.[0] : undefined) ?? "Working";
}

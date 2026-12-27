import { THEME_PRESETS } from "@pagestead/commands";
import { children, getRecord } from "@pagestead/doc";
import {
  getTemplate,
  LIBRARY,
  type LibraryItem,
  TEMPLATES,
  type Template,
  templateSectionNode,
} from "@pagestead/library";
import {
  checkTools,
  codeTools,
  type Executor,
  fence,
  formatError,
  importHtml,
  insertImported,
  languageTools,
  lookTools,
  type McpHost,
  outline,
  runAtomic,
  siteTools,
  ToolError,
} from "@pagestead/mcp";
import type { Document, Token } from "@pagestead/schema";
import { z } from "zod";
import { guardHost } from "./guard.ts";
import type { Picture, ToolSpec } from "./types.ts";

export interface FontChoice {
  id: string;
  family: string;
  category: string;
}

/** The site as the assistant sees it: what MCP needs, and what only the Engine can do. */
export interface AiHost extends McpHost {
  /** The font families that can be installed. */
  fonts?: () => readonly FontChoice[];
  /** Put a family's files into the site and describe it, as `font.add` takes it. */
  installFont?: (id: string) => Promise<{ family: string; fallback: string }>;
  /** The images in the site's library. */
  images?: () => Promise<readonly { url: string; alt?: string }[]>;
}

export interface ToolOutcome {
  text: string;
  isError: boolean;
  images?: Picture[];
}

export interface AiTool extends ToolSpec {
  readOnly: boolean;
  run(input: Record<string, unknown>): Promise<ToolOutcome>;
}

const NodeId = z.string().min(1).describe("A node id, as shown by get_page_outline.");
const Index = z
  .number()
  .int()
  .min(0)
  .optional()
  .describe("Position among the parent's children; omit to append at the end.");
const Words = z
  .record(z.string(), z.string())
  .default({})
  .describe("The item's own words exactly as read_library_item lists them -> your words.");
const Links = z
  .record(z.string(), z.string())
  .default({})
  .describe('Where links go, by their words after replacing: {"See the menu": "/menu"}.');

const TOKEN_KINDS: [RegExp, Token["kind"]][] = [
  [/^color-/, "color"],
  [/^font-/, "font"],
  [/^text-/, "font-size"],
  [/^space-/, "spacing"],
  [/^radius/, "radius"],
  [/^shadow/, "shadow"],
];

const ThemeInput = {
  preset: z.string().optional().describe("A theme preset id from list_design_options."),
  tokens: z
    .record(
      z.string(),
      z.union([z.string(), z.object({ light: z.string(), dark: z.string().optional() })]),
    )
    .default({})
    .describe(
      'Token name without dashes -> value, or {light, dark}: {"color-accent": {"light": "#8a3b12", "dark": "#e39a6b"}, "radius": "2px"}. Creates the ones the site lacks.',
    ),
};

function setTheme(
  exec: Executor,
  { preset, tokens }: { preset?: string | undefined; tokens: z.output<typeof ThemeInput.tokens> },
): void {
  if (preset !== undefined) exec.execute("theme.applyPreset", { preset });
  for (const [given, value] of Object.entries(tokens)) {
    const name = given.replace(/^--/, "");
    const { light, dark } = typeof value === "string" ? { light: value, dark: undefined } : value;
    const modes = dark === undefined ? {} : { modes: { dark } };
    const token = Object.values(exec.getDoc().tokens).find((each) => each.name === name);
    if (token) exec.execute("token.update", { id: token.id, value: light, ...modes });
    else {
      const kind = TOKEN_KINDS.find(([match]) => match.test(name))?.[1] ?? "other";
      exec.execute("token.create", { name, kind, value: light, ...modes });
    }
  }
}

type NodeInput = LibraryItem["node"];
const WORD_PROPS = ["alt", "aria-label", "placeholder", "title"];

/** Every piece of text of an item, in order, as the `text` of insert_library_item takes it. */
function wordsOf(node: NodeInput, into = new Set<string>()): Set<string> {
  if (node.text?.trim()) into.add(node.text);
  for (const key of WORD_PROPS) {
    const value = node.props?.[key];
    if (typeof value === "string" && value.trim()) into.add(value);
  }
  for (const child of node.children ?? []) wordsOf(child, into);
  return into;
}

function countTags(node: NodeInput, into: Record<string, number> = {}): Record<string, number> {
  const tag = node.tag;
  if (tag && /^(h[1-6]|img|a|form|input|details|table|ul|li|button|svg)$/.test(tag))
    into[tag] = (into[tag] ?? 0) + 1;
  for (const child of node.children ?? []) countTags(child, into);
  return into;
}

const byId = new Map(LIBRARY.map((item) => [item.id, item]));

function requireItem(id: string): LibraryItem {
  const item = byId.get(id);
  if (!item)
    throw new ToolError(`There is no library item ${JSON.stringify(id)}. Use search_library.`);
  return item;
}

const suffix = () => Math.random().toString(36).slice(2, 6).padEnd(4, "0");

type TemplateSection = Template["pages"][number]["sections"][number];

function sectionNode(
  section: TemplateSection,
  doc: Document,
  site: Parameters<typeof templateSectionNode>[3],
): NodeInput {
  try {
    return templateSectionNode(section, doc, suffix(), site);
  } catch (error) {
    throw new ToolError(
      `${error instanceof Error ? error.message : String(error)}. Words must be given exactly as read_library_item lists them. Nothing was applied.`,
    );
  }
}

/** The props that may spell the name of the business. */
const NAMED_PROPS = ["alt", "aria-label", "placeholder", "title", "href"];

const handleOf = (brand: string): string => brand.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/**
 * Puts one name for another. A template's own words and links are written with its own brand,
 * so it has to be built with that one and renamed afterwards.
 */
function renamer(from: string | undefined, to: string | undefined): (text: string) => string {
  if (!from || !to || from === to) return (text) => text;
  const handles = [handleOf(from), handleOf(to)] as const;
  // A name of symbols or another script has no handle: the old one stays rather than a "-".
  const handle = /[a-z0-9]/.test(handles[1]) ? handles[1] : handles[0];
  return (text) => text.replaceAll(from, () => to).replaceAll(handles[0], () => handle);
}

function renamed(node: NodeInput, rename: (text: string) => string): NodeInput {
  const out: NodeInput = { ...node };
  if (node.text !== undefined) out.text = rename(node.text);
  if (node.children) out.children = node.children.map((child) => renamed(child, rename));
  if (node.props)
    out.props = Object.fromEntries(
      Object.entries(node.props).map(([name, value]) => [
        name,
        typeof value === "string" && NAMED_PROPS.includes(name) ? rename(value) : value,
      ]),
    );
  return out;
}

const PAGE_STYLES = {
  margin: "0",
  "background-color": "var(--color-bg)",
  color: "var(--color-text)",
  "font-family": "var(--font-body)",
};

/** The tools the assistant has beside the ones every agent gets over MCP. */
function ownTools(host: AiHost): AiTool[] {
  const tools: AiTool[] = [];
  function tool<S extends z.ZodObject>(
    name: string,
    description: string,
    input: S,
    readOnly: boolean,
    run: (input: z.output<S>) => string | Promise<string>,
  ): void {
    tools.push({
      name,
      description,
      schema: jsonSchema(input),
      readOnly,
      run: (raw) =>
        running(input, raw, async (value) => ({ text: await run(value), isError: false })),
    });
  }

  tool(
    "list_design_options",
    "What a design can start from: the theme presets, the site templates and the fonts that can be installed. Read-only.",
    z.object({}),
    true,
    () => {
      const token = (preset: (typeof THEME_PRESETS)[number], name: string) =>
        preset.tokens.find((each) => each.name === name)?.value;
      return JSON.stringify({
        presets: THEME_PRESETS.map((preset) => ({
          id: preset.id,
          about: preset.description,
          bg: token(preset, "color-bg"),
          text: token(preset, "color-text"),
          accent: token(preset, "color-accent"),
          radius: token(preset, "radius"),
        })),
        templates: TEMPLATES.map((template) => ({
          id: template.id,
          about: template.description,
          pages: template.pages.map((page) => page.path),
        })),
        fonts: (host.fonts?.() ?? []).map(({ id, category }) => `${id} (${category})`),
      });
    },
  );

  tool(
    "set_theme",
    "Change the look of the whole site in one step: a theme preset and/or the values of design tokens. The names every library item reads: color-bg, color-surface, color-text, color-muted, color-border, color-primary, color-on-primary, color-accent, color-on-accent, font-body, font-heading, text-xs to text-5xl, space-1 to space-24, radius, radius-sm, radius-lg, shadow-sm, shadow-md, shadow-lg, section-y, gutter, container. Give colors a dark value too. For a web font use install_font.",
    z.object(ThemeInput),
    false,
    ({ preset, tokens }) => {
      if (preset === undefined && Object.keys(tokens).length === 0)
        throw new ToolError("[invalid_input] Give `preset`, `tokens`, or both.");
      runAtomic(host, (exec) => setTheme(exec, { preset, tokens }));
      return JSON.stringify({ preset, tokens: Object.keys(tokens) });
    },
  );

  const { installFont } = host;
  if (installFont)
    tool(
      "install_font",
      "Install a font family from the catalog (list_design_options has the ids). The files are stored in the site itself. `use` also makes it the site's heading font, body font or both.",
      z.object({
        id: z.string().min(1),
        use: z.enum(["heading", "body", "both", "none"]).default("none"),
      }),
      false,
      async ({ id, use }) => {
        const { permissions } = host;
        if (permissions && permissions !== "*" && !permissions.has("design.write"))
          throw new ToolError("[forbidden] this person may not change the design. Do not retry.");
        const font = await installFont(id);
        const value = `"${font.family}", ${font.fallback}`;
        const names = { heading: ["font-heading"], body: ["font-body"], none: [] as string[] };
        const wanted = use === "both" ? ["font-heading", "font-body"] : names[use];
        runAtomic(host, (exec) => {
          exec.execute("font.add", { font });
          setTheme(exec, { tokens: Object.fromEntries(wanted.map((name) => [name, value])) });
        });
        return JSON.stringify({ installed: font.family, value, usedBy: wanted });
      },
    );

  const { images } = host;
  if (images)
    tool(
      "list_images",
      "The images people uploaded to this site, with their alt text. Use these addresses for `src`; never invent one. Read-only.",
      z.object({}),
      true,
      async () => {
        const all = await images();
        return all.length === 0
          ? "No images have been uploaded yet."
          : fence(
              all
                .slice(0, 200)
                .map((each) => JSON.stringify(each))
                .join("\n"),
            );
      },
    );

  tool(
    "search_library",
    "Find ready-made, responsive sections and elements that follow the site's theme: headers, heroes, features, pricing, galleries, testimonials, FAQs, contact forms, footers, buttons, cards. Returns ids with a preview of their words. Read-only.",
    z.object({
      query: z.string().default("").describe('Words such as "hero" or "pricing"; empty lists all.'),
      category: z.enum(["sections", "elements"]).default("sections"),
    }),
    true,
    ({ query, category }) => {
      const words = query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      const found = LIBRARY.filter((item) => item.category === category)
        .map((item) => {
          const text =
            `${item.id} ${item.name} ${item.group} ${item.keywords.join(" ")}`.toLowerCase();
          return { item, hits: words.filter((word) => text.includes(word)).length };
        })
        .filter(({ hits }) => words.length === 0 || hits > 0)
        .sort((a, b) => b.hits - a.hits)
        .slice(0, 60);
      if (found.length === 0)
        return `Nothing matches. Groups: ${[...new Set(LIBRARY.map((item) => item.group))].join(", ")}.`;
      return found
        .map(({ item }) => {
          const words = [...wordsOf(item.node)].join(" | ").replace(/\s+/g, " ").slice(0, 110);
          return `${item.id}  ${item.name}  [${item.group}]  ${words}`;
        })
        .join("\n");
    },
  );

  tool(
    "read_library_item",
    "Every piece of text of a library item, exactly as insert_library_item's `text` expects it, and what it is made of. Read-only.",
    z.object({ id: z.string().min(1) }),
    true,
    ({ id }) => {
      const item = requireItem(id);
      return JSON.stringify({
        id,
        name: item.name,
        text: [...wordsOf(item.node)],
        elements: countTags(item.node),
      });
    },
  );

  tool(
    "insert_library_item",
    "Insert a library item as native nodes with your own words and links. Replace ALL its placeholder copy through `text`. Restyle it afterwards like anything else. Returns its id and outline.",
    z.object({
      id: z.string().min(1).describe("Library item id from search_library."),
      parentId: NodeId,
      index: Index,
      text: Words,
      links: Links,
      brand: z.string().optional().describe('The site\'s name, wherever the item says "Acme".'),
      lead: z
        .boolean()
        .default(false)
        .describe("The section opens a page that has no hero: its heading becomes the h1."),
    }),
    false,
    ({ id, parentId, index, text, links, brand, lead }) => {
      requireItem(id);
      const node = sectionNode({ item: id, text, links, lead }, host.getDoc(), { brand });
      const done = host.execute("node.insert", {
        parentId,
        node,
        ...(index === undefined ? {} : { index }),
      });
      const made = (done.result as { id: string }).id;
      return [
        JSON.stringify({ id: made }),
        fence(outline(host.getDoc(), made, { depth: 5, limit: 60 }).text),
      ].join("\n");
    },
  );

  tool(
    "build_from_template",
    "Build the pages of a site template into this site in one step: each page with its sections, words and working links. A quick start when the brief fits one; rewrite the copy for this business afterwards. Refuses pages that already have content. `theme` also takes over the template's colors and fonts.",
    z.object({
      template: z.string().min(1).describe("Template id from list_design_options."),
      brand: z.string().optional().describe("The name of the business."),
      theme: z.boolean().default(true),
    }),
    false,
    ({ template: id, brand, theme }) => {
      const template = getTemplate(id);
      if (!template)
        throw new ToolError(`There is no template ${JSON.stringify(id)}. See list_design_options.`);
      const doc = host.getDoc();
      const existing = new Map(Object.values(doc.pages).map((page) => [page.path, page]));
      const full = template.pages.filter((page) => {
        const known = existing.get(page.path);
        return known && children(doc, known.rootNodeId).length > 0;
      });
      if (full.length > 0)
        throw new ToolError(
          `These pages already have content: ${full.map((page) => page.path).join(", ")}. Nothing was applied.`,
        );
      const site = {
        words: template.words,
        links: template.links,
        brand: template.brand,
      };
      const rename = renamer(template.brand, brand);
      const made = runAtomic(host, (exec) => {
        if (theme) {
          const tokens = Object.entries(template.theme).map(([name, value]) => [
            name,
            typeof value === "string" ? value : { light: value[0], dark: value[1] },
          ]);
          setTheme(exec, {
            preset: template.preset ?? "default",
            tokens: Object.fromEntries(tokens),
          });
        }
        return template.pages.map((page) => {
          const known = existing.get(page.path);
          const ids = known
            ? { pageId: known.id, rootNodeId: known.rootNodeId }
            : (exec.execute("page.create", { path: page.path, title: rename(page.title) })
                .result as {
                pageId: string;
                rootNodeId: string;
              });
          exec.execute("page.update", {
            id: ids.pageId,
            title: rename(page.title),
            meta: { description: rename(page.description) },
          });
          exec.execute("style.set", { sourceId: ids.rootNodeId, declarations: PAGE_STYLES });
          for (const section of page.sections)
            exec.execute("node.insert", {
              parentId: ids.rootNodeId,
              node: renamed(sectionNode(section, exec.getDoc(), site), rename),
            });
          return { path: page.path, ...ids };
        });
      });
      return JSON.stringify({ pages: made.value });
    },
  );

  tool(
    "replace_html",
    "Put an HTML fragment in the place of a node, in one step: the way to rewrite or redesign a section. The fragment follows the rules of insert_html. Returns the new ids. Prefer set_styles or update_node for a small change, which keep what people did by hand.",
    z.object({ id: NodeId, html: z.string().min(1).max(400_000) }),
    false,
    ({ id, html }) => {
      const doc = host.getDoc();
      const node = getRecord(doc.nodes, id);
      if (!node) throw new ToolError(`Node ${id} does not exist. Call get_page_outline.`);
      const { parentId } = node;
      if (parentId === null)
        throw new ToolError("This is the page itself. Replace the sections inside it one by one.");
      const imported = importHtml(html, doc);
      if (imported.roots.length === 0) throw new ToolError("The fragment holds nothing to insert.");
      const index = children(doc, parentId).findIndex((each) => each.id === id);
      const done = runAtomic(host, (exec) => {
        const made = insertImported(exec, imported, parentId, index);
        exec.execute("node.remove", { id });
        return made;
      });
      return [
        JSON.stringify({ rootIds: done.value.rootIds, classesCreated: done.value.classes }),
        fence(
          done.value.rootIds
            .map((root) => outline(host.getDoc(), root, { depth: 4, limit: 60 }).text)
            .join("\n"),
        ),
        ...[...imported.skipped, ...imported.stripped]
          .slice(0, 20)
          .map((report) => `left out: ${report.what}: ${report.reason}`),
      ].join("\n");
    },
  );

  return tools;
}

async function running<S extends z.ZodObject>(
  schema: S,
  raw: Record<string, unknown>,
  run: (input: z.output<S>) => ToolOutcome | Promise<ToolOutcome>,
): Promise<ToolOutcome> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    return {
      isError: true,
      text: [
        "[invalid_input] The input does not fit. Nothing was applied.",
        ...parsed.error.issues
          .slice(0, 12)
          .map((issue) => `  - ${issue.path.join(".") || "(input)"}: ${issue.message}`),
      ].join("\n"),
    };
  try {
    return await run(parsed.data);
  } catch (error) {
    return { text: formatError(error), isError: true };
  }
}

/**
 * The schema of a tool as every provider takes it. Definitions that refer to each other,
 * property-name patterns and the like are left out: some refuse them, and the input is checked
 * against the real schema before anything runs.
 */
export function jsonSchema(schema: z.ZodObject): Record<string, unknown> {
  const DROPPED = new Set(["$schema", "$defs", "propertyNames", "default"]);
  const plain = (value: unknown, named: boolean): unknown => {
    if (Array.isArray(value)) return value.map((each) => plain(each, false));
    if (typeof value !== "object" || value === null) return value;
    if (!named && "$ref" in value) return {};
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key, inner]) =>
            named ||
            !(DROPPED.has(key) || (key === "maximum" && inner === Number.MAX_SAFE_INTEGER)),
        )
        .map(([key, inner]) => [key, plain(inner, !named && key === "properties")]),
    );
  };
  const made = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  return { properties: {}, ...(plain(made, false) as object) };
}

/** What each mode may use. "ask" reads the site and changes nothing. */
export function assistantTools(given: AiHost, mode: "build" | "ask"): AiTool[] {
  const host = guardHost(given);
  const shared = [
    ...siteTools(host),
    ...codeTools(host),
    ...checkTools(host),
    ...languageTools(host),
    ...lookTools(host),
  ].map(
    ({ name, description, inputSchema, annotations, run }): AiTool => ({
      name,
      description,
      schema: jsonSchema(inputSchema),
      readOnly: annotations.readOnlyHint === true,
      run: (raw) =>
        running(inputSchema, raw, async (input) => {
          const { content, isError } = await run(input as Record<string, unknown>);
          const images = content.flatMap((part) =>
            part.type === "image" ? [{ mediaType: part.mimeType, data: part.data }] : [],
          );
          return {
            text: content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n"),
            isError: isError === true,
            ...(images.length > 0 ? { images } : {}),
          };
        }),
    }),
  );
  const all = [...shared, ...ownTools(host)];
  // Commands are of no use to somebody who may run none.
  return mode === "build"
    ? all
    : all.filter((tool) => tool.readOnly && tool.name !== "search_commands");
}

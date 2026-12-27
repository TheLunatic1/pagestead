import { type CallToolResult, McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import {
  children,
  classSource,
  classSources,
  collectionOf,
  componentRoot,
  type EntryQuery,
  entryPage,
  entryPath,
  entryProblems,
  instancesOf,
  isAncestor,
  queryEntries,
  subtree,
  tagSources,
} from "@pagestead/doc";
import {
  BASE_BREAKPOINT,
  type Component,
  type ComponentPropType,
  componentTag,
  type Document,
  type JsonValue,
  SITE_ID,
  type StyleSource,
} from "@pagestead/schema";
import { serializeSubtree } from "@pagestead/source";
import { z } from "zod";
import { CODE_INSTRUCTIONS, codeTools } from "./code-tools.ts";
import { formatError, type McpHost, runAtomic, ToolError } from "./host.ts";
import { breakpointOrder, mediaQuery } from "./html.ts";
import { countNodes, importHtml, insertImported } from "./import-html.ts";
import { outline, preview, requireNode, resolvePage } from "./outline.ts";
import { FENCE_INSTRUCTIONS, fence } from "./untrusted.ts";
import { checkTools, draftTools, languageTools, lookTools } from "./work-tools.ts";

export const INSTRUCTIONS = [
  "This server edits one website. Everything a person can do in the visual editor is a command, and these tools run those same commands; edits appear live in any open editor.",
  "",
  'Model: a site has pages; a page is a tree of nodes (elements, text, code components) under one body node; every node has an id. Styles are CSS declarations stored per node (its local style) or per class, per breakpoint, per state ("" or a pseudo suffix such as ":hover").',
  'Breakpoints are desktop-first: "base" applies everywhere, and the others are max-width overrides for narrower screens. Write the desktop design at base, then override only what changes.',
  "",
  "Recommended workflow:",
  "1. get_site_overview: site settings, pages, breakpoints, classes, tokens, code components.",
  "2. get_page_outline: the page as an indented list of node ids (use depth and rootId on big pages). get_node or get_page_html for detail.",
  "3. insert_html: write a section as an HTML fragment with a <style> block; it becomes native editable nodes, and a class shared by several elements becomes a site class.",
  "4. Refine with set_styles (nodes or classes), update_node (text, props, classes), duplicate_node, move_node, remove_nodes, create_class. Use apply_changes to run several commands as one all-or-nothing batch.",
  "Components designed in the Studio: list_components shows them; create_component makes one from an HTML fragment (mark what each use may change with data-prop, data-prop-<attribute> and data-slot); place_component puts an instance on a page with its own prop values. Editing a component's master (its nodes are ordinary nodes, see rootNodeId) changes every instance. The component.* and instance.* commands cover the rest (variants, detach, swap).",
  'Content: a collection (posts, people, projects) has fields, and its entries hold the values. get_site_overview lists collections; query_entries reads entries; collection.* and entry.* commands change them (run_command, or apply_changes for many at once). New entries are drafts: only status "published" ones are on the site. Rich text is Markdown.',
  'To show entries, insert_html a list: <div data-kind="collection-list" collection="posts" sort="-date" limit="3">ONE card</div>. The one design inside is drawn for every entry. In it, text {entry.title} and attributes data-bind-src="entry.cover", data-bind-alt="entry.cover_alt", data-bind-href="entry.url" read the entry; data-bindings=\'{"cms:html":"entry.body"}\' shows rich text, {"cms:if":"entry.cover"} hides an element whose field is empty.',
  'A list on an entry\'s page can depend on that entry: a filter with "entry" in place of "value" reads the value there. data-props=\'{"where":[{"field":"author","op":"is","entry":"id"}]}\' lists what this author wrote; [{"field":"id","op":"is","entry":"tags"}] lists the tags of this post; the attribute `except` leaves the shown entry out. A reference is read one level deep: {entry.author.name}, entry.author.url.',
  "A page for each entry: page.create with a path like /blog/[slug], then page.setCollection; {entry.title} works in its title, description and content.",
  'A store sells the entries of one collection; a person opens it in the Studio (Content, Store), and looks after orders, stock, payment and the cart page there. An entry\'s number field `price` is what it costs, a longtext field `variants` its versions, a line each (Large | 25). Mark the text that shows a price with data-price. On a product\'s page, <form method="post" action="/_store/add"><input type="hidden" name="product"><label data-variants>Choose <select name="variant"><option>Large</option></select></label><button>Add to cart</button></form> adds it to the cart.',
  "search_commands lists every command with its input schema; run_command runs any of them.",
  "",
  "Tool errors start with a code in brackets, such as [invalid_input] or [forbidden], and say what to change. Node ids change when nodes are removed and re-inserted, so read the outline again rather than reusing ids from memory.",
  "",
  FENCE_INSTRUCTIONS,
].join("\n");

const MAX_TEXT = 4000;
const READ: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] });
const json = (value: unknown) => JSON.stringify(value);

const NodeId = z.string().min(1).describe("A node id, as shown by get_page_outline.");
/**
 * A class given by id or by name (".btn" or "btn"). An id wins when both would fit:
 * ids are what the tools report, names are what an agent wrote in its own HTML.
 */
function resolveClass(doc: Document, ref: string): string | undefined {
  if (classSource(doc, ref)) return ref;
  const name = ref.startsWith(".") ? ref.slice(1) : ref;
  // Classes only: the base style of <h1> is a source named "h1", and is not the class .h1.
  return classSources(doc)
    .filter((source) => source.name === name)
    .map((source) => source.id)
    .sort()[0];
}

/** Tag sources in a stable order: by tag, then id. */
function baseStyles(doc: Document): StyleSource[] {
  return tagSources(doc).sort((a, b) =>
    a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1,
  );
}

function requireClass(doc: Document, ref: string): string {
  const id = resolveClass(doc, ref);
  if (id === undefined)
    throw new ToolError(
      `No class has the id or name ${JSON.stringify(ref)}. get_site_overview lists the classes; create_class makes one. Nothing was applied.`,
    );
  return id;
}

const PageRef = z
  .string()
  .min(1)
  .optional()
  .describe('Page id or path such as "/about". Defaults to the home page, or the only page.');

/**
 * One tool of the server. The Engine's own assistant calls the same tools without MCP in
 * between, so they are plain values here and `createMcpServer` only registers them.
 */
export interface SiteTool {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodObject;
  annotations: ToolAnnotations;
  /** Run it with an input that `inputSchema` has parsed. A failure is a result, never thrown. */
  run(input: Record<string, unknown>): CallToolResult;
}

/** What the people of this site want every agent to know (`settings.brief`). */
export function siteBrief(doc: Document): string[] {
  const brief = doc.site[SITE_ID]?.settings.brief;
  if (typeof brief !== "string" || brief.trim() === "") return [];
  return [
    `The brief of this site, written by the people it belongs to. Follow it in everything you write and design:\n${brief.trim().slice(0, 8000)}`,
    "",
  ];
}

const LOOK_INSTRUCTIONS =
  "look_at_page shows you a page as visitors see it, at several widths, with what is measurably wrong. Look at every page you built or changed before you say it is done, and fix what it finds.";
const DRAFT_INSTRUCTIONS =
  "Drafts: create_draft makes a copy of the site to work in; give its id as `draft` to every tool. Prefer one for anything larger than a small fix, unless the person wants to watch it happen on the site. submit_draft asks a person to review it; only a person can put it on the site.";
const USE_A_DRAFT =
  "This connection may read the site but change only drafts of it. Call create_draft first and give its id as `draft` to every tool that changes something. When it is done, call submit_draft.";
const DraftRef = z
  .string()
  .min(1)
  .optional()
  .describe("Work in this draft (an id from create_draft) and not on the site itself.");

/** Build the MCP server for one caller on one site. The transport is attached by the caller. */
export function createMcpServer(host: McpHost): McpServer {
  const server = new McpServer(
    { name: "pagestead", version: "0.1.0" },
    {
      instructions: [
        ...(host.draftsOnly ? [USE_A_DRAFT, ""] : []),
        ...siteBrief(host.getDoc()),
        INSTRUCTIONS,
        ...(host.look ? ["", LOOK_INSTRUCTIONS] : []),
        ...(host.code ? ["", CODE_INSTRUCTIONS] : []),
        ...(host.drafts ? ["", DRAFT_INSTRUCTIONS] : []),
      ].join("\n"),
    },
  );
  const { drafts } = host;
  const work = (on: McpHost) => [
    ...siteTools(on),
    ...codeTools(on),
    ...checkTools(on),
    ...languageTools(on),
    ...lookTools(on),
  ];
  for (const { name, run, inputSchema, ...config } of work(host)) {
    if (!drafts) {
      server.registerTool(name, { ...config, inputSchema }, (input) => run(input));
      continue;
    }
    // The same tool on either: a draft is a site of its own, with the same tools.
    server.registerTool(
      name,
      { ...config, inputSchema: inputSchema.extend({ draft: DraftRef }) },
      async (given): Promise<CallToolResult> => {
        const { draft, ...input } = given as Record<string, unknown>;
        if (typeof draft !== "string") {
          const done = await run(input);
          const [said] = done.content;
          const refused = said?.type === "text" && said.text.includes("[forbidden]");
          // The usual words for a refusal say to give up; here there is a way.
          return host.draftsOnly && done.isError && refused
            ? { ...text(`[use_a_draft] ${USE_A_DRAFT} Nothing was applied.`), isError: true }
            : done;
        }
        let on: McpHost;
        try {
          on = await drafts.host(draft);
        } catch (error) {
          return { content: [{ type: "text", text: formatError(error) }], isError: true };
        }
        const tool = work(on).find((each) => each.name === name);
        if (tool) return tool.run(input);
        throw new Error(`a draft has no tool ${name}`);
      },
    );
  }
  for (const { name, run, ...config } of draftTools(host))
    server.registerTool(name, config, (input) => run(input as Record<string, unknown>));
  return server;
}

/** The tools that read and edit one site as one caller. */
export function siteTools(host: McpHost): SiteTool[] {
  const tools: SiteTool[] = [];
  const { registry } = host;

  /** Hints for a tool that changes the document through the named commands. */
  const writes = (commands: readonly string[], idempotent: boolean): ToolAnnotations => ({
    readOnlyHint: false,
    destructiveHint: commands.some((name) => registry.get(name)?.destructive ?? true),
    idempotentHint: idempotent,
    openWorldHint: false,
  });
  const anyCommand = registry.list().map((def) => def.name);

  function tool<S extends z.ZodObject>(
    name: string,
    config: { title: string; description: string; inputSchema: S; annotations: ToolAnnotations },
    run: (input: z.output<S>) => string,
  ): void {
    // The schema's exact type is erased here; `run` keeps it, which is what callers see.
    tools.push({
      name,
      ...config,
      run(input) {
        // A bad call must come back as a tool error the agent can read, never as a crash.
        try {
          return text(run(input as z.output<S>));
        } catch (error) {
          return { content: [{ type: "text", text: formatError(error) }], isError: true };
        }
      },
    });
  }

  tool(
    "get_site_overview",
    {
      title: "Site overview",
      description:
        "Start here. Returns the site record (name, settings, whether it has custom CSS), every page (id, path, title, root node id, node count), the breakpoints, the classes, the base element styles (which bare tags the site styles; get_base_styles shows them), the design tokens, the collections (fields, entry counts, the page made for their entries) and the code components (tag, file, props), in a compact list. Read-only.",
      inputSchema: z.object({
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .default(100)
          .describe(
            "Most pages, classes, base styles, tokens, collections and components to list (each).",
          ),
      }),
      annotations: READ,
    },
    ({ limit }) => {
      const doc = host.getDoc();
      const counts = new Map<string, number>();
      for (const node of Object.values(doc.nodes))
        counts.set(node.pageId, (counts.get(node.pageId) ?? 0) + 1);
      const declCounts = new Map<string, number>();
      for (const decl of Object.values(doc.styles))
        if (doc.styleSources[decl.sourceId])
          declCounts.set(decl.sourceId, (declCounts.get(decl.sourceId) ?? 0) + 1);

      const notes: string[] = [];
      const section = <T>(title: string, all: T[], line: (item: T) => string): string[] => {
        if (all.length > limit)
          notes.push(
            `${title}: showing ${limit} of ${all.length}; call get_site_overview with a larger limit for the rest.`,
          );
        return [
          `${title} (${all.length}):`,
          ...all.slice(0, limit).map((item) => `  ${line(item)}`),
        ];
      };

      const pages = Object.values(doc.pages).sort((a, b) => (a.path < b.path ? -1 : 1));
      const record = Object.hasOwn(doc.site, SITE_ID) ? doc.site[SITE_ID] : undefined;
      const settings = Object.entries(record?.settings ?? {});
      const css = (["classes", "tokens"] as const)
        .filter((part) => record?.customCss[part])
        .map((part) => `${part} (${record?.customCss[part]?.length} chars)`);
      const components = host.components?.();
      const body = [
        `site: ${json(record?.name || host.site.name)}`,
        ...section("settings", settings, ([key, value]) => `${key} = ${preview(json(value), 120)}`),
        `custom CSS: ${css.length > 0 ? css.join(", ") : "none"}`,
        ...section(
          "pages",
          pages,
          (p) =>
            `${p.id}  ${p.path}  ${preview(p.title)}  root=${p.rootNodeId}  ${counts.get(p.id) ?? 0} nodes`,
        ),
        "breakpoints (desktop-first):",
        ...breakpointOrder(doc).map(
          (bp) => `  ${bp.id}  ${preview(bp.label)}  ${mediaQuery(bp) ?? "no media query"}`,
        ),
        ...section(
          "classes",
          classSources(doc),
          (c) => `${c.id}  .${c.name}  ${declCounts.get(c.id) ?? 0} declarations`,
        ),
        ...section(
          "base element styles",
          baseStyles(doc),
          (s) => `${s.id}  <${s.name}>  ${declCounts.get(s.id) ?? 0} declarations`,
        ),
        ...section(
          "tokens",
          Object.values(doc.tokens),
          (t) => `${t.id}  --${t.name}  ${t.kind}  ${preview(t.value)}`,
        ),
        ...section(
          "collections",
          Object.values(doc.collections).sort((a, b) => (a.id < b.id ? -1 : 1)),
          (c) => {
            const all = queryEntries(doc, c.id, { drafts: true });
            const drafts = all.filter((entry) => entry.status === "draft").length;
            const page = entryPage(doc, c.id);
            return [
              `${c.id}  ${preview(c.name)}`,
              `${all.length} entries${drafts > 0 ? ` (${drafts} drafts)` : ""}`,
              `page: ${page ? page.path : "none"}`,
              `fields: ${c.fields
                .map(
                  (f) =>
                    `${f.name}:${f.type}${f.required ? "!" : ""}${f.collection ? `(${f.collection})` : ""}`,
                )
                .join(", ")}`,
            ].join("  ");
          },
        ),
        ...(components
          ? section("code components", [...components], (c) => {
              const props = Object.entries(c.props ?? {}).map(([name, def]) => {
                const type = (def as { type?: unknown } | null)?.type;
                return typeof type === "string" ? `${name}:${type}` : name;
              });
              return [
                `<${c.tag}>  ${c.name}  ${c.file}`,
                `props: ${props.length > 0 ? props.join(", ") : "none"}`,
                ...(c.slot ? ["takes children"] : []),
                ...(c.error ? [`DOES NOT BUILD: ${preview(c.error.message, 160)}`] : []),
              ].join("  ");
            })
          : ["code components: not known to this connection"]),
      ];
      return [fence(body.join("\n")), ...notes.map((note) => `Truncated: ${note}`)].join("\n");
    },
  );

  tool(
    "query_entries",
    {
      title: "Query entries",
      description:
        "Read the entries of a collection: id, slug, status, address on the site and values, filtered and sorted the way a list on a page is. Drafts are included unless status says otherwise. Long values are cut unless `full` is set; ask for one entry with `slug` and `full` to read all of it. Read-only.",
      inputSchema: z.object({
        collection: z.string().min(1).describe("Collection id, from get_site_overview."),
        slug: z.string().optional().describe("Only the entry with this slug."),
        status: z.enum(["draft", "published"]).optional(),
        where: z
          .array(
            z.object({
              field: z.string().min(1),
              op: z.enum(["is", "not", "has", "gt", "lt", "set", "unset"]),
              value: z.union([z.string(), z.number(), z.boolean()]).optional(),
            }),
          )
          .max(20)
          .optional()
          .describe("Filters that must all hold."),
        sort: z.string().optional().describe('A field name, "-" in front for largest first.'),
        limit: z.number().int().min(1).max(200).default(20),
        offset: z.number().int().min(0).default(0),
        full: z.boolean().default(false).describe("Do not cut long values."),
      }),
      annotations: READ,
    },
    ({ collection: id, slug, status, where, sort, limit, offset, full }) => {
      const doc = host.getDoc();
      const collection = collectionOf(doc, id);
      if (!collection)
        throw new ToolError(
          `No collection has the id ${json(id)}. get_site_overview lists them; the command collection.create makes one.`,
        );
      const query: EntryQuery = { drafts: true };
      if (where) query.where = where;
      if (sort) query.sort = sort;
      const all = queryEntries(doc, collection.id, query).filter(
        (entry) =>
          (status === undefined || entry.status === status) &&
          (slug === undefined || entry.slug === slug),
      );
      const page = entryPage(doc, collection.id);
      const cut = (value: JsonValue) =>
        !full && typeof value === "string" && value.length > 300
          ? `${value.slice(0, 300)}… (${value.length} characters)`
          : value;
      const shown = all.slice(offset, offset + limit).map((entry) => {
        const problems = entryProblems(doc, entry);
        return {
          id: entry.id,
          slug: entry.slug,
          status: entry.status,
          ...(page ? { url: entryPath(page.path, entry.slug) } : {}),
          values: Object.fromEntries(
            Object.entries(entry.values).map(([name, value]) => [name, cut(value)]),
          ),
          ...(problems.length > 0 ? { problems } : {}),
        };
      });
      return [
        `${all.length} entries match; showing ${shown.length} from ${offset}.`,
        fence(JSON.stringify(shown, null, 1)),
      ].join("\n");
    },
  );

  tool(
    "get_base_styles",
    {
      title: "Base element styles",
      description:
        "The site's base element styles: the CSS every bare element of a tag gets (body, h1 to h6, p, a, button, ...), below any class or local style. For each styled tag: its style source id and its declarations grouped by breakpoint then state. They are not classes: an element has them because of its tag, they cannot be attached or detached. Pass `tag` for one element only. Change them with run_command and baseStyle.set / baseStyle.reset. Read-only.",
      inputSchema: z.object({
        tag: z.string().min(1).optional().describe('One tag, such as "h1". Omit for all of them.'),
      }),
      annotations: READ,
    },
    ({ tag }) => {
      const doc = host.getDoc();
      const wanted = tag?.toLowerCase();
      const view = baseStyles(doc)
        .filter((source) => wanted === undefined || source.name === wanted)
        .map((source) => {
          const styles: Record<string, Record<string, Record<string, string>>> = {};
          for (const decl of Object.values(doc.styles)) {
            if (decl.sourceId !== source.id) continue;
            const byState = styles[decl.breakpointId] ?? {};
            styles[decl.breakpointId] = byState;
            byState[decl.state] = { ...byState[decl.state], [decl.property]: decl.value };
          }
          return { tag: source.name, id: source.id, styles };
        });
      if (view.length === 0)
        return wanted === undefined
          ? "The site has no base element styles: every bare element looks as the browser draws it."
          : `<${wanted}> has no base style.`;
      return fence(JSON.stringify(view, null, 1));
    },
  );

  tool(
    "get_page_outline",
    {
      title: "Page outline",
      description:
        'The structure of a page as an indented outline, one node per line: `id tag.class#htmlId "text preview"`. An element holding only text shows that text on its own line. The cheapest way to find node ids. On large pages pass `depth` to see the top levels first, then `rootId` to open one branch. Read-only.',
      inputSchema: z.object({
        page: PageRef,
        rootId: NodeId.optional().describe("Outline only this node and what is inside it."),
        depth: z
          .number()
          .int()
          .min(0)
          .max(100)
          .default(12)
          .describe("How many levels below the root to show."),
        limit: z.number().int().min(1).max(2000).default(200).describe("Most lines to return."),
      }),
      annotations: READ,
    },
    ({ page, rootId, depth, limit }) => {
      const doc = host.getDoc();
      const root = rootId ? requireNode(doc, rootId) : undefined;
      const target = root ? doc.pages[root.pageId] : resolvePage(doc, page);
      const result = outline(doc, root?.id ?? target!.rootNodeId, { depth, limit });
      const lines = [
        `Outline of page ${target?.id} from node ${root?.id ?? target?.rootNodeId}: ${result.total} nodes.`,
        fence(result.text),
      ];
      if (result.truncated)
        lines.push(
          `Truncated at ${limit} lines (${result.shown} of ${result.total} nodes shown). Call get_page_outline with rootId set to a branch you need, or with a smaller depth, or a larger limit (max 2000).`,
        );
      return lines.join("\n");
    },
  );

  tool(
    "get_node",
    {
      title: "Node details",
      description:
        "Everything about one node: kind, tag, text, props (attributes), bindings, classes, its own styles grouped by breakpoint then state, its parent and position, child ids, and the path of ancestors from the page root. Use it before editing a node. Read-only.",
      inputSchema: z.object({ id: NodeId }),
      annotations: READ,
    },
    ({ id }) => {
      const doc = host.getDoc();
      const node = requireNode(doc, id);
      const styles: Record<string, Record<string, Record<string, string>>> = {};
      for (const decl of Object.values(doc.styles)) {
        if (decl.sourceId !== id) continue;
        const byState = styles[decl.breakpointId] ?? {};
        styles[decl.breakpointId] = byState;
        byState[decl.state] = { ...byState[decl.state], [decl.property]: decl.value };
      }
      const ancestors: { id: string; tag?: string }[] = [];
      for (let up = node.parentId; up !== null; up = doc.nodes[up]?.parentId ?? null)
        ancestors.unshift({ id: up, tag: doc.nodes[up]?.tag });
      const kids = children(doc, id);
      const notes: string[] = [];
      let content = node.text;
      if (content !== undefined && content.length > MAX_TEXT) {
        notes.push(
          `Truncated: text is ${content.length} characters; the first ${MAX_TEXT} are shown.`,
        );
        content = content.slice(0, MAX_TEXT);
      }
      if (kids.length > 200)
        notes.push(
          `Truncated: ${kids.length} children; the first 200 ids are shown. Call get_page_outline with rootId=${id} for all of them.`,
        );
      const view = {
        id: node.id,
        pageId: node.pageId,
        kind: node.kind,
        tag: node.tag,
        text: content,
        props: node.props,
        bindings: node.bindings,
        classes: node.classes.map((cls) => ({ id: cls, name: doc.styleSources[cls]?.name })),
        styles,
        parentId: node.parentId,
        index: node.parentId === null ? 0 : children(doc, node.parentId).indexOf(node),
        childIds: kids.slice(0, 200).map((kid) => kid.id),
        ancestors,
      };
      return [fence(JSON.stringify(view, null, 1)), ...notes].join("\n");
    },
  );

  tool(
    "get_page_html",
    {
      title: "Page as HTML and CSS",
      description:
        'A page, or the subtree under `rootId`, as readable HTML plus the CSS that styles it, written exactly as the site\'s own files write them. Every element carries data-n="<node id>". The CSS has the rules of the classes used (.name), then each node\'s local styles as [data-n="id"] rules, base first and then one @media block per breakpoint. Use it when you think best in markup; get_page_outline is cheaper for finding ids. Read-only.',
      inputSchema: z.object({
        page: PageRef,
        rootId: NodeId.optional().describe("Serialize only this node and what is inside it."),
        css: z.boolean().default(true).describe("Include the CSS."),
        limit: z
          .number()
          .int()
          .min(500)
          .max(200000)
          .default(24000)
          .describe("Most characters to return for the HTML and for the CSS (each)."),
      }),
      annotations: READ,
    },
    ({ page, rootId, css, limit }) => {
      const doc = host.getDoc();
      const start = rootId ? requireNode(doc, rootId).id : resolvePage(doc, page).rootNodeId;
      const notes: string[] = [];
      const clip = (label: string, full: string): string => {
        if (full.length <= limit) return full;
        notes.push(
          `Truncated: the ${label} is ${full.length} characters; the first ${limit} are shown. Call get_page_html with rootId for one branch (get_page_outline lists the ids), or a larger limit.`,
        );
        const cut = full.lastIndexOf("\n", limit);
        return full.slice(0, cut > 0 ? cut : limit);
      };
      const written = serializeSubtree(doc, start);
      const parts = ["HTML:", fence(clip("HTML", written.html))];
      if (css) parts.push("CSS:", fence(clip("CSS", written.css.trimEnd())));
      return [...parts, ...notes].join("\n");
    },
  );

  tool(
    "insert_html",
    {
      title: "Insert HTML",
      description: [
        "The fastest way to build: write a section as an HTML fragment and it becomes native, editable nodes under `parentId`.",
        "Style it with inline `style` attributes and/or a <style> block. Supported selectors: tag, .class, #id and their combinations, joined by descendant (space) or child (>) combinators, with an optional pseudo suffix such as :hover, :focus or ::before. `@media (max-width: N)` blocks are mapped onto the nearest site breakpoint (see get_site_overview); the design is desktop-first, so put desktop styles in plain rules.",
        "Classes are kept where they are worth keeping. A class that 2 or more inserted elements share and that has a rule of its own (`.btn { … }`, `.btn:hover { … }`) is created as a site class with those rules and attached to the elements, so one later edit of the class restyles them all. A class name the site already has is attached as that class (the site's rules for it are not changed; where your rule differs, the difference becomes a local style). Every other rule (and a class used on a single element) becomes local styles on each element it matches; a class with no rule and no site class of that name is reported under `skipped`. Tags starting with `c-` become code components.",
        "Scripts, event-handler attributes and javascript: URLs are removed. Whatever cannot be stored (keyframes, @font-face, sibling or attribute selectors, rules that match nothing inserted) is listed under `skipped` with the reason, so read the result.",
        "Returns the ids of the new top-level nodes, the classes created, and a short outline of what was created. All-or-nothing, and one undo step.",
      ].join(" "),
      inputSchema: z.object({
        parentId: NodeId.describe(
          "The node to insert into: a page's root node id (from get_site_overview) or any element.",
        ),
        html: z
          .string()
          .min(1)
          .max(400000)
          .describe("The HTML fragment, optionally with <style> blocks."),
        index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Position among the parent's children; omit to append at the end."),
      }),
      annotations: writes(["class.create", "node.insert", "style.set"], false),
    },
    ({ parentId, html, index }) => {
      const doc = host.getDoc();
      requireNode(doc, parentId);
      const imported = importHtml(html, doc);
      const report: string[] = [];
      const list = (title: string, items: string[]) => {
        if (items.length === 0) return;
        const unique = [...new Set(items)];
        report.push(`${title} (${unique.length}):`, ...unique.slice(0, 40).map((i) => `- ${i}`));
        if (unique.length > 40) report.push(`- and ${unique.length - 40} more`);
      };
      list(
        "skipped",
        imported.skipped.map((r) => `${r.what}: ${r.reason}`),
      );
      list(
        "stripped",
        imported.stripped.map((r) => `${r.what}: ${r.reason}`),
      );
      list("notes", imported.notes);
      if (imported.roots.length === 0)
        throw new ToolError(
          ["The fragment contains nothing to insert. Nothing was applied.", ...report].join("\n"),
        );

      const done = runAtomic(host, (exec) => insertImported(exec, imported, parentId, index));
      const after = host.getDoc();
      const lines = [
        json({
          rootIds: done.value.rootIds,
          nodes: countNodes(imported.roots),
          classesCreated: done.value.classes,
          seq: done.seq,
        }),
        "outline:",
      ];
      let budget = 60;
      const outlines: string[] = [];
      for (const id of done.value.rootIds) {
        if (budget <= 0) break;
        const part = outline(after, id, { depth: 4, limit: budget });
        outlines.push(part.text);
        budget -= part.text.split("\n").length;
        if (part.truncated) budget = 0;
      }
      lines.push(fence(outlines.join("\n")));
      if (budget <= 0)
        lines.push("Outline truncated; call get_page_outline with rootId for the full structure.");
      return [...lines, ...report].join("\n");
    },
  );

  tool(
    "apply_changes",
    {
      title: "Apply a batch of commands",
      description: [
        "Run several commands in order as one all-or-nothing batch and one undo step: if any step fails nothing is applied and the failing step is named.",
        "Each step is {command, input}; search_commands lists the commands and their input schemas.",
        'A later step can use a value from an earlier step\'s result: anywhere inside `input`, write the object {"$ref": "steps[N].result.path"} (N counts from 0) and it is replaced by that value, for example {"parentId": {"$ref": "steps[0].result.id"}} to insert into the node created by the first step, or {"$ref": "steps[0].result.rootNodeId"} after page.create.',
        "Returns each step's result.",
      ].join(" "),
      inputSchema: z.object({
        steps: z
          .array(
            z.object({
              command: z.string().min(1).describe('Command name, such as "node.insert".'),
              input: z
                .record(z.string(), z.unknown())
                .default({})
                .describe("The command's input; may contain $ref objects."),
            }),
          )
          .min(1)
          .max(200),
      }),
      annotations: writes(anyCommand, false),
    },
    ({ steps }) => {
      let done: ReturnType<McpHost["executeBatch"]>;
      try {
        done = host.executeBatch(steps.map((step) => ({ name: step.command, input: step.input })));
      } catch (error) {
        throw new ToolError(`${formatError(error)}\nNothing was applied.`);
      }
      return json({
        applied: steps.length,
        seq: done.seq,
        steps: steps.map((step, i) => ({ command: step.command, result: done.results[i] ?? null })),
      });
    },
  );

  tool(
    "create_page",
    {
      title: "Create a page",
      description:
        "Create a page at a path with an empty body. Returns {pageId, rootNodeId}; pass rootNodeId as the parentId of insert_html to fill the page.",
      inputSchema: z.object({
        path: z.string().startsWith("/").describe('Route, such as "/" or "/pricing".'),
        title: z.string().optional().describe("Page title."),
      }),
      annotations: writes(["page.create"], false),
    },
    (input) => {
      const done = host.execute("page.create", input);
      return json({ ...(done.result as Record<string, JsonValue>), seq: done.seq });
    },
  );

  tool(
    "set_styles",
    {
      title: "Set styles",
      description:
        'Set and/or remove CSS declarations on one or many nodes or classes at one breakpoint and state, in one call. The most common edit, and how a class is restyled: a target is a node id (its own style), a class id, or a class name written with a dot (".btn"). `set` maps CSS properties to values, for example {"padding": "24px", "color": "var(--brand)"}; `unset` lists properties to remove. Breakpoints are desktop-first: "base" applies everywhere, the others override it on narrower screens. All-or-nothing.',
      inputSchema: z.object({
        targets: z
          .array(z.string().min(1))
          .min(1)
          .max(200)
          .describe('Node ids (their own style), class ids, and/or class names such as ".btn".'),
        breakpoint: z
          .string()
          .default(BASE_BREAKPOINT)
          .describe('Breakpoint id from get_site_overview. Defaults to "base".'),
        state: z
          .string()
          .default("")
          .describe('"" for the normal state, or a pseudo suffix such as ":hover" or "::before".'),
        set: z.record(z.string().min(1), z.string().min(1)).default({}),
        unset: z.array(z.string().min(1)).default([]),
      }),
      annotations: writes(["style.set", "style.unset"], true),
    },
    ({ targets, breakpoint, state, set, unset }) => {
      const hasSet = Object.keys(set).length > 0;
      if (!hasSet && unset.length === 0)
        throw new ToolError("[invalid_input] Give `set`, `unset`, or both. Nothing was applied.");
      if (state !== "" && !state.startsWith(":"))
        throw new ToolError(
          `[invalid_input] state must be "" or start with ":" (for example ":hover"), got ${json(state)}. Nothing was applied.`,
        );
      const doc = host.getDoc();
      // A dot can only start a class name: ids never hold one at the front.
      const sources = new Set(
        targets.map((target) => (target.startsWith(".") ? requireClass(doc, target) : target)),
      );
      const done = runAtomic(host, (exec) => {
        for (const sourceId of sources) {
          const target = { sourceId, breakpointId: breakpoint, state };
          if (hasSet) exec.execute("style.set", { ...target, declarations: set });
          if (unset.length > 0) exec.execute("style.unset", { ...target, properties: unset });
        }
      });
      return json({ updated: sources.size, breakpoint, state, seq: done.seq });
    },
  );

  tool(
    "update_node",
    {
      title: "Update a node",
      description:
        "Change a node's text, its props (HTML attributes, or component props) and/or its classes. `text` works on a text node or on an element whose only content is text. `props` sets attributes; `removeProps` deletes them. `addClasses` and `removeClasses` take class ids or names; added classes go last, where they win over the node's earlier classes. All-or-nothing.",
      inputSchema: z.object({
        id: NodeId,
        text: z.string().optional().describe("New text content."),
        props: z
          .record(z.string(), z.json())
          .default({})
          .describe('Attributes to set, for example {"href": "/pricing"}.'),
        removeProps: z.array(z.string()).default([]).describe("Attribute names to remove."),
        addClasses: z
          .array(z.string().min(1))
          .max(50)
          .default([])
          .describe('Classes to attach, by id or name, for example ["btn"].'),
        removeClasses: z
          .array(z.string().min(1))
          .max(50)
          .default([])
          .describe("Classes to detach, by id or name."),
      }),
      annotations: writes(["node.setText", "node.setProps", "node.setClasses"], true),
    },
    ({ id, text: content, props, removeProps, addClasses, removeClasses }) => {
      const changesProps = Object.keys(props).length > 0 || removeProps.length > 0;
      const changesClasses = addClasses.length > 0 || removeClasses.length > 0;
      if (content === undefined && !changesProps && !changesClasses)
        throw new ToolError(
          "[invalid_input] Give `text`, `props`, `removeProps`, `addClasses`, `removeClasses`, or a mix. Nothing was applied.",
        );
      const doc = host.getDoc();
      let classes: string[] | undefined;
      if (changesClasses) {
        const gone = new Set(removeClasses.map((ref) => requireClass(doc, ref)));
        classes = requireNode(doc, id).classes.filter((cls) => !gone.has(cls));
        for (const ref of addClasses) {
          const cls = requireClass(doc, ref);
          if (!classes.includes(cls)) classes.push(cls);
        }
      }
      const done = runAtomic(host, (exec) => {
        if (content !== undefined) exec.execute("node.setText", { id, text: content });
        if (changesProps) exec.execute("node.setProps", { id, set: props, unset: removeProps });
        if (classes) exec.execute("node.setClasses", { id, classes });
      });
      return json({ id, seq: done.seq });
    },
  );

  // Classes get one tool of their own, not two. Restyling a class is what set_styles
  // already does for any style source, so an update_class tool would be a second way to
  // do the same thing; attaching and detaching belong to the node (update_node). What no
  // other tool could do is bring a class into being, so that is the whole of this one,
  // with the two things that almost always follow it (first styles, first users) folded
  // in to save the round trips. Renaming and deleting are rare: run_command covers them.
  tool(
    "create_class",
    {
      title: "Create a class",
      description:
        'Create a reusable class, optionally with its base styles and attached to nodes, in one step. Returns {id, name}. Afterwards: restyle it with set_styles (target the id or ".name", any breakpoint or state), attach or detach it with update_node (addClasses / removeClasses). To rename or delete a class use run_command with class.rename or class.remove. All-or-nothing.',
      inputSchema: z.object({
        name: z.string().min(1).describe('The class name without a dot, for example "btn".'),
        styles: z
          .record(z.string().min(1), z.string().min(1))
          .default({})
          .describe('Base-breakpoint declarations, for example {"padding": "12px 24px"}.'),
        nodes: z.array(NodeId).max(200).default([]).describe("Nodes to attach the class to."),
      }),
      annotations: writes(["class.create", "node.setClasses"], false),
    },
    ({ name, styles, nodes }) => {
      const done = runAtomic(host, (exec) => {
        const { result } = exec.execute("class.create", { name, declarations: styles });
        const classId = (result as { id: string }).id;
        for (const nodeId of new Set(nodes)) {
          const node = requireNode(exec.getDoc(), nodeId);
          exec.execute("node.setClasses", { id: nodeId, classes: [...node.classes, classId] });
        }
        return classId;
      });
      return json({ id: done.value, name, attachedTo: new Set(nodes).size, seq: done.seq });
    },
  );

  tool(
    "duplicate_node",
    {
      title: "Duplicate a node",
      description:
        "Copy a node with everything inside it, their local styles and their classes. The copy goes right after the original, or under `parentId` at `index` when given (same page). The quickest way to repeat a card, a list item or a section before changing its text. Returns the id of the copy and a short outline of it.",
      inputSchema: z.object({
        id: NodeId,
        parentId: NodeId.optional().describe("Put the copy under this node instead."),
        index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Position among the children of `parentId`, from 0; omit for the end."),
        deep: z.boolean().default(true).describe("false copies the node without its content."),
      }),
      annotations: writes(["node.duplicate"], false),
    },
    ({ id, parentId, index, deep }) => {
      if (index !== undefined && parentId === undefined)
        throw new ToolError(
          "[invalid_input] `index` needs `parentId`; without both the copy goes right after the original. Nothing was applied.",
        );
      const done = host.execute("node.duplicate", {
        id,
        deep,
        ...(parentId === undefined ? {} : { parentId }),
        ...(index === undefined ? {} : { index }),
      });
      const copy = (done.result as { id: string }).id;
      const part = outline(host.getDoc(), copy, { depth: 3, limit: 30 });
      return [
        json({ id: copy, nodes: part.total, seq: done.seq }),
        "outline:",
        fence(part.text),
        ...(part.truncated
          ? ["Outline truncated; call get_page_outline with rootId for the full structure."]
          : []),
      ].join("\n");
    },
  );

  tool(
    "move_node",
    {
      title: "Move a node",
      description:
        "Move a node, with everything inside it, to a position under a parent on the same page. Use it to reorder siblings (same parent, new index) or to reparent.",
      inputSchema: z.object({
        id: NodeId,
        parentId: NodeId.describe("The new parent (or the current one, to reorder)."),
        index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Position among the parent's children, from 0; omit to move to the end."),
      }),
      annotations: writes(["node.move"], true),
    },
    ({ id, parentId, index }) => {
      const done = host.execute("node.move", {
        id,
        parentId,
        index: index ?? Number.MAX_SAFE_INTEGER,
      });
      return json({ id, parentId, seq: done.seq });
    },
  );

  tool(
    "remove_nodes",
    {
      title: "Remove nodes",
      description:
        "Delete nodes, everything inside them, and their local styles. Destructive: confirm with the user unless they asked for the removal. All-or-nothing; a person can still undo it in the editor.",
      inputSchema: z.object({ ids: z.array(NodeId).min(1).max(200) }),
      annotations: writes(["node.remove"], false),
    },
    ({ ids }) => {
      const doc = host.getDoc();
      const unique = [...new Set(ids)];
      for (const id of unique) requireNode(doc, id);
      // A node inside another listed node goes with it; removing it again would fail.
      const tops = unique.filter((id) => !unique.some((other) => isAncestor(doc, other, id)));
      const removed = tops.reduce((sum, id) => sum + subtree(doc, id).length, 0);
      const done = runAtomic(host, (exec) => {
        for (const id of tops) exec.execute("node.remove", { id });
      });
      return json({ removed: tops, nodesDeleted: removed, seq: done.seq });
    },
  );

  /** A component given by id, tag (`x-card`) or name. */
  function requireComponent(doc: Document, ref: string): Component {
    const all = Object.values(doc.components ?? {});
    const found =
      all.find((c) => c.id === ref || componentTag(c.id) === ref) ??
      all.find((c) => c.name.toLowerCase() === ref.toLowerCase());
    if (!found)
      throw new ToolError(
        `[not_found] no component "${ref}". Components: ${all.map((c) => c.id).join(", ") || "none yet (create_component makes one)"}.`,
      );
    return found;
  }

  function describeComponent(doc: Document, component: Component) {
    return {
      id: component.id,
      name: component.name,
      tag: componentTag(component.id),
      rootNodeId: componentRoot(doc, component)?.id,
      props: component.props,
      variants: component.variants.map(({ id, name, group }) => ({ id, name, group })),
      slots: component.slots.map((slot) => slot.name),
      instances: instancesOf(doc, component.id).length,
    };
  }

  tool(
    "list_components",
    {
      title: "List components",
      description:
        "The components designed for this site: id, name, tag, the root node of the master (edit it and every instance changes; get_page_outline with rootId shows it), props (name and type), variants (id, name, group), slot names, and how many instances there are. Read-only.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    () => {
      const doc = host.getDoc();
      const all = Object.values(doc.components ?? {}).sort((a, b) => (a.id < b.id ? -1 : 1));
      return fence(json(all.map((component) => describeComponent(doc, component))));
    },
  );

  tool(
    "create_component",
    {
      title: "Create a component from HTML",
      description: [
        "Make a reusable component from an HTML fragment with exactly one top-level element (styles as in insert_html).",
        'Mark what each instance may set, on elements of the fragment: `data-prop="name"` makes the element\'s text a text prop; `data-prop-href="name"`, `data-prop-src="name"`, `data-prop-alt="name"` (any attribute) make that attribute a prop (href is a link, src an image, the rest text); `data-slot="name"` makes the element a slot whose content each instance supplies. What the fragment holds there is the default. Names are lowercase letters, digits and hyphens.',
        "With `parentId` the fragment's place is taken by the first instance there; without it only the component is created. Returns the component (id, tag, props, slots) and the instance id if one was placed. All-or-nothing, one undo step.",
      ].join(" "),
      inputSchema: z.object({
        name: z.string().min(1).max(80).describe('The name people see, such as "Card".'),
        html: z.string().min(1).max(400000).describe("The HTML fragment: one top-level element."),
        parentId: NodeId.optional().describe("Where to place a first instance; omit for none."),
        index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Position in the parent; omit to append."),
      }),
      annotations: writes(
        [
          "class.create",
          "node.insert",
          "style.set",
          "component.create",
          "component.bindProp",
          "component.addSlot",
          "node.setProps",
        ],
        false,
      ),
    },
    ({ name, html, parentId, index }) => {
      const doc = host.getDoc();
      if (parentId !== undefined) requireNode(doc, parentId);
      const imported = importHtml(html, doc);
      if (imported.roots.length !== 1)
        throw new ToolError(
          `[invalid_input] a component has exactly one top-level element; the fragment has ${imported.roots.length}. Wrap it in one element. Nothing was applied.`,
        );
      // The fragment is built on a page first: a master is never anything but one element.
      const home = parentId ?? Object.values(doc.pages)[0]?.rootNodeId;
      if (home === undefined) throw new ToolError("[rejected] the site has no page to build on");
      const done = runAtomic(host, (exec) => {
        const { rootIds } = insertImported(exec, imported, home, index);
        const made = exec.execute("component.create", { name, nodeId: rootIds[0]! }).result as {
          id: string;
          instanceId: string;
        };
        for (const node of subtree(exec.getDoc(), rootIds[0]!)) {
          const unset: string[] = [];
          for (const [key, value] of Object.entries(node.props)) {
            const attribute =
              key === "data-prop"
                ? "text"
                : key.startsWith("data-prop-")
                  ? key.slice(10)
                  : undefined;
            if (key !== "data-slot" && attribute === undefined) continue;
            unset.push(key);
            if (typeof value !== "string" || value === "") continue;
            if (key === "data-slot")
              exec.execute("component.addSlot", { id: made.id, nodeId: node.id, name: value });
            else {
              const type: ComponentPropType =
                attribute === "href" ? "link" : attribute === "src" ? "image" : "text";
              exec.execute("component.bindProp", {
                id: made.id,
                nodeId: node.id,
                target: attribute,
                prop: { name: value, type },
              });
            }
          }
          if (unset.length > 0) exec.execute("node.setProps", { id: node.id, unset });
        }
        if (parentId === undefined) exec.execute("node.remove", { id: made.instanceId });
        return { ...made, placed: parentId !== undefined };
      });
      const after = host.getDoc();
      return [
        json({
          component: describeComponent(after, after.components[done.value.id]!),
          instanceId: done.value.placed ? done.value.instanceId : undefined,
          seq: done.seq,
        }),
        ...imported.skipped.slice(0, 20).map((r) => `skipped ${r.what}: ${r.reason}`),
      ].join("\n");
    },
  );

  tool(
    "place_component",
    {
      title: "Place an instance of a component",
      description:
        "Put an instance of a component under `parentId`, with its own prop values and variants (see list_components for both). Slots start with the component's default content as ordinary nodes under the instance's slot nodes, which you can then edit or replace (get_page_outline shows them). Change it later with run_command instance.setProp / instance.setVariant. Returns the instance id and its outline.",
      inputSchema: z.object({
        component: z.string().min(1).describe("Component id, tag (x-card) or name."),
        parentId: NodeId,
        index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Position in the parent; omit to append."),
        props: z
          .record(z.string(), z.union([z.string(), z.boolean()]))
          .default({})
          .describe("Prop values by name."),
        variants: z.array(z.string()).default([]).describe("Variant ids, one per group at most."),
      }),
      annotations: writes(["instance.insert"], false),
    },
    ({ component, parentId, index, props, variants }) => {
      const doc = host.getDoc();
      requireNode(doc, parentId);
      const target = requireComponent(doc, component);
      const input: Record<string, unknown> = { componentId: target.id, parentId, props, variants };
      if (index !== undefined) input.index = index;
      const done = runAtomic(host, (exec) => exec.execute("instance.insert", input).result);
      const id = (done.value as { id: string }).id;
      return [
        json({ id, component: target.id, seq: done.seq }),
        "outline:",
        fence(outline(host.getDoc(), id, { depth: 4, limit: 40 }).text),
      ].join("\n");
    },
  );

  tool(
    "search_commands",
    {
      title: "Search commands",
      description:
        "List the registered commands: name, description, required permission, whether it is destructive, and the JSON Schema of its input. Filter with `query` (words matched against names and descriptions). Use it to find what run_command and apply_changes accept. Read-only.",
      inputSchema: z.object({
        query: z.string().optional().describe('Words to look for, such as "style" or "page".'),
        limit: z.number().int().min(1).max(100).default(20),
        schemas: z.boolean().default(true).describe("Include each command's input JSON Schema."),
      }),
      annotations: READ,
    },
    ({ query, limit, schemas }) => {
      const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const found = registry.list().filter((def) => {
        const haystack = `${def.name} ${def.description}`.toLowerCase();
        return words.every((word) => haystack.includes(word));
      });
      const commands = found.slice(0, limit).map((def) => ({
        name: def.name,
        description: def.description,
        permission: def.permission,
        destructive: def.destructive,
        ...(schemas ? { inputSchema: z.toJSONSchema(def.input, { io: "input" }) } : {}),
      }));
      const out = [json({ total: found.length, commands })];
      if (found.length > limit)
        out.push(
          `Truncated: ${limit} of ${found.length} commands shown. Narrow the query, raise limit, or pass schemas=false for a short list.`,
        );
      return out.join("\n");
    },
  );

  tool(
    "run_command",
    {
      title: "Run a command",
      description:
        "Run any registered command by name: the escape hatch for edits the other tools do not cover. Call search_commands first for the name and input schema. Some commands delete data (marked destructive there). Returns the command's result.",
      inputSchema: z.object({
        command: z.string().min(1).describe('Command name, such as "node.setProps".'),
        input: z.record(z.string(), z.unknown()).default({}).describe("The command's input."),
      }),
      annotations: writes(anyCommand, false),
    },
    ({ command, input }) => {
      const done = host.execute(command, input);
      return json({ result: done.result ?? null, seq: done.seq });
    },
  );

  return tools;
}

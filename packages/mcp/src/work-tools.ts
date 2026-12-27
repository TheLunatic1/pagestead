import type { CallToolResult } from "@modelcontextprotocol/server";
import { siteLanguages, siteTexts, translationsOf } from "@pagestead/doc";
import { z } from "zod";
import { formatError, type McpHost, ToolError } from "./host.ts";
import { resolvePage } from "./outline.ts";
import type { SiteTool } from "./server.ts";
import { fence } from "./untrusted.ts";

/** Tools that have to wait for something outside the document: a browser, or Git. */
export interface WorkTool extends Omit<SiteTool, "run"> {
  run(input: Record<string, unknown>): Promise<CallToolResult>;
}

type Content = CallToolResult["content"];

export function workTool<S extends z.ZodObject>(
  name: string,
  config: Omit<WorkTool, "name" | "run" | "inputSchema"> & { inputSchema: S },
  run: (input: z.output<S>) => Promise<string | Content>,
): WorkTool {
  return {
    name,
    ...config,
    async run(input) {
      try {
        const done = await run(input as z.output<S>);
        return { content: typeof done === "string" ? [{ type: "text", text: done }] : done };
      } catch (error) {
        return { content: [{ type: "text", text: formatError(error) }], isError: true };
      }
    },
  };
}

export const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** What is wrong with the site as a whole. */
export function checkTools(host: McpHost): WorkTool[] {
  const { audit } = host;
  if (!audit) return [];
  return [
    workTool(
      "check_site",
      {
        title: "Check the site",
        description:
          "What search engines and visitors would stumble over on all published pages: broken links, missing or repeated titles and descriptions, headings out of order, pictures without alt text. Fast. Use it when a site or several pages are done, and fix what it finds. Read-only.",
        inputSchema: z.object({}),
        annotations: READ,
      },
      async () => {
        const lines = await audit();
        return lines.length === 0 ? "Nothing was found." : fence(lines.join("\n"));
      },
    ),
  ];
}

/** The texts of the site and what they are in its other languages. */
export function languageTools(host: McpHost): WorkTool[] {
  return [
    workTool(
      "list_texts",
      {
        title: "List texts to translate",
        description:
          "The texts of the site for one of its languages, as {text, translation?}: by default only those without a translation. Write translations with the command translation.set, in batches of up to 100, with `text` exactly as given here. languages.set adds a language. Read-only.",
        inputSchema: z.object({
          language: z.string().min(2).describe('The language, such as "fr".'),
          all: z.boolean().default(false).describe("Also those that are translated already."),
          limit: z.number().int().min(1).max(200).default(80),
        }),
        annotations: READ,
      },
      async ({ language, all, limit }) => {
        const doc = host.getDoc();
        const { main, others } = siteLanguages(doc);
        if (!others.some(({ code }) => code === language))
          throw new ToolError(
            `the site has no language "${language}". It is written in ${main.code}; others: ${others.map(({ code }) => code).join(", ") || "none"}`,
          );
        const known = translationsOf(doc, language);
        const texts = siteTexts(doc)
          .flatMap((group) => group.texts.map((text) => ({ text, translation: known.get(text) })))
          .filter(({ translation }) => all || translation === undefined);
        if (texts.length === 0) return "Every text is translated.";
        return `${texts.length} texts, written in ${main.name}${texts.length > limit ? `; the first ${limit}` : ""}:\n${fence(JSON.stringify(texts.slice(0, limit), null, 1))}`;
      },
    ),
  ];
}

/** Seeing the page as visitors do. None when the host cannot show it. */
export function lookTools(host: McpHost): WorkTool[] {
  const { look } = host;
  if (!look) return [];
  return [
    workTool(
      "look_at_page",
      {
        title: "Look at a page",
        description:
          "See a page as a visitor does: a picture at each width, and what is measurably wrong with it (things sticking out, text over text, too little contrast, small targets, missing alt texts, headings, title). Use it after building or changing a page and fix what it finds. It takes a few seconds. Read-only.",
        inputSchema: z.object({
          page: z
            .string()
            .min(1)
            .optional()
            .describe('Page id or an address such as "/about" or "/blog/first-post". Default: /'),
          widths: z
            .array(z.number().int().min(280).max(2560))
            .min(1)
            .max(3)
            .default([1280, 390])
            .describe("Widths of the window in px. The usual tablet is 820."),
        }),
        annotations: READ,
      },
      async ({ page = "/", widths }) => {
        // An address is taken as it is: a page for an entry has one no page record names.
        const path = page.startsWith("/") ? page : resolvePage(host.getDoc(), page).path;
        if (/[[\]]/.test(path))
          throw new ToolError(
            `${path} is a page for each entry. Give the address of one, such as ${path.replace(/\[[^\]]*\]/, "its-slug")}.`,
          );
        const looks = await look(path, widths);
        return looks.flatMap(
          ({ width, height, cut, issues, picture }): Content => [
            {
              type: "text",
              text: `${path} at ${width}px, ${height}px high${cut ? " (the picture shows the top)" : ""}. ${
                issues.length === 0
                  ? "Nothing wrong was measured."
                  : `Found:\n${fence(issues.map((issue) => `- ${issue}`).join("\n"))}`
              }`,
            },
            { type: "image", mimeType: picture.mediaType, data: picture.data },
          ],
        );
      },
    ),
  ];
}

/** Working in a copy of the site that a person looks at before it counts. */
export function draftTools(host: McpHost): WorkTool[] {
  const { drafts } = host;
  if (!drafts) return [];
  const DraftId = z.string().min(1).describe("A draft id from create_draft or list_drafts.");
  const WRITE = { ...READ, readOnlyHint: false, idempotentHint: false };
  return [
    workTool(
      "list_drafts",
      {
        title: "List drafts",
        description:
          "The drafts of this site: copies to work in that visitors do not see until a person puts them on the site. Read-only.",
        inputSchema: z.object({}),
        annotations: READ,
      },
      async () => {
        const list = await drafts.list();
        return list.length === 0
          ? "There are no drafts."
          : list
              .map(
                (draft) =>
                  `${draft.id} ${JSON.stringify(draft.name)} by ${draft.by}, ${draft.createdAt}${draft.ready ? ", ready for review" : ""}. Preview: ${draft.preview}`,
              )
              .join("\n");
      },
    ),
    ...(drafts.create
      ? [
          workTool(
            "create_draft",
            {
              title: "Create a draft",
              description:
                "Start a draft: a copy of the whole site to work in. Give its id as `draft` to every other tool, and they read and change the draft and not the site.",
              inputSchema: z.object({
                name: z
                  .string()
                  .trim()
                  .min(1)
                  .max(80)
                  .describe('What it is about, for the person who reviews it: "New pricing page".'),
              }),
              annotations: WRITE,
            },
            async ({ name }) => {
              const draft = await drafts.create!(name);
              return `Created the draft ${draft.id}. Give "draft": "${draft.id}" to every tool from now on. Preview: ${draft.preview}\nWhen it is done, check it with look_at_page and compare_draft, then call submit_draft.`;
            },
          ),
          workTool(
            "submit_draft",
            {
              title: "Submit a draft for review",
              description:
                "Say that a draft is ready. A person sees it beside the site as it is and puts it on the site, or does not. You cannot do that yourself.",
              inputSchema: z.object({
                draft: DraftId,
                note: z
                  .string()
                  .trim()
                  .min(1)
                  .max(2000)
                  .describe("For the reviewer, in plain words: what changed and what to look at."),
              }),
              annotations: { ...WRITE, idempotentHint: true },
            },
            async ({ draft, note }) => {
              const { preview } = await drafts.submit!(draft, note);
              return `Submitted. It waits for a person under "Drafts" in the Studio. Preview: ${preview}`;
            },
          ),
        ]
      : []),
    workTool(
      "compare_draft",
      {
        title: "Compare a draft with the site",
        description:
          "What a draft would change on the site: pages, shared styles and settings, files, and conflicts with what was done on the site since. Read-only.",
        inputSchema: z.object({ draft: DraftId }),
        annotations: READ,
      },
      async ({ draft }) => fence(JSON.stringify(await drafts.compare(draft), null, 1)),
    ),
  ];
}

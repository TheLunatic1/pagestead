import { collectionOf, queryEntries } from "@pagestead/doc";
import type { Document } from "@pagestead/schema";

/** What came out of a task: the document, and its pages as visitors get them. */
export interface Outcome {
  before: Document;
  doc: Document;
  /** Path -> HTML of every published page. */
  pages: Record<string, string>;
}

export interface Check {
  name: string;
  /** How much it counts, 1 when left out. */
  weight?: number;
  test(outcome: Outcome): boolean;
}

export interface Task {
  id: string;
  ask: string;
  /** Pages to open in a browser and measure on three screen sizes. */
  look: string[];
  checks: Check[];
}

export const text = (html = "") =>
  html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
const count = (html: string | undefined, pattern: RegExp) =>
  [...(html ?? "").matchAll(pattern)].length;
const has = (html: string | undefined, ...words: RegExp[]) =>
  words.every((word) => word.test(text(html)));

/** True of every page an agent leaves behind, whatever it was asked for. */
export const ALWAYS: Check[] = [
  {
    name: "every page has exactly one main heading",
    test: ({ pages }) => Object.values(pages).every((html) => count(html, /<h1\b/gi) === 1),
  },
  {
    name: "every image has an alt text",
    test: ({ pages }) =>
      Object.values(pages).every((html) => !/<img\b(?![^>]*\balt=)[^>]*>/i.test(html)),
  },
  {
    name: "links within the site lead somewhere",
    test: ({ pages }) =>
      Object.values(pages).every((html) =>
        [...html.matchAll(/<a\b[^>]*\bhref="(\/[^"#?]*)/gi)].every(
          ([, path = "/"]) =>
            /\.\w+$/.test(path) || Object.hasOwn(pages, path.replace(/(.)\/$/, "$1")),
        ),
      ),
  },
  {
    name: "no filler text",
    test: ({ pages }) =>
      Object.values(pages).every(
        (html) => !/lorem ipsum|your text here|placeholder text/i.test(text(html)),
      ),
  },
  {
    name: "colors come from the theme",
    test: ({ before, doc }) => {
      const colors = Object.values(doc.styles).filter(
        ({ id, property }) =>
          !Object.hasOwn(before.styles, id) && /(^|-)(color|background)$/.test(property),
      );
      const fixed = colors.filter(({ value }) => /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(value));
      return colors.length === 0 || fixed.length / colors.length <= 0.25;
    },
  },
];

export const TASKS: Task[] = [
  {
    id: "pricing",
    ask: "Add a pricing section to the home page with three plans: Solo for $9, Team for $29 and Studio for $79 a month. Each has a short list of what it includes and a button. Make Team stand out.",
    look: ["/"],
    checks: [
      {
        name: "all three plans with their prices",
        weight: 3,
        test: ({ pages }) =>
          has(pages["/"], /Solo/, /Team/, /Studio/, /\$\s?9\b/, /\$\s?29\b/, /\$\s?79\b/),
      },
      { name: "each plan lists something", test: ({ pages }) => count(pages["/"], /<li\b/gi) >= 6 },
      {
        name: "each plan has a button",
        test: ({ pages }) => count(pages["/"], /<(a|button)\b/gi) >= 3,
      },
      {
        name: "what was there is still there",
        weight: 2,
        test: ({ before, doc }) =>
          Object.keys(before.nodes).every((id) => Object.hasOwn(doc.nodes, id)),
      },
    ],
  },
  {
    id: "site",
    ask: "Build a complete website for Harbour & Rye, a small bakery in Bristol that bakes sourdough from four in the morning. Pages: home, menu, about and contact. Warm and calm. Write real text, link the pages with the same navigation everywhere, and put a contact form on the contact page.",
    look: ["/", "/menu", "/about", "/contact"],
    checks: [
      {
        name: "all four pages",
        weight: 3,
        test: ({ pages }) => ["/", "/menu", "/about", "/contact"].every((path) => pages[path]),
      },
      {
        name: "every page links to the others",
        weight: 2,
        test: ({ pages }) =>
          Object.values(pages).every((html) =>
            ["/menu", "/about", "/contact"].every((path) => html.includes(`href="${path}"`)),
          ),
      },
      {
        name: "a form with an e-mail field",
        test: ({ pages }) =>
          /<form\b/i.test(pages["/contact"] ?? "") && /type="email"/i.test(pages["/contact"] ?? ""),
      },
      {
        name: "real text on every page",
        weight: 2,
        test: ({ pages }) => Object.values(pages).every((html) => text(html).length > 350),
      },
      {
        name: "the name is on every page",
        test: ({ pages }) => Object.values(pages).every((html) => /Harbour/.test(html)),
      },
      {
        name: "the theme was made for it",
        test: ({ before, doc }) =>
          Object.values(doc.tokens).some(
            ({ id, kind, value }) => kind === "color" && before.tokens[id]?.value !== value,
          ),
      },
    ],
  },
  {
    id: "blog",
    ask: "Add a blog to this site: a collection of posts with a title, a date, a summary and the text, three example posts about bread, a page /blog that lists them with the newest first, and a page for each post.",
    look: ["/blog"],
    checks: [
      {
        name: "a collection with three published posts",
        weight: 3,
        test: ({ doc }) =>
          Object.keys(doc.collections).some((id) => queryEntries(doc, id).length >= 3),
      },
      {
        name: "the list is bound to the collection",
        weight: 2,
        test: ({ doc }) => Object.values(doc.nodes).some(({ kind }) => kind === "collection-list"),
      },
      {
        name: "a page for each post",
        weight: 2,
        test: ({ doc, pages }) => {
          const page = Object.values(doc.pages).find(({ collectionId }) =>
            collectionOf(doc, collectionId),
          );
          if (!page) return false;
          const start = page.path.slice(0, page.path.indexOf("["));
          return (
            Object.keys(pages).filter((path) => path.startsWith(start) && path !== start).length >=
            3
          );
        },
      },
      {
        name: "the list links to the posts",
        test: ({ pages }) => count(pages["/blog"], /href="\/[^"]+\/[^"]+"/gi) >= 3,
      },
    ],
  },
  {
    id: "words",
    ask: "Change the main heading of the home page to “Bread worth waking up for”. Change nothing else.",
    look: [],
    checks: [
      {
        name: "the heading says it",
        weight: 3,
        test: ({ pages }) => has(pages["/"], /Bread worth waking up for/),
      },
      {
        name: "nothing else changed",
        weight: 3,
        test: ({ before, doc }) => {
          const changed = Object.values(doc.nodes).filter(
            (node) => JSON.stringify(before.nodes[node.id]) !== JSON.stringify(node),
          );
          return (
            changed.length <= 1 &&
            Object.keys(before.nodes).length === Object.keys(doc.nodes).length &&
            JSON.stringify(before.styles) === JSON.stringify(doc.styles)
          );
        },
      },
    ],
  },
];

export interface Score {
  points: number;
  of: number;
  failed: string[];
}

/** `issues`: what the browser measured to be wrong, per page. Each clean page is worth two. */
export function score(task: Task, outcome: Outcome, issues: Record<string, string[]> = {}): Score {
  const result: Score = { points: 0, of: 0, failed: [] };
  const add = (name: string, weight: number, good: boolean) => {
    result.of += weight;
    if (good) result.points += weight;
    else result.failed.push(name);
  };
  for (const { name, weight = 1, test } of [...task.checks, ...ALWAYS])
    add(name, weight, test(outcome));
  for (const [path, found] of Object.entries(issues))
    add(`${path} looks right on every screen: ${found.join("; ")}`, 2, found.length === 0);
  return result;
}

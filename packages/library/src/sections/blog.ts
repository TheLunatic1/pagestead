import { el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import {
  arrowLink,
  band,
  box,
  C,
  card,
  col,
  F,
  FOCUS_RING,
  grid,
  heading,
  image,
  kicker,
  LEADING,
  lead,
  navLink,
  ONE_COLUMN,
  paragraph,
  person,
  R,
  row,
  SIZE,
  sectionIntro,
  sp,
  span,
  TWO_COLUMNS,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";

export interface Post {
  category: string;
  title: string;
  excerpt: string;
  author: string;
  date: string;
  /** The same date for machines: YYYY-MM-DD. */
  iso: string;
  minutes: number;
}

export const POSTS: Post[] = [
  {
    category: "Planning",
    title: "Why we stopped estimating in hours",
    excerpt:
      "Hours looked precise and were wrong every time. Here is what we count instead, and what changed.",
    author: "Maya Okafor",
    date: "12 March 2026",
    iso: "2026-03-12",
    minutes: 6,
  },
  {
    category: "Teamwork",
    title: "The weekly update nobody has to write",
    excerpt:
      "A good status report is mostly facts the tools already know. So we let the tools write it.",
    author: "Daniel Reyes",
    date: "27 February 2026",
    iso: "2026-02-27",
    minutes: 4,
  },
  {
    category: "Product",
    title: "Shared timelines are here",
    excerpt:
      "Show a client exactly where their project stands, without giving them the keys to everything.",
    author: "Priya Nair",
    date: "9 February 2026",
    iso: "2026-02-09",
    minutes: 3,
  },
];

export const postMeta = (post: Post): Spec =>
  box(row(2, { "flex-wrap": "wrap", "font-size": SIZE.sm, "line-height": "1.4", color: C.muted }), [
    el("time", { text: post.date, props: { datetime: post.iso } }),
    el("span", { text: "·", props: { "aria-hidden": "true" } }),
    el("span", { text: `${post.minutes} min read` }),
  ]);

export const postCard = (post: Post): Spec =>
  el("article", {
    styles: col(4),
    children: [
      image(`Illustration for “${post.title}”`, { "aspect-ratio": "16 / 10" }),
      box(col(3), [
        kicker(post.category),
        heading("h3", "h3", post.title),
        paragraph(post.excerpt, { "font-size": SIZE.base, "line-height": LEADING.normal }),
        postMeta(post),
        arrowLink("Read the post"),
      ]),
    ],
  });

const blogCards = band("section", [
  wrap([
    sectionIntro(
      "Blog",
      "Notes from the team",
      "How we plan, what we are building, and what we learned the hard way.",
    ),
    grid(3, POSTS.map(postCard), {
      styles: { gap: sp(8) },
      tablet: TWO_COLUMNS,
      mobile: ONE_COLUMN,
    }),
  ]),
]);

export const MORE_POSTS: Post[] = [
  {
    category: "Teamwork",
    title: "Four days a week, two years in",
    excerpt: "What we expected to lose, what we actually lost, and why nobody here would go back.",
    author: "Tomás Lindqvist",
    date: "22 January 2026",
    iso: "2026-01-22",
    minutes: 8,
  },
  {
    category: "Planning",
    title: "A roadmap is a guess with dates on it",
    excerpt: "How we show customers what is coming without promising what we cannot know yet.",
    author: "Maya Okafor",
    date: "8 January 2026",
    iso: "2026-01-08",
    minutes: 5,
  },
];

const ALL_POSTS = [...POSTS, ...MORE_POSTS];

/** A text link that names its post, for rows where several links read the same. */
const readLink = (post: Post, label = "Read"): Spec => ({
  ...arrowLink(label),
  props: { href: "#", "aria-label": `${label}: ${post.title}` },
});

const blogList = band("section", [
  wrap(
    [
      sectionIntro(
        "Journal",
        "Recent writing",
        "One post every other week, most of them short.",
        "left",
      ),
      el("div", {
        styles: { "border-top": `1px solid ${C.border}` },
        children: ALL_POSTS.map((post) =>
          el("article", {
            styles: {
              display: "grid",
              "grid-template-columns": "150px minmax(0, 1fr) auto",
              gap: sp(8),
              "align-items": "baseline",
              padding: sp(6, 0),
              "border-bottom": `1px solid ${C.border}`,
            },
            mobile: { ...ONE_COLUMN, gap: sp(2) },
            children: [
              el("time", {
                text: post.date,
                props: { datetime: post.iso },
                styles: { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted },
              }),
              box(col(2), [
                heading("h3", "h3", post.title),
                paragraph(post.excerpt, { "font-size": SIZE.base, "line-height": LEADING.normal }),
              ]),
              readLink(post),
            ],
          }),
        ),
      }),
    ],
    { styles: { "max-width": "880px" } },
  ),
]);

const PROSE: Styles = {
  margin: "0",
  "font-size": SIZE.lg,
  "line-height": LEADING.normal,
  color: C.text,
};

const blogArticle = band("section", [
  el("article", {
    styles: {
      ...col(6),
      "box-sizing": "border-box",
      width: "100%",
      "max-width": "68ch",
      margin: "0 auto",
      // The measure is set in characters of the body size, so the column fits the prose.
      "font-size": SIZE.lg,
    },
    children: [
      box(col(4, { "align-items": "flex-start" }), [
        kicker("Planning"),
        heading("h2", "h2", "Why we stopped estimating in hours"),
        person("Maya Okafor", "12 March 2026 · 6 min read"),
      ]),
      lead(
        "For three years we estimated every task in hours. The numbers looked precise, went into a spreadsheet, and were wrong almost every time.",
        { color: C.text },
      ),
      el("p", {
        text: "The trouble was never the arithmetic. An estimate in hours answers a question nobody is really asking. A customer does not want to know that a feature is fourteen hours of work; they want to know whether it will be there before their launch.",
        styles: PROSE,
      }),
      el("p", {
        text: "Hours also hide the waiting. A two-hour change can take nine days if it needs a review, a decision from someone on holiday, and a release that only goes out on Tuesdays. We were measuring the part of the work that mattered least.",
        styles: PROSE,
      }),
      el("p", {
        text: "So last spring we stopped. We deleted the column, braced for chaos, and watched what happened instead.",
        styles: PROSE,
      }),
      heading("h3", "h3", "What we count now", {
        "font-size": SIZE["2xl"],
        margin: `${sp(4)} 0 0`,
      }),
      el("p", {
        text: "Each piece of work gets one of three sizes: a day, a week, or too big. Anything too big is split until it is not. That is the whole system, and it takes about a minute per task.",
        styles: PROSE,
      }),
      el("blockquote", {
        text: "An estimate should take less time to make than it would cost to be wrong.",
        styles: {
          margin: sp(2, 0),
          padding: sp(1, 0, 1, 6),
          "border-left": `3px solid ${C.accent}`,
          "font-family": F.heading,
          "font-size": SIZE["2xl"],
          "font-weight": "600",
          "line-height": "1.4",
          "letter-spacing": "-0.01em",
        },
      }),
      el("p", { text: "Three things changed in the first quarter:", styles: PROSE }),
      el("ul", {
        styles: { ...col(2), ...PROSE, "padding-left": sp(6) },
        children: [
          "Planning meetings went from ninety minutes to under thirty.",
          "We finished what we had planned in nine weeks out of twelve, up from four.",
          "Nobody has asked for the hours column back.",
        ].map((text) => el("li", { text })),
      }),
    ],
  }),
]);

const DOC_GROUPS: [title: string, links: string[]][] = [
  ["Getting started", ["Introduction", "Install the command line", "Your first project"]],
  ["Reference", ["Projects", "Tasks", "Webhooks", "Errors and limits"]],
];

const CODE_LINES = [
  "acme login",
  'acme projects create "Spring launch" --team design',
  'acme tasks add "Write the brief" --due friday',
];

const docsLink = (label: string, current: boolean): Spec => ({
  ...navLink(label, current ? { color: C.text, "font-weight": "600" } : {}),
  ...(current ? { props: { href: "#", "aria-current": "page" } } : {}),
});

const pageLink = (direction: "Previous" | "Next", title: string): Spec =>
  el("a", {
    props: { href: "#" },
    styles: {
      ...col(1, { "align-items": direction === "Next" ? "flex-end" : "flex-start" }),
      "box-sizing": "border-box",
      flex: "1 1 200px",
      "min-width": "0",
      padding: sp(4, 5),
      border: `1px solid ${C.border}`,
      "border-radius": R.md,
      color: C.text,
      "text-decoration": "none",
      transition: "border-color 150ms ease",
    },
    hover: { "border-color": C.accent },
    states: { ":focus-visible": FOCUS_RING },
    children: [
      span(direction, { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted }),
      span(title, { "font-size": SIZE.base, "font-weight": "600", "line-height": "1.4" }),
    ],
  });

const blogDocs = band("section", [
  wrap([
    el("div", {
      styles: {
        display: "grid",
        "grid-template-columns": "220px minmax(0, 1fr)",
        gap: sp(16),
        "align-items": "start",
      },
      tablet: { ...ONE_COLUMN, gap: sp(8) },
      children: [
        el("nav", {
          props: { "aria-label": "Documentation" },
          styles: col(8),
          // Above the content the two groups sit side by side, to keep the article near the top.
          tablet: {
            "flex-direction": "row",
            "flex-wrap": "wrap",
            gap: sp(6, 12),
            "padding-bottom": sp(6),
            "border-bottom": `1px solid ${C.border}`,
          },
          children: DOC_GROUPS.map(([title, links]) =>
            box(col(3, { "min-width": "0" }), [
              kicker(title, { color: C.text }),
              el("ul", {
                styles: { ...col(2), margin: "0", padding: "0", "list-style": "none" },
                children: links.map((label) =>
                  el("li", { children: [docsLink(label, label === "Your first project")] }),
                ),
              }),
            ]),
          ),
        }),
        box(col(6, { "min-width": "0", "max-width": "720px" }), [
          box(col(3, { "align-items": "flex-start" }), [
            kicker("Getting started"),
            heading("h2", "h2", "Your first project"),
          ]),
          paragraph(
            "A project is a board, a timeline and a list of people. This page creates one from the command line and adds a task to it; the same three steps work in the app.",
            { "font-size": SIZE.lg, "line-height": LEADING.normal },
          ),
          heading("h3", "h3", "Create it from the terminal", { margin: `${sp(2)} 0 0` }),
          paragraph(
            "Sign in once, then create the project and its first task. Names with spaces go in quotes.",
            { "font-size": SIZE.lg, "line-height": LEADING.normal },
          ),
          el("pre", {
            // Long commands scroll inside the box instead of widening the page.
            props: { role: "region", "aria-label": "Terminal commands", tabindex: "0" },
            styles: {
              "box-sizing": "border-box",
              margin: "0",
              padding: sp(5, 6),
              "overflow-x": "auto",
              border: `1px solid ${C.border}`,
              "border-radius": R.md,
              "background-color": C.surface,
            },
            states: { ":focus-visible": FOCUS_RING },
            children: [
              el("code", {
                styles: {
                  display: "block",
                  "font-family": F.mono,
                  "font-size": SIZE.sm,
                  "line-height": LEADING.normal,
                  "white-space": "pre",
                },
                // One element per line, so the line breaks do not depend on how the page
                // file keeps white space.
                children: CODE_LINES.map((line) => span(line, { display: "block" })),
              }),
            ],
          }),
          paragraph(
            "The project appears in the app straight away. Everyone on the design team can see it; nobody else can until you invite them.",
            { "font-size": SIZE.lg, "line-height": LEADING.normal },
          ),
          box(
            {
              display: "flex",
              "flex-wrap": "wrap",
              gap: sp(4),
              "margin-top": sp(6),
              "padding-top": sp(8),
              "border-top": `1px solid ${C.border}`,
            },
            [pageLink("Previous", "Install the command line"), pageLink("Next", "Projects")],
          ),
        ]),
      ],
    }),
  ]),
]);

const smallPost = (post: Post): Spec =>
  el("article", {
    styles: col(3),
    children: [
      image(`Illustration for “${post.title}”`, { "aspect-ratio": "2 / 1" }),
      kicker(post.category),
      heading("h3", "h3", post.title),
      postMeta(post),
    ],
  });

const featuredPost = (post: Post): Spec =>
  el("article", {
    styles: col(5),
    children: [
      image(`Illustration for “${post.title}”`, { "aspect-ratio": "4 / 3", "border-radius": R.lg }),
      box(col(3, { "align-items": "flex-start" }), [
        kicker(post.category),
        heading("h3", "h3", post.title, {
          "font-size": `clamp(${SIZE["2xl"]}, 2.8vw, ${SIZE["3xl"]})`,
          "line-height": LEADING.tight,
          "letter-spacing": "-0.02em",
        }),
        paragraph(post.excerpt, { "font-size": SIZE.lg }),
        postMeta(post),
        readLink(post, "Read the post"),
      ]),
    ],
  });

const blogFeatured = band("section", [
  wrap([
    sectionIntro("Blog", "This month on the blog", "The long read, and two shorter ones.", "left"),
    el("div", {
      styles: {
        display: "grid",
        "grid-template-columns": "minmax(0, 3fr) minmax(0, 2fr)",
        gap: sp(12),
        "align-items": "start",
      },
      tablet: { ...ONE_COLUMN, gap: sp(10) },
      children: [
        ...POSTS.slice(0, 1).map(featuredPost),
        el("div", {
          styles: col(8),
          tablet: { display: "grid", ...TWO_COLUMNS, gap: sp(6) },
          mobile: ONE_COLUMN,
          children: POSTS.slice(1, 3).map(smallPost),
        }),
      ],
    }),
  ]),
]);

const blogAuthors = band(
  "section",
  [
    wrap([
      sectionIntro(
        "Blog",
        "Written by the people who build it",
        "No ghostwriters and no content calendar. When one of us learns something, they write it up.",
      ),
      grid(
        3,
        POSTS.map((post) => ({
          ...card(
            [
              box(col(3, { "align-items": "flex-start" }), [
                kicker(post.category),
                heading("h3", "h3", post.title),
                paragraph(post.excerpt, { "font-size": SIZE.base, "line-height": LEADING.normal }),
                readLink(post, "Read the post"),
              ]),
              box({ "padding-top": sp(5), "border-top": `1px solid ${C.border}` }, [
                person(post.author, `${post.date} · ${post.minutes} min read`, 40),
              ]),
            ],
            { "justify-content": "space-between", gap: sp(6) },
          ),
          tag: "article",
        })),
        { tablet: { ...ONE_COLUMN, "max-width": "640px", margin: "0 auto" } },
      ),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

const blogMinimal = band("section", [
  wrap([
    box(
      {
        ...row(6, { "justify-content": "space-between", "align-items": "baseline" }),
        "flex-wrap": "wrap",
        margin: `0 0 ${sp(8)}`,
      },
      [heading("h2", "h2", "Latest posts", { "font-size": SIZE["3xl"] }), arrowLink("All posts")],
    ),
    grid(
      3,
      POSTS.map((post) =>
        el("article", {
          styles: {
            ...col(3, { "align-items": "flex-start" }),
            "padding-top": sp(5),
            "border-top": `2px solid ${C.text}`,
          },
          children: [
            el("time", {
              text: post.date,
              props: { datetime: post.iso },
              styles: {
                "font-family": F.mono,
                "font-size": SIZE.xs,
                "line-height": "1.4",
                "letter-spacing": "0.08em",
                "text-transform": "uppercase",
                color: C.muted,
              },
            }),
            heading("h3", "h3", post.title),
            paragraph(post.excerpt, { "font-size": SIZE.base, "line-height": LEADING.normal }),
            readLink(post),
          ],
        }),
      ),
      { styles: { gap: sp(8) }, tablet: ONE_COLUMN },
    ),
  ]),
]);

export const BLOG: LibraryItem[] = [
  section(
    "blog-cards",
    "Blog — 3 cards",
    "Blog",
    ["posts", "articles", "news", "journal", "cards"],
    blogCards,
  ),
  section(
    "blog-list",
    "Blog — list of 5 posts",
    "Blog",
    ["posts", "articles", "list", "rows", "archive", "journal", "text only"],
    blogList,
  ),
  section(
    "blog-article",
    "Blog — article body",
    "Blog",
    ["article", "post", "long form", "prose", "body", "reading", "story"],
    blogArticle,
  ),
  section(
    "blog-docs",
    "Blog — documentation page",
    "Blog",
    ["docs", "documentation", "guide", "sidebar", "manual", "code", "help"],
    blogDocs,
  ),
  section(
    "blog-featured",
    "Blog — featured post and 2 more",
    "Blog",
    ["posts", "featured", "highlight", "news", "magazine"],
    blogFeatured,
  ),
  section(
    "blog-authors",
    "Blog — cards with authors",
    "Blog",
    ["posts", "articles", "authors", "avatars", "cards", "byline"],
    blogAuthors,
  ),
  section(
    "blog-minimal",
    "Blog — 3 text columns",
    "Blog",
    ["posts", "articles", "minimal", "text only", "columns", "simple"],
    blogMinimal,
  ),
];

import { el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import { slider } from "../interactive.ts";
import {
  arrowLink,
  band,
  box,
  button,
  C,
  col,
  F,
  grid,
  heading,
  image,
  kicker,
  LEADING,
  lead,
  ONE_COLUMN,
  type PlaceholderKind,
  paragraph,
  R,
  row,
  SIZE,
  sectionIntro,
  small,
  sp,
  span,
  TWO_COLUMNS,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";

export const SHOTS = [
  "Morning light in the studio",
  "Sketches pinned to a wall",
  "A desk with a laptop and notebooks",
  "The team around a whiteboard",
  "Close-up of a printed poster",
  "The workshop at the end of the day",
];

const galleryGrid = band("section", [
  wrap([
    sectionIntro("Gallery", "A look inside", "Moments from the studio, the workshop and the road."),
    grid(
      3,
      SHOTS.map((alt) => image(alt, { "aspect-ratio": "4 / 3" })),
      { styles: { gap: sp(4) }, mobile: TWO_COLUMNS },
    ),
  ]),
]);

/** A heading on the left and a link to the rest on the right, above a strip or a grid. */
export const titleRow = (title: string, link: string): Spec =>
  box(
    {
      ...row(6, { "justify-content": "space-between", "align-items": "flex-end" }),
      "flex-wrap": "wrap",
      margin: `0 0 ${sp(10)}`,
    },
    [heading("h2", "h2", title), arrowLink(link)],
  );

const PRODUCTS: [name: string, detail: string, price: string][] = [
  ["Stoneware mug", "Speckled glaze, 300 ml", "$24"],
  ["Linen apron", "Washed flax, one size", "$48"],
  ["Oak serving board", "Oiled by hand, 40 cm", "$56"],
  ["Beeswax candles", "Set of two, 9 hours each", "$18"],
];

const galleryProducts = band("section", [
  wrap([
    titleRow("New in the shop", "Shop everything"),
    grid(
      4,
      PRODUCTS.map(([name, detail, cost]) =>
        el("article", {
          styles: col(4, { "min-width": "0" }),
          children: [
            image(
              `${name} on a plain background`,
              { "aspect-ratio": "1 / 1", "border-radius": R.lg },
              {},
              "product",
            ),
            box(col(1), [
              box(row(3, { "justify-content": "space-between", "align-items": "baseline" }), [
                heading("h3", "h3", name, { "font-size": SIZE.base, "min-width": "0" }),
                span(cost, {
                  "font-size": SIZE.base,
                  "font-weight": "600",
                  "white-space": "nowrap",
                }),
              ]),
              small(detail),
            ]),
            button("secondary", "Add to basket", {
              size: "sm",
              // Pinned to the bottom so the buttons line up when one name wraps.
              styles: { "margin-top": "auto" },
              props: { "aria-label": `Add to basket: ${name}` },
            }),
          ],
        }),
      ),
      { tablet: TWO_COLUMNS, mobile: { ...TWO_COLUMNS, gap: sp(6, 4) } },
    ),
  ]),
]);

const PROJECTS: [name: string, client: string, year: string, line: string, alt: string][] = [
  [
    "A ferry timetable people can read",
    "Northsound Ferries",
    "2026",
    "Six routes and forty sailings a day, on one screen that works on a windy quay.",
    "Phone showing a ferry timetable",
  ],
  [
    "The museum without a queue",
    "Halden Museum",
    "2025",
    "Timed tickets and a floor guide that cut the Saturday wait from forty minutes to four.",
    "Visitors in a bright museum hall",
  ],
  [
    "A bakery that sells out on purpose",
    "Harbour Lane Bakery",
    "2025",
    "A pre-order shop that tells the bakers how much to make before the ovens are lit.",
    "Loaves cooling on a wooden rack",
  ],
  [
    "Annual report, minus the PDF",
    "Coastline Trust",
    "2024",
    "A year of conservation work told as a page that people finished reading.",
    "Open laptop showing charts and photographs",
  ],
];

const galleryProjects = band("section", [
  wrap([
    sectionIntro(
      "Selected work",
      "Projects we are proud of",
      "Four recent pieces of work, each with the problem we were given and what changed afterwards.",
      "left",
    ),
    grid(
      2,
      PROJECTS.map(([name, client, year, line, alt]) =>
        el("article", {
          styles: col(5),
          children: [
            image(alt, { "aspect-ratio": "4 / 3", "border-radius": R.lg }),
            box(col(2), [
              kicker(`${client} · ${year}`, { color: C.muted }),
              heading("h3", "h3", name, { "font-size": SIZE["2xl"], "line-height": LEADING.tight }),
              paragraph(line),
            ]),
            {
              ...arrowLink("View the case study"),
              props: { href: "#", "aria-label": `View the case study: ${name}` },
            },
          ],
        }),
      ),
      { styles: { gap: sp(12, 8) }, mobile: { ...ONE_COLUMN, gap: sp(10) } },
    ),
  ]),
]);

const FILL: Styles = { height: "100%", "aspect-ratio": "auto", "border-radius": R.lg };

const galleryBento = band("section", [
  wrap([
    sectionIntro(
      "Gallery",
      "A week in the workshop",
      "Nothing staged: this is what the benches looked like between Monday and Friday.",
    ),
    el("div", {
      styles: {
        display: "grid",
        "grid-template-columns": "repeat(4, minmax(0, 1fr))",
        "grid-auto-rows": "minmax(0, 1fr)",
        gap: sp(4),
        "aspect-ratio": "2 / 1",
      },
      // On a phone the rows take their height from the pictures instead of the box.
      mobile: { ...TWO_COLUMNS, "aspect-ratio": "auto", "grid-auto-rows": "auto" },
      children: SHOTS.slice(0, 5).map((alt, at) =>
        at === 0
          ? image(
              alt,
              { ...FILL, "grid-column": "span 2", "grid-row": "span 2" },
              { mobile: { "grid-row": "auto", height: "auto", "aspect-ratio": "3 / 2" } },
            )
          : image(alt, FILL, { mobile: { height: "auto", "aspect-ratio": "1 / 1" } }),
      ),
    }),
  ]),
]);

const STRIP: [alt: string, kind: PlaceholderKind][] = [
  ["Morning light across the long table", "photo"],
  ["A potter trimming the foot of a bowl", "portrait"],
  ["Glazed cups lined up to dry", "product"],
  ["Lunch laid out for the whole studio", "plate"],
  ["The kiln door, open and still warm", "photo"],
  ["Finished pieces wrapped for the post", "product"],
];

const gallerySlider = band(
  "section",
  [
    wrap([
      titleRow("From the studio", "See the full album"),
      slider(
        STRIP.map(([alt, kind]) =>
          image(alt, { "aspect-ratio": "4 / 5", "border-radius": R.lg }, {}, kind),
        ),
        "Studio photographs",
      ),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

const CAPTIONED: [alt: string, title: string, caption: string][] = [
  [
    "Sketches pinned to a wall",
    "Sketching",
    "Every project starts on paper, pinned up where the whole room can argue with it.",
  ],
  [
    "The team around a whiteboard",
    "Deciding",
    "One hour, one whiteboard, and nobody leaves until the plan fits on it.",
  ],
  [
    "Close-up of a printed poster",
    "Proofing",
    "We print everything once before it ships, because screens are kind to mistakes.",
  ],
];

const galleryCaptions = band("section", [
  wrap([
    sectionIntro("Process", "How the work gets made", "Three stages, in the order they happen."),
    grid(
      3,
      CAPTIONED.map(([alt, title, caption], at) =>
        el("figure", {
          styles: { ...col(4), margin: "0" },
          children: [
            image(alt, { "aspect-ratio": "4 / 5", "border-radius": R.lg }),
            el("figcaption", {
              styles: col(1),
              children: [
                box(row(3, { "align-items": "baseline" }), [
                  span(String(at + 1).padStart(2, "0"), {
                    "font-family": F.mono,
                    "font-size": SIZE.sm,
                    color: C.accentText,
                  }),
                  span(title, { "font-size": SIZE.lg, "font-weight": "600", "line-height": "1.4" }),
                ]),
                small(caption),
              ],
            }),
          ],
        }),
      ),
      { styles: { gap: sp(8) }, tablet: { gap: sp(4) }, mobile: { ...ONE_COLUMN, gap: sp(8) } },
    ),
  ]),
]);

const WIDE: Styles = { "aspect-ratio": "21 / 9", "border-radius": R.xl };

const galleryStacked = band("section", [
  wrap(
    [
      image("The studio seen from the street at dusk", WIDE, {
        mobile: { "aspect-ratio": "3 / 2" },
      }),
      grid(
        2,
        [
          box(col(4, { "align-items": "flex-start" }), [
            kicker("The studio"),
            heading("h2", "h2", "An old print works, with the presses still in it"),
          ]),
          box(col(4), [
            lead(
              "We moved in ten years ago and changed as little as we could. The skylights are original; so is the draught.",
            ),
            paragraph(
              "Clients are welcome any weekday. Come for a meeting, stay for lunch, and leave with ink on your sleeve.",
            ),
          ]),
        ],
        { styles: { gap: sp(12), "align-items": "start" }, tablet: { ...ONE_COLUMN, gap: sp(6) } },
      ),
      image("Two people setting type at a long bench", WIDE, {
        mobile: { "aspect-ratio": "3 / 2" },
      }),
    ],
    { styles: col(12), mobile: { gap: sp(8) } },
  ),
]);

export const GALLERY: LibraryItem[] = [
  section(
    "gallery-grid",
    "Gallery — 6 images",
    "Gallery",
    ["images", "photos", "portfolio", "grid", "pictures"],
    galleryGrid,
  ),
  section(
    "gallery-products",
    "Gallery — 4 products for a shop",
    "Gallery",
    ["shop", "store", "products", "ecommerce", "buy", "basket", "cart", "price"],
    galleryProducts,
  ),
  section(
    "gallery-projects",
    "Gallery — 4 case studies",
    "Gallery",
    ["portfolio", "projects", "work", "case studies", "agency", "clients"],
    galleryProjects,
  ),
  section(
    "gallery-bento",
    "Gallery — mosaic with one large image",
    "Gallery",
    ["bento", "mosaic", "photos", "featured", "collage"],
    galleryBento,
  ),
  section(
    "gallery-slider",
    "Gallery — sliding strip",
    "Gallery",
    ["slider", "carousel", "strip", "scroll", "swipe", "photos"],
    gallerySlider,
  ),
  section(
    "gallery-captions",
    "Gallery — 3 images with captions",
    "Gallery",
    ["captions", "figure", "photos", "process", "steps"],
    galleryCaptions,
  ),
  section(
    "gallery-stacked",
    "Gallery — two wide images with text between",
    "Gallery",
    ["wide", "panorama", "story", "about", "photos", "text"],
    galleryStacked,
  ),
];

import type { LibraryItem } from "../build.ts";
import { accordion } from "../interactive.ts";
import {
  arrowLink,
  band,
  box,
  button,
  C,
  card,
  col,
  eyebrow,
  grid,
  heading,
  INVERTED,
  iconTile,
  lead,
  ONE_COLUMN,
  paragraph,
  QUIET,
  sectionIntro,
  sp,
  wrap,
} from "../parts.ts";
import { onInverted } from "./footer.ts";
import { section } from "./shared.ts";

export const QUESTIONS: [question: string, answer: string][] = [
  [
    "Is there a free plan?",
    "Yes. The Starter plan is free for as long as you like and includes up to three projects. You can upgrade whenever you need more.",
  ],
  [
    "Can I change plans later?",
    "You can upgrade, downgrade or cancel at any time from your billing settings. Changes take effect at the start of the next billing period.",
  ],
  [
    "How long does it take to get started?",
    "Most teams are up and running in under an hour. Import from a spreadsheet or your current tool, invite your team, and you are ready.",
  ],
  [
    "Is my data secure?",
    "All data is encrypted in transit and at rest, backed up daily, and never shared with third parties. You can export or delete it whenever you choose.",
  ],
  [
    "Do you offer discounts?",
    "Non-profits, schools and early-stage startups get 50% off any paid plan. Get in touch and we will set it up for you.",
  ],
];

/** An even number of questions, for layouts that set them in two columns. */
export const QUESTIONS_EVEN: [question: string, answer: string][] = [
  ...QUESTIONS,
  [
    "Does it work on a phone?",
    "Yes. Everything works in the browser on any phone or tablet, and what you change there shows up on your desk a moment later.",
  ],
];

const INTRO =
  "Everything you might want to know before you sign up. Can't find it here? Just ask us.";

const faq = band("section", [
  wrap([sectionIntro("FAQ", "Questions, answered", INTRO), accordion(QUESTIONS)], {
    styles: { "max-width": "760px" },
  }),
]);

const faqSplit = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(4, { "align-items": "flex-start" }), [
          eyebrow("FAQ"),
          heading("h2", "h2", "Good to know before you start"),
          lead("The questions new teams ask us most, with straight answers."),
          arrowLink("Ask us something else", { "margin-top": sp(2) }),
        ]),
        accordion(QUESTIONS, { numbered: true }),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 1fr) minmax(0, 1.5fr)",
          gap: sp(16),
          "align-items": "start",
        },
        tablet: { ...ONE_COLUMN, gap: sp(10) },
      },
    ),
  ]),
]);

const faqBoxed = band(
  "section",
  [
    wrap(
      [
        sectionIntro("Help", "Frequently asked questions", INTRO),
        accordion(QUESTIONS, { boxed: true }),
      ],
      { styles: { "max-width": "760px" } },
    ),
  ],
  { styles: { "background-color": C.surface } },
);

const faqGrid = band("section", [
  wrap([
    sectionIntro(
      "FAQ",
      "Answers at a glance",
      "No clicking around: here is everything on one page.",
      "left",
    ),
    grid(
      2,
      QUESTIONS_EVEN.map(([question, answer]) =>
        box(col(2, { "padding-top": sp(6), "border-top": `1px solid ${C.border}` }), [
          heading("h3", "h3", question),
          paragraph(answer),
        ]),
      ),
      { styles: { gap: sp(10, 16) }, mobile: { ...ONE_COLUMN, gap: sp(8) } },
    ),
  ]),
]);

const faqSupport = band("section", [
  wrap([
    sectionIntro("Support", "How can we help?", "Start with the answers below."),
    grid(
      2,
      [
        accordion(QUESTIONS, { exclusive: true }),
        card(
          [
            iconTile("mail"),
            box(col(2), [
              heading("h3", "h3", "Still have questions?"),
              paragraph(
                "Write to us and a real person will reply within one working day, usually much sooner.",
              ),
            ]),
            button("primary", "Contact support", { styles: { "margin-top": sp(2) } }),
          ],
          { "background-color": C.surface, "align-items": "flex-start", gap: sp(5) },
          { mobile: { "align-items": "stretch" } },
        ),
      ],
      {
        styles: {
          "grid-template-columns": "minmax(0, 1.7fr) minmax(0, 1fr)",
          gap: sp(12),
          "align-items": "start",
        },
        tablet: { ...ONE_COLUMN, gap: sp(10) },
      },
    ),
  ]),
]);

// Two lists side by side, so six questions fit one screen; each opens its first answer.
const faqInverted = band(
  "section",
  [
    wrap([
      box(
        {
          ...col(4, { "align-items": "center" }),
          "max-width": "680px",
          margin: `0 auto ${sp(12)}`,
          "text-align": "center",
        },
        [heading("h2", "h2", "Questions, answered"), lead(INTRO, QUIET)],
      ),
      grid(
        2,
        [QUESTIONS_EVEN.slice(0, 3), QUESTIONS_EVEN.slice(3)].map((half, index) => ({
          ...onInverted(accordion(half)),
          // Stacked, the second list carries on from the first: one rule between them, not two.
          ...(index > 0 ? { tablet: { "border-top": "0" } } : {}),
        })),
        { styles: { gap: sp(12), "align-items": "start" }, tablet: { ...ONE_COLUMN, gap: "0" } },
      ),
    ]),
  ],
  { styles: INVERTED },
);

export const FAQ: LibraryItem[] = [
  section(
    "faq",
    "FAQ — accordion",
    "FAQ",
    ["questions", "answers", "accordion", "help", "details"],
    faq,
  ),
  section(
    "faq-split",
    "FAQ — heading beside numbered accordion",
    "FAQ",
    ["questions", "answers", "accordion", "numbered", "two column", "split"],
    faqSplit,
  ),
  section(
    "faq-boxed",
    "FAQ — boxed on a tinted band",
    "FAQ",
    ["questions", "answers", "accordion", "boxed", "cards"],
    faqBoxed,
  ),
  section(
    "faq-grid",
    "FAQ — all answers in two columns",
    "FAQ",
    ["questions", "answers", "grid", "open", "two column"],
    faqGrid,
  ),
  section(
    "faq-support",
    "FAQ — one open at a time, with support card",
    "FAQ",
    ["questions", "answers", "accordion", "support", "contact"],
    faqSupport,
  ),
  section(
    "faq-inverted",
    "FAQ — inverted, two lists",
    "FAQ",
    ["questions", "answers", "accordion", "dark", "inverted"],
    faqInverted,
  ),
];

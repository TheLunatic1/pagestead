import { el, type LibraryItem, type Spec, type Styles } from "../build.ts";
import {
  arrowLink,
  band,
  box,
  button,
  C,
  card,
  checkList,
  col,
  eyebrow,
  FOCUS_RING,
  field,
  grid,
  heading,
  type IconName,
  INVERTED,
  iconTile,
  image,
  kicker,
  LEADING,
  lead,
  ONE_COLUMN,
  paragraph,
  R,
  row,
  SHADOW,
  SIZE,
  sectionIntro,
  small,
  sp,
  span,
  wrap,
} from "../parts.ts";
import { section } from "./shared.ts";

export const CHANNELS: [icon: IconName, label: string, value: string, href: string][] = [
  ["mail", "Email", "hello@example.com", "mailto:hello@example.com"],
  ["phone", "Phone", "+1 (555) 010-2030", "tel:+15550102030"],
  ["pin", "Office", "24 Harbour Street, Floor 3", "#"],
];

export const channel = ([glyph, label, value, href]: (typeof CHANNELS)[number]): Spec =>
  box(row(4), [
    iconTile(glyph),
    box(col(0.5), [
      span(label, { "font-size": SIZE.sm, "line-height": "1.4", color: C.muted }),
      el("a", {
        text: value,
        props: { href },
        styles: {
          color: "inherit",
          "font-size": SIZE.base,
          "font-weight": "600",
          "line-height": "1.4",
          "text-decoration": "none",
        },
        hover: { color: C.accentText },
        states: { ":focus-visible": { outline: `2px solid ${C.accent}`, "outline-offset": "2px" } },
      }),
    ]),
  ]);

export const contactForm = (cta = "Send message"): Spec =>
  el("form", {
    props: { method: "post" },
    styles: col(5),
    children: [
      grid(
        2,
        [
          field({
            label: "Name",
            name: "name",
            placeholder: "Ada Lovelace",
            autocomplete: "name",
            required: true,
          }),
          field({
            label: "Email",
            name: "email",
            type: "email",
            placeholder: "ada@example.com",
            autocomplete: "email",
            required: true,
          }),
        ],
        { styles: { gap: sp(5) }, mobile: ONE_COLUMN },
      ),
      field({
        label: "Message",
        name: "message",
        placeholder: "How can we help?",
        multiline: true,
        required: true,
      }),
      button("primary", cta, {
        type: "submit",
        styles: { "align-self": "flex-start" },
        mobile: { "align-self": "stretch" },
      }),
    ],
  });

const contactSplit = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(8), [
          box(col(4, { "align-items": "flex-start" }), [
            eyebrow("Contact"),
            heading("h2", "h2", "Let's talk"),
            lead(
              "Tell us what you are working on. We reply to every message within one working day.",
            ),
          ]),
          box(col(5), CHANNELS.map(channel)),
        ]),
        card([contactForm()], { "box-shadow": SHADOW.sm }),
      ],
      { styles: { gap: sp(16), "align-items": "start" }, tablet: { ...ONE_COLUMN, gap: sp(10) } },
    ),
  ]),
]);

/** An address, phone number or email set as a link in the text color. */
export const detailLink = (text: string, href: string, styles: Styles = {}): Spec =>
  el("a", {
    text,
    props: { href },
    styles: {
      color: "inherit",
      "font-size": SIZE.base,
      "font-weight": "600",
      "line-height": "1.4",
      "text-decoration": "none",
      "overflow-wrap": "anywhere",
      ...styles,
    },
    hover: { color: C.accentText },
    states: { ":focus-visible": FOCUS_RING },
  });

/** A postal address, one line per row. */
const postal = (lines: string[], styles: Styles = {}): Spec =>
  el("address", {
    styles: {
      ...col(0),
      "font-style": "normal",
      "font-size": SIZE.base,
      "line-height": LEADING.normal,
      color: C.muted,
      ...styles,
    },
    children: lines.map((line) => span(line)),
  });

const contactForm640 = band("section", [
  wrap(
    [
      sectionIntro(
        "Contact",
        "Send us a message",
        "Questions, feedback or a problem to solve: write a few lines and we will take it from there.",
      ),
      card([contactForm()], { "box-shadow": SHADOW.sm }, { mobile: { padding: sp(6) } }),
    ],
    { styles: { "max-width": "680px" } },
  ),
]);

const CHANNEL_CARDS: [icon: IconName, title: string, text: string, link: string, href: string][] = [
  [
    "mail",
    "Write to us",
    "For questions about your account, billing or anything else. We reply within one working day.",
    "hello@example.com",
    "mailto:hello@example.com",
  ],
  [
    "phone",
    "Call us",
    "Weekdays from 9:00 to 17:00. A person picks up, and there is no menu to get through.",
    "+1 (555) 010-2030",
    "tel:+15550102030",
  ],
  [
    "pin",
    "Come by the office",
    "Drop in for a coffee and a walkthrough. Tell us when, so the right person is in.",
    "24 Harbour Street, Floor 3",
    "#",
  ],
];

const contactCards = band("section", [
  wrap([
    sectionIntro(
      "Contact",
      "Three ways to reach us",
      "Pick whichever suits you. Every one of them ends up with the same small team.",
    ),
    grid(
      3,
      CHANNEL_CARDS.map(([glyph, title, text, link, href]) =>
        card([
          iconTile(glyph),
          box(col(2), [heading("h3", "h3", title), paragraph(text, { "font-size": SIZE.base })]),
          // Pushed down, so the three links line up whatever the length of the text above.
          detailLink(link, href, { "margin-top": "auto", "padding-top": sp(2) }),
        ]),
      ),
      { tablet: ONE_COLUMN },
    ),
  ]),
]);

const contactPanel = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(8), [
          box(col(4, { "align-items": "flex-start" }), [
            eyebrow("Talk to sales"),
            heading("h2", "h2", "Planning for a bigger team?"),
            lead("Tell us how you work today and we will show you how it would look in Acme."),
          ]),
          checkList([
            "A reply from a real person within one working day",
            "A 30-minute walkthrough using your own projects",
            "Help moving over from the tool you use now",
          ]),
        ]),
        box(
          { "box-sizing": "border-box", padding: sp(10), "border-radius": R.xl, ...INVERTED },
          [contactForm("Request a walkthrough")],
          { mobile: { padding: sp(6) } },
        ),
      ],
      { styles: { gap: sp(16), "align-items": "center" }, tablet: { ...ONE_COLUMN, gap: sp(10) } },
    ),
  ]),
]);

const OFFICES: [role: string, city: string, lines: string[], phone: string, tel: string][] = [
  [
    "Head office",
    "Portland",
    ["24 Harbour Street, Floor 3", "Portland, OR 97201"],
    "+1 (555) 010-2030",
    "tel:+15550102030",
  ],
  [
    "Sales",
    "Toronto",
    ["180 Linden Avenue, Suite 12", "Toronto, ON M5V 2B7"],
    "+1 (555) 010-2040",
    "tel:+15550102040",
  ],
  [
    "Support",
    "Austin",
    ["7 Cedar Row, Building B", "Austin, TX 78701"],
    "+1 (555) 010-2050",
    "tel:+15550102050",
  ],
];

const contactOffices = band("section", [
  wrap([
    sectionIntro(
      "Offices",
      "Find us in three cities",
      "Visitors are welcome on weekdays. Call ahead and we will have someone meet you at the door.",
      "left",
    ),
    grid(
      3,
      OFFICES.map(([role, city, lines, phone, tel]) =>
        box(col(4, { "padding-top": sp(6), "border-top": `2px solid ${C.text}` }), [
          box(col(1), [kicker(role), heading("h3", "h3", city, { "font-size": SIZE["2xl"] })]),
          postal(lines),
          detailLink(phone, tel),
        ]),
      ),
      { styles: { gap: sp(10) }, mobile: ONE_COLUMN },
    ),
  ]),
]);

const HOURS: [days: string, times: string][] = [
  ["Monday to Thursday", "7:30 – 17:00"],
  ["Friday", "7:30 – 19:00"],
  ["Saturday", "8:00 – 19:00"],
  ["Sunday", "8:00 – 14:00"],
];

/** Opening hours as a definition list: the days are the terms, the times their values. */
export const hoursList = (hours: readonly (readonly [days: string, times: string])[]): Spec =>
  el("dl", {
    styles: { margin: "0", "border-top": `1px solid ${C.border}` },
    children: hours.map(([days, times]) =>
      el("div", {
        styles: {
          display: "flex",
          "flex-wrap": "wrap",
          "justify-content": "space-between",
          gap: sp(1, 6),
          padding: sp(3, 0),
          "border-bottom": `1px solid ${C.border}`,
          "font-size": SIZE.base,
          "line-height": LEADING.normal,
        },
        children: [
          el("dt", { text: days, styles: { color: C.muted } }),
          el("dd", {
            text: times,
            styles: { margin: "0", "font-weight": "600", "font-variant-numeric": "tabular-nums" },
          }),
        ],
      }),
    ),
  });

// A neighbourhood bakery: the layout for any place people walk into.
const contactVisit = band("section", [
  wrap([
    grid(
      2,
      [
        box(col(8), [
          box(col(4, { "align-items": "flex-start" }), [
            eyebrow("Visit us"),
            heading("h2", "h2", "On the corner of Mill Lane, since 2011"),
            lead("Bread comes out of the oven at half past seven. Come early for the rye."),
          ]),
          box(col(2, { "align-items": "flex-start" }), [
            postal(["18 Mill Lane", "Old Town, Portland, OR 97209"]),
            detailLink("+1 (555) 010-4477", "tel:+15550104477"),
          ]),
          hoursList(HOURS),
          arrowLink("Get directions"),
        ]),
        image(
          "Street view of the bakery, with tables under the awning",
          { height: "100%", "min-height": "420px", "aspect-ratio": "auto", "border-radius": R.lg },
          { mobile: { "min-height": "260px" } },
        ),
      ],
      {
        styles: { "grid-template-columns": "minmax(0, 1fr) minmax(0, 1.35fr)", gap: sp(16) },
        tablet: { ...ONE_COLUMN, gap: sp(10) },
      },
    ),
  ]),
]);

const bookingForm = el("form", {
  props: { method: "post" },
  styles: col(5),
  children: [
    grid(
      2,
      [
        field({ label: "Date", name: "date", type: "date", required: true }),
        field({
          label: "Time",
          name: "time",
          options: ["18:00", "18:30", "19:00", "19:30", "20:00", "20:30", "21:00"],
        }),
      ],
      { styles: { gap: sp(5) }, mobile: ONE_COLUMN },
    ),
    field({
      label: "Party size",
      name: "guests",
      options: ["2 people", "3 people", "4 people", "5 people", "6 people", "7 or more"],
      help: "For seven or more we will call you to arrange a set menu.",
    }),
    grid(
      2,
      [
        field({
          label: "Name",
          name: "name",
          placeholder: "Ada Lovelace",
          autocomplete: "name",
          required: true,
        }),
        field({
          label: "Email",
          name: "email",
          type: "email",
          placeholder: "ada@example.com",
          autocomplete: "email",
          required: true,
        }),
      ],
      { styles: { gap: sp(5) }, mobile: ONE_COLUMN },
    ),
    button("primary", "Request a table", { type: "submit" }),
    small("This is a request, not a confirmation. We reply by email within two hours."),
  ],
});

const contactBooking = band(
  "section",
  [
    wrap([
      grid(
        2,
        [
          box(col(8), [
            box(col(4, { "align-items": "flex-start" }), [
              eyebrow("Reservations"),
              heading("h2", "h2", "Book a table"),
              lead(
                "Dinner from Tuesday to Sunday. Tell us when and how many, and we will hold the best table we have.",
              ),
            ]),
            box(col(3), [
              heading("h3", "h4", "Kitchen hours"),
              hoursList([
                ["Tuesday to Thursday", "18:00 – 22:00"],
                ["Friday and Saturday", "18:00 – 23:00"],
                ["Sunday", "17:00 – 21:00"],
              ]),
            ]),
          ]),
          card([bookingForm], { "box-shadow": SHADOW.sm }, { mobile: { padding: sp(6) } }),
        ],
        {
          styles: { gap: sp(16), "align-items": "start" },
          tablet: { ...ONE_COLUMN, gap: sp(10) },
        },
      ),
    ]),
  ],
  { styles: { "background-color": C.surface } },
);

export const CONTACT: LibraryItem[] = [
  section(
    "contact-split",
    "Contact — details and form",
    "Contact",
    ["form", "email", "message", "get in touch", "address"],
    contactSplit,
  ),
  section(
    "contact-form",
    "Contact — centred form",
    "Contact",
    ["form", "message", "centered", "centred", "get in touch"],
    contactForm640,
  ),
  section(
    "contact-cards",
    "Contact — three channel cards",
    "Contact",
    ["cards", "email", "phone", "office", "channels"],
    contactCards,
  ),
  section(
    "contact-panel",
    "Contact — form on an inverted panel",
    "Contact",
    ["form", "sales", "demo", "dark", "inverted"],
    contactPanel,
  ),
  section(
    "contact-visit",
    "Contact — address, opening hours and map",
    "Contact",
    ["visit", "opening hours", "address", "map", "directions", "shop", "restaurant"],
    contactVisit,
  ),
  section(
    "contact-offices",
    "Contact — offices list",
    "Contact",
    ["offices", "locations", "cities", "address", "phone"],
    contactOffices,
  ),
  section(
    "contact-booking",
    "Contact — booking request",
    "Contact",
    ["booking", "reservation", "table", "date", "restaurant", "form"],
    contactBooking,
  ),
];

import type { Template, TemplateSection } from "./index.ts";

/**
 * The built-in templates. Each is a list of library sections with the words and links
 * of one made-up site; the names, people and places are invented.
 */

const saas: Template = {
  id: "saas",
  name: "SaaS landing",
  description:
    "A product site: a landing page with features, proof and questions, and a pricing page.",
  theme: {},
  brand: "Weekwise",
  links: {
    Weekwise: "/",
    Pricing: "/pricing",
    "Get started": "/pricing",
    "Start free trial": "/pricing",
    "Start for free": "/pricing",
  },
  pages: [
    {
      path: "/",
      title: "Weekwise: the week, planned before Monday starts",
      description: "Weekwise brings your roadmap, tasks and updates into one calm workspace.",
      pictures: ["saas", "roadmap", "letter", "timeline"],
      sections: [
        { item: "header-nav" },
        { item: "hero-screenshot" },
        { item: "logos-row" },
        { item: "features-grid-6" },
        { item: "features-rows" },
        { item: "stats-row" },
        { item: "testimonials-wall" },
        { item: "faq" },
        { item: "cta-banner" },
        { item: "footer" },
      ],
    },
    {
      path: "/pricing",
      title: "Pricing: Weekwise",
      description: "Start for free, then pick a plan when your team is ready.",
      sections: [
        { item: "header-nav" },
        { item: "pricing-toggle", lead: true },
        { item: "pricing-table" },
        { item: "faq-split" },
        { item: "cta-centered" },
        { item: "footer" },
      ],
    },
  ],
};

const AGENCY_CTA: TemplateSection = {
  item: "cta-accent",
  text: {
    "Your next project starts on time": "Have a project in mind?",
    "Join the 4,000 teams…":
      "Tell us what you are making and when you need it. We reply within two working days.",
    "Start free trial": "Start a project",
    "See the plans": "See our work",
  },
};

const AGENCY_STORY: TemplateSection = {
  item: "testimonials-split",
  text: {
    "“Our clients used to email…":
      "“They asked better questions in the first week than we had asked ourselves in a year. It is the first site our whole team is proud to send people to.”",
    "Founder, Studio Meridian": "Director, Orbit Radio",
    "Read how the studio works": "Read the case study",
  },
};

const agency: Template = {
  id: "agency",
  name: "Agency",
  description: "A studio site: selected work, how the studio works, the team and a contact page.",
  preset: "slab",
  theme: {},
  brand: "Fold & Field",
  words: {
    Product: "Work",
    Customers: "Studio",
    Pricing: "Process",
    Changelog: "Contact",
    "Get started": "Start a project",
    Features: "Work",
    "Help centre": "Studio",
    "© Acme, Inc.": "© Fold & Field Studio",
  },
  links: {
    "Fold & Field": "/",
    Work: "/work",
    "See our work": "/work",
    "View the case study": "/work",
    "Read the case study": "/work",
    Studio: "/studio",
    Process: "/studio",
    "How we work": "/studio",
    Contact: "/contact",
    "Start a project": "/contact",
  },
  pages: [
    {
      path: "/",
      title: "Fold & Field: websites people finish reading",
      description: "A studio of eight that designs and builds clear, fast websites.",
      pictures: ["phone", "museum", "bread", "laptop", "priya"],
      sections: [
        { item: "header-nav" },
        {
          item: "hero-dark",
          text: {
            "Planning for product teams": "Design and build studio",
            "Fewer meetings. More shipped work.": "Websites people finish reading.",
            "Fold & Field keeps the roadmap…":
              "We are a studio of eight. We design and build sites for ferries, museums, bakeries and anyone else with something clear to say.",
            "Start free trial": "See our work",
            "Watch the two-minute tour": "How we work",
            "4,000+": "140",
            "teams plan their week here": "sites launched since 2014",
            "38%": "82%",
            "fewer status meetings": "of clients come back",
            "2.4×": "1.2 s",
            "more releases on schedule": "to load, on a phone, on average",
            "99.98%": "96%",
            "uptime over the last year": "launched on the agreed date",
          },
        },
        {
          item: "logos-grid",
          text: {
            "Four thousand teams plan their week here": "Trusted by teams who care how things read",
          },
        },
        { item: "gallery-projects" },
        {
          item: "features-steps",
          text: {
            "Up and running in an afternoon": "From first call to launch in three steps",
            "No consultants and no migration project.…":
              "No mystery and no surprise invoices. You see the work every week, from the first sketch.",
            "Bring your projects in": "Listen first",
            "Import from a spreadsheet…":
              "Two weeks with your team, your readers and your numbers before anyone opens a design tool.",
            "Invite the team": "Design in the open",
            "Share one link.…":
              "A shared board from day one. You comment on real pages, not on slides about pages.",
            "Plan your first week": "Build and hand over",
            "Drag Monday's work…":
              "We build what we designed, teach your team to run it, and stay on call for the first month.",
          },
        },
        AGENCY_STORY,
        AGENCY_CTA,
        { item: "footer-minimal" },
      ],
    },
    {
      path: "/work",
      title: "Work: Fold & Field",
      description: "Recent projects, each with the problem we were given and what changed.",
      pictures: ["phone", "museum", "bread", "laptop", "priya"],
      sections: [
        { item: "header-nav" },
        { item: "gallery-projects", lead: true },
        AGENCY_STORY,
        AGENCY_CTA,
        { item: "footer-minimal" },
      ],
    },
    {
      path: "/studio",
      title: "Studio: Fold & Field",
      description: "Who we are and how the work gets made.",
      pictures: ["maya", "daniel", "priya", "tomas", "sketches", "agency", "poster"],
      sections: [
        { item: "header-nav" },
        {
          item: "team-grid",
          lead: true,
          text: {
            "The people behind the product": "The people behind the work",
            "A small team spread across four time zones…":
              "Eight people across four time zones, each of whom still does the work.",
          },
        },
        { item: "gallery-captions" },
        AGENCY_CTA,
        { item: "footer-minimal" },
      ],
    },
    {
      path: "/contact",
      title: "Contact: Fold & Field",
      description: "Tell us about your project. We reply within two working days.",
      sections: [
        { item: "header-nav" },
        { item: "contact-split", lead: true },
        { item: "footer-minimal" },
      ],
    },
  ],
};

const portfolio: Template = {
  id: "portfolio",
  name: "Portfolio",
  description: "One person's work: an introduction, selected projects, a process page and contact.",
  preset: "sand",
  theme: {},
  brand: "Odell Marsh",
  words: {
    "Talk to us": "Get in touch",
    Features: "Work",
    Pricing: "About",
    "Help centre": "Email me",
    "© Acme, Inc.": "© Odell Marsh",
  },
  links: {
    "Odell Marsh": "/",
    Work: "/",
    About: "/about",
    Contact: "/contact",
    "Get in touch": "/contact",
    "Email me": "/contact",
    "Start a conversation": "/contact",
    "How I work": "/about",
  },
  pages: [
    {
      path: "/",
      title: "Odell Marsh: product designer",
      description: "Independent product designer. Quiet interfaces for busy people.",
      pictures: ["portfolio", "rings", "bread", "poster", "odell"],
      sections: [
        { item: "header-minimal" },
        { item: "hero-portfolio" },
        {
          item: "gallery-projects",
          text: {
            "Northsound Ferries · 2026": "Foundry Eleven · 2026",
            "A ferry timetable people can read": "One line that never ends",
            "Six routes and forty sailings…":
              "A name, a mark and a shop for a bronze foundry, all drawn from a single knot.",
            "Halden Museum · 2025": "Orbit Radio · 2025",
            "The museum without a queue": "A player you turn, not tap",
            "Timed tickets and a floor guide…":
              "Three rings for station, volume and sleep, and nothing that needs explaining.",
            "Projects we are proud of": "Selected projects",
            "Four recent pieces of work…":
              "Four recent projects, each with the problem I was given and what changed afterwards.",
          },
        },
        {
          item: "testimonials-split",
          text: {
            "Customer story": "In their words",
            "“Our clients used to email…":
              "“Odell asked better questions in the first week than we had asked ourselves in a year. The result is the first thing we have shipped that nobody needed explained.”",
            "Founder, Studio Meridian": "Director, Orbit Radio",
            "Read how the studio works": "How I work",
          },
        },
        {
          item: "cta-accent",
          text: {
            "Your next project starts on time": "Have something that needs designing?",
            "Join the 4,000 teams…":
              "I take on four projects a year. Tell me about yours and I will say honestly whether I am the right person.",
            "Start free trial": "Start a conversation",
            "See the plans": "How I work",
          },
        },
        { item: "footer-minimal" },
      ],
    },
    {
      path: "/about",
      title: "About: Odell Marsh",
      description: "How the work gets made, in the order it happens.",
      pictures: ["sketches", "phone", "poster"],
      sections: [
        { item: "header-minimal" },
        {
          item: "gallery-captions",
          lead: true,
          text: {
            "How the work gets made": "How I work",
            "Every project starts on paper…":
              "Every project starts on paper, because a pencil never argues about pixels.",
            "The team around a whiteboard": "A plan drawn on a whiteboard",
            "One hour, one whiteboard…":
              "One hour with you, one whiteboard, and a plan small enough to fit on it.",
            "We print everything once…":
              "I print everything once before it ships, because screens are kind to mistakes.",
          },
        },
        { item: "footer-minimal" },
      ],
    },
    {
      path: "/contact",
      title: "Contact: Odell Marsh",
      description: "A project, a question or a hello.",
      sections: [
        { item: "header-minimal" },
        {
          item: "contact-form",
          lead: true,
          text: {
            "Send us a message": "Send me a message",
            "Questions, feedback or a problem to solve…":
              "A project, a question or a hello: write a few lines and I will reply within two days.",
          },
        },
        { item: "footer-minimal" },
      ],
    },
  ],
};

const BLOG_SIGNUP: TemplateSection = {
  item: "cta-newsletter",
  text: {
    "One useful email a month": "One essay a month, by email",
    "What we shipped, what we learned…":
      "The newest essay, one thing worth reading from somewhere else, and nothing more.",
  },
};

const POST = "/why-we-stopped-estimating-in-hours";

const blog: Template = {
  id: "blog",
  name: "Blog",
  description:
    "A journal: a front page with the latest writing, an article page and an about page.",
  preset: "ink",
  theme: {},
  brand: "Field Notes",
  words: {
    Product: "Essays",
    Customers: "Archive",
    Pricing: "About",
    Changelog: "Newsletter",
    "Get started": "Subscribe",
    Features: "Essays",
    "Help centre": "Archive",
    "© Acme, Inc.": "© Field Notes",
  },
  links: {
    "Field Notes": "/",
    Essays: "/",
    Archive: "/",
    About: "/about",
    "Read the essay": POST,
    Read: POST,
    "Why we stopped estimating in hours": POST,
  },
  pages: [
    {
      path: "/",
      title: "Field Notes: essays on work that stays calm",
      description: "Essays on planning, focus and calm teamwork, published when they are ready.",
      pictures: ["blog"],
      sections: [
        { item: "header-centered" },
        {
          item: "hero-blog",
          text: {
            "The Field Notes journal": "A journal about work",
            "Essays on planning, focus and calm teamwork…":
              "Essays on planning, focus and calm teamwork, written slowly and published when they are ready.",
          },
        },
        { item: "blog-list" },
        BLOG_SIGNUP,
        { item: "footer-minimal" },
      ],
    },
    {
      path: POST,
      title: "Why we stopped estimating in hours: Field Notes",
      description:
        "What happened when a team stopped guessing in hours and counted something else.",
      sections: [
        { item: "header-centered" },
        { item: "blog-article", lead: true },
        BLOG_SIGNUP,
        { item: "footer-minimal" },
      ],
    },
    {
      path: "/about",
      title: "About: Field Notes",
      description: "Who writes Field Notes, and why.",
      pictures: ["maya", "daniel"],
      sections: [
        { item: "header-centered" },
        {
          item: "team-founders",
          lead: true,
          text: {
            "Maya ran product teams for ten years…":
              "Maya ran product teams for ten years and spent most of them rebuilding the same planning spreadsheet. Field Notes is where she writes down what she learned.",
            "Daniel wrote the first version…":
              "Daniel wrote the first essay on a long train journey and has been cutting sentences ever since. He believes a good post is one nobody needs explained.",
          },
        },
        BLOG_SIGNUP,
        { item: "footer-minimal" },
      ],
    },
  ],
};

/** The section is written for a bakery; this kitchen opens for dinner only. */
const RESTAURANT_VISIT = {
  "Bread comes out of the oven at half past seven…":
    "The fire is lit at four and the doors open at six. Come early for a seat by the hearth.",
  "Monday to Thursday": "Tuesday to Thursday",
  "7:30 – 17:00": "18:00 – 22:00",
  "7:30 – 19:00": "18:00 – 23:00",
  "8:00 – 19:00": "18:00 – 23:00",
  "8:00 – 14:00": "17:00 – 21:00",
};

const restaurant: Template = {
  id: "restaurant",
  name: "Restaurant",
  description: "A place to eat: the room, this week's menu, opening hours and a booking form.",
  preset: "moss",
  theme: {},
  brand: "Ember & Oak",
  words: {
    Product: "Menu",
    Customers: "The room",
    Pricing: "Visit",
    Changelog: "Hours",
    "Get started": "Book a table",
    Features: "Menu",
    "Help centre": "Hours",
    "© Acme, Inc.": "© Ember & Oak",
  },
  links: {
    "Ember & Oak": "/",
    Menu: "/menu",
    "See the menu": "/menu",
    "The room": "/",
    Visit: "/visit",
    Hours: "/visit",
    Contact: "/visit",
    "Book a table": "/visit",
  },
  pages: [
    {
      path: "/",
      title: "Ember & Oak: open fire, short menu, long evenings",
      description: "A wood-fired kitchen with twelve dishes, open for dinner Tuesday to Sunday.",
      pictures: ["restaurant", "soup", "bread", "wine", "lemons", "dessert", "table", "front"],
      sections: [
        { item: "header-centered" },
        { item: "hero-restaurant" },
        { item: "features-menu" },
        {
          item: "gallery-grid",
          text: {
            "A look inside": "The room",
            "Moments from the studio…": "The fire, the tables and the people who keep both going.",
          },
        },
        { item: "contact-visit", text: RESTAURANT_VISIT },
        { item: "footer-minimal" },
      ],
    },
    {
      path: "/menu",
      title: "Menu: Ember & Oak",
      description: "This week's dishes, cooked over oak and apple wood.",
      sections: [
        { item: "header-centered" },
        { item: "features-menu", lead: true },
        { item: "contact-booking" },
        { item: "footer-minimal" },
      ],
    },
    {
      path: "/visit",
      title: "Visit: Ember & Oak",
      description: "Where to find us, when the kitchen is open, and how to book.",
      pictures: ["front"],
      sections: [
        { item: "header-centered" },
        { item: "contact-visit", lead: true, text: RESTAURANT_VISIT },
        { item: "contact-booking" },
        { item: "footer-minimal" },
      ],
    },
  ],
};

const links: Template = {
  id: "links",
  name: "Link page",
  description: "One page for a person: a portrait, a line about them and the links that matter.",
  preset: "plum",
  theme: {},
  brand: "Juno Hale",
  pages: [
    {
      path: "/",
      title: "Juno Hale: illustrator and printmaker",
      description: "Prints, commissions, a monthly letter and a studio diary.",
      pictures: ["juno"],
      sections: [
        { item: "hero-profile" },
        {
          item: "cta-newsletter",
          text: {
            "One useful email a month": "The monthly letter",
            "What we shipped, what we learned…":
              "New prints, notes from the studio and one drawing you can keep.",
          },
        },
      ],
    },
  ],
};

const GUIDE = "/first-project";

const docs: Template = {
  id: "docs",
  name: "Docs",
  description:
    "Documentation: a front page with search and ways in, and a guide page with a side menu.",
  preset: "terminal",
  theme: {},
  brand: "Quillstack",
  words: {
    Product: "Guides",
    Customers: "Reference",
    Pricing: "Examples",
    "Get started": "Quick start",
    Features: "Guides",
    "Help centre": "Support",
    "© Acme, Inc.": "© Quillstack",
  },
  links: {
    Quillstack: "/",
    Guides: GUIDE,
    "Quick start": GUIDE,
    "Start here": GUIDE,
    "Browse the guides": GUIDE,
    "Your first project": GUIDE,
  },
  pages: [
    {
      path: "/",
      title: "Quillstack documentation",
      description: "Guides for your first week, answers for the odd corners, and a full reference.",
      sections: [
        { item: "header-nav" },
        { item: "hero-docs" },
        { item: "faq-grid" },
        { item: "footer-minimal" },
      ],
    },
    {
      path: GUIDE,
      title: "Your first project: Quillstack documentation",
      description: "Create a project from the terminal and plan your first week.",
      sections: [
        { item: "header-nav" },
        { item: "blog-docs", lead: true },
        { item: "footer-minimal" },
      ],
    },
  ],
};

const STORE_GALLERY = {
  "A look inside": "At home",
  "Moments from the studio…": "The same things a few years on, in the kitchens they went to.",
};

const store: Template = {
  id: "store",
  name: "Store front",
  description:
    "A small shop: a front page, a product grid and a page about the makers. Static pages, no checkout.",
  theme: {
    "color-bg": ["#fbf9f5", "#151311"],
    "color-surface": ["#f1ede4", "#1f1c19"],
    "color-text": ["#221d18", "#f0ebe2"],
    "color-muted": ["#6f665b", "#aaa093"],
    "color-border": ["#e3dccf", "#35302a"],
    "color-accent": ["#7a4a24", "#d9a877"],
    "color-on-accent": ["#ffffff", "#1d1208"],
    radius: "4px",
  },
  brand: "Hearth & Loom",
  words: {
    "Shared timelines are now part of every plan.": "Free delivery on orders over $60.",
    "See what changed": "Delivery details",
    Product: "Shop",
    Customers: "Makers",
    Pricing: "Journal",
    Changelog: "Care guide",
    "Sign in": "Account",
    "Get started": "Basket",
    "Product news, once a month": "New things, once a month",
    Features: "New in",
    Integrations: "Gift cards",
    "Help centre": "Delivery",
    Guides: "Returns",
    "API reference": "Repairs",
    Status: "Stockists",
    "One calm workspace for planning, tracking and shipping work.":
      "Things for the kitchen and the table, made in small batches and mended for life.",
    "What we shipped, what is next, and one idea for running a calmer week.":
      "New pieces, restocks and the occasional seconds sale, before anyone else hears.",
  },
  links: {
    "Hearth & Loom": "/",
    Shop: "/shop",
    "New in": "/shop",
    "Shop the collection": "/shop",
    "Shop everything": "/shop",
    Makers: "/makers",
    About: "/makers",
  },
  pages: [
    {
      path: "/",
      title: "Hearth & Loom: everyday things, made to be kept",
      description: "Stoneware, linen and oak for the kitchen and the table, made in small batches.",
      pictures: [
        "store",
        "mug",
        "linen",
        "board",
        "candles",
        "shelf",
        "wheel",
        "bowls",
        "jug",
        "glaze",
      ],
      sections: [
        { item: "header-announcement" },
        { item: "hero-store" },
        { item: "gallery-products" },
        { item: "gallery-bento" },
        { item: "footer-newsletter" },
      ],
    },
    {
      path: "/shop",
      title: "Shop: Hearth & Loom",
      description: "Everything in the shop this season.",
      pictures: [
        "mug",
        "linen",
        "board",
        "candles",
        "shelf",
        "wheel",
        "bowls",
        "jug",
        "glaze",
        "store",
      ],
      sections: [
        { item: "header-announcement" },
        { item: "gallery-products", lead: true },
        { item: "gallery-grid", text: STORE_GALLERY },
        { item: "footer-newsletter" },
      ],
    },
    {
      path: "/makers",
      title: "Makers: Hearth & Loom",
      description: "Who makes the things we sell, and how.",
      pictures: ["wheel", "shelf", "glaze", "jug", "store", "bowls", "mug", "candles"],
      sections: [
        { item: "header-announcement" },
        {
          item: "gallery-captions",
          lead: true,
          text: {
            "How the work gets made": "How the things get made",
            "Sketches pinned to a wall": "Raw clay on a potter's wheel",
            Sketching: "Shaping",
            "Every project starts on paper…":
              "Thrown, cut or woven by hand, in workshops of fewer than ten people.",
            "The team around a whiteboard": "Mugs drying on a rack",
            Deciding: "Waiting",
            "One hour, one whiteboard…":
              "Clay dries for a week and oak for a year. Neither can be hurried.",
            "Close-up of a printed poster": "Close-up of a glazed mug",
            Proofing: "Finishing",
            "We print everything once…":
              "Glazed, oiled or hemmed, then checked by the person who made it.",
          },
        },
        { item: "gallery-bento" },
        { item: "footer-newsletter" },
      ],
    },
  ],
};

export const TEMPLATE_LIST: Template[] = [
  saas,
  agency,
  portfolio,
  blog,
  restaurant,
  links,
  docs,
  store,
];

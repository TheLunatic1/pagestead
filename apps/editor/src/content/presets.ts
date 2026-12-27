import type { Field } from "@pagestead/schema";

export interface CollectionPreset {
  id: "blog" | "posts" | "people" | "projects" | "events" | "faq" | "blank";
  name: string;
  singular: string;
  sort?: string;
  /** Its entries are read one by one, so they get a page each unless that is turned off. */
  page: boolean;
  fields: Field[];
}

const title: Field = { name: "title", type: "text", label: "Title", required: true };
const body: Field = { name: "body", type: "richtext", label: "Text" };

const postFields: Field[] = [
  title,
  { name: "date", type: "date", label: "Date" },
  { name: "cover", type: "image", label: "Cover" },
  {
    name: "excerpt",
    type: "longtext",
    label: "Excerpt",
    help: "A sentence or two for lists and search engines.",
  },
  body,
];

/** What a new collection can start from. Names are what the collection is called at first. */
export const PRESETS: readonly CollectionPreset[] = [
  // Made together with its authors and tags: see blogSteps.
  { id: "blog", name: "Blog", singular: "Post", sort: "-date", page: true, fields: postFields },
  { id: "posts", name: "Posts", singular: "Post", sort: "-date", page: true, fields: postFields },
  {
    id: "people",
    name: "Team",
    singular: "Person",
    sort: "name",
    page: false,
    fields: [
      { name: "name", type: "text", label: "Name", required: true },
      { name: "role", type: "text", label: "Role" },
      { name: "photo", type: "image", label: "Photo" },
      { name: "bio", type: "longtext", label: "Bio" },
    ],
  },
  {
    id: "projects",
    name: "Projects",
    singular: "Project",
    page: true,
    fields: [
      title,
      { name: "client", type: "text", label: "Client" },
      { name: "cover", type: "image", label: "Cover" },
      { name: "summary", type: "longtext", label: "Summary" },
      { name: "link", type: "url", label: "Link" },
      body,
    ],
  },
  {
    id: "events",
    name: "Events",
    singular: "Event",
    sort: "start",
    page: true,
    fields: [
      title,
      { name: "start", type: "datetime", label: "Start" },
      { name: "place", type: "text", label: "Place" },
      { name: "summary", type: "longtext", label: "Summary" },
      { name: "link", type: "url", label: "Tickets" },
      body,
    ],
  },
  {
    id: "faq",
    name: "Questions",
    singular: "Question",
    page: false,
    fields: [
      { name: "question", type: "text", label: "Question", required: true },
      { name: "answer", type: "longtext", label: "Answer" },
    ],
  },
  { id: "blank", name: "", singular: "", page: false, fields: [title] },
];

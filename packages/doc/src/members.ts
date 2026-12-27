import type { Document, JsonValue, Node, Page } from "@pagestead/schema";
import { getRecord } from "./apply.ts";

/**
 * Members: visitors with an account on the site itself. Who they are is kept by the server
 * and never in the document. What is here is how the site treats them: which pages are only
 * for them, and who may join.
 *
 * Pages stay plain HTML. A form that posts to one of `MEMBER_ACTIONS` signs people in, and
 * the server finishes a page for whoever asks by these attributes:
 *
 *   data-show="members" | "visitors" | "group:Name"   only there for them
 *   data-member="name" | "email"                      its text is theirs
 *   data-member-message                               what went wrong with the form, or right
 */

export const ACCESS_META = "cms:access";
export const MEMBERS_SETTING = "members";
export const MEMBER_PATH = "/_member/";
export const MEMBER_ACTIONS = ["login", "join", "logout", "forgot", "profile"] as const;
export type MemberAction = (typeof MEMBER_ACTIONS)[number];

export const SHOW_ATTRIBUTE = "data-show";
export const MEMBER_ATTRIBUTE = "data-member";
export const MEMBER_MESSAGE_ATTRIBUTE = "data-member-message";

/** A name for some of the members: a plan, a team, a class. */
export const GROUP_NAME = /^[^\s:,"<>][^:,"<>]{0,39}$/;

/** Who a page is for. Undefined: everybody. */
export type Access = { group?: string };

export function pageAccess(page: Pick<Page, "meta">): Access | undefined {
  const value = getRecord(page.meta, ACCESS_META);
  if (value === undefined || value === "" || value === false || value === null) return undefined;
  if (typeof value === "string" && value.startsWith("group:")) return { group: value.slice(6) };
  // Whatever else somebody wrote there, they did not mean "everybody".
  return {};
}

export type Joining = "open" | "approve" | "closed";

export interface MemberSettings {
  join: Joining;
  groups: string[];
}

export function memberSettings(doc: Pick<Document, "site">): MemberSettings {
  const raw = getRecord(doc.site.site?.settings ?? {}, MEMBERS_SETTING);
  const value: Record<string, JsonValue> =
    typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
  const groups = Array.isArray(value.groups) ? value.groups : [];
  return {
    join: value.join === "approve" || value.join === "closed" ? value.join : "open",
    groups: [
      ...new Set(
        groups.filter((name): name is string => typeof name === "string" && GROUP_NAME.test(name)),
      ),
    ],
  };
}

/** What a form of the page does for members, if it does. */
export function memberAction(node: Pick<Node, "tag" | "props"> | undefined) {
  const action = node?.tag?.toLowerCase() === "form" ? node.props.action : undefined;
  if (typeof action !== "string" || !action.startsWith(MEMBER_PATH)) return undefined;
  return MEMBER_ACTIONS.find((name) => action === `${MEMBER_PATH}${name}`);
}

/** The site's own page to sign in, join or ask for a new password, when it has one. */
export function memberPage(doc: Document, action: MemberAction): string | undefined {
  for (const node of Object.values(doc.nodes)) {
    if (memberAction(node) !== action) continue;
    const page = getRecord(doc.pages, node.pageId);
    if (page && !page.path.includes("[") && !pageAccess(page)) return page.path;
  }
  return undefined;
}

import type { Document, JsonValue } from "@pagestead/schema";
import { getRecord } from "./apply.ts";

/**
 * The question about cookies. While it is on, what a page loads from other companies (their
 * scripts, their frames) and scripts somebody pasted wait until the visitor says yes. The
 * site's own parts set no cookies on visitors and do not wait.
 */
export const CONSENT_SETTING = "consent";
/** A script that has to run whatever the visitor answers. */
export const NECESSARY_ATTRIBUTE = "data-necessary";
/** A link with this address asks the question again. */
export const CONSENT_LINK = "#cookies";

export interface Consent {
  on: boolean;
  text: string;
  accept: string;
  refuse: string;
  /** The page that says more. */
  link: string;
  more: string;
}

export const CONSENT_DEFAULTS: Consent = {
  on: false,
  text: "This site uses cookies from other companies, for example to show videos or count visits. Is that all right?",
  accept: "Accept",
  refuse: "Refuse",
  link: "",
  more: "Read more",
};

export function siteConsent(doc: Pick<Document, "site">): Consent {
  const raw = getRecord(doc.site.site?.settings ?? {}, CONSENT_SETTING);
  const value: Record<string, JsonValue> =
    typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
  const text = (name: keyof Omit<Consent, "on">) => {
    const given = value[name];
    return typeof given === "string" && given.trim() ? given.trim() : CONSENT_DEFAULTS[name];
  };
  return {
    on: value.on === true,
    text: text("text"),
    accept: text("accept"),
    refuse: text("refuse"),
    link: text("link"),
    more: text("more"),
  };
}

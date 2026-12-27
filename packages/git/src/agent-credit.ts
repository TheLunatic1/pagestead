/**
 * Whether a saved version names the AI agents that worked on it.
 *
 * A site setting: `settings.agentCredit` in `cms.config.json`, changed like every other
 * setting with the `site.update` command. Off unless it says otherwise, so a commit
 * carries no `Co-authored-by:` line the site's owner did not ask for.
 */
export const AGENT_CREDIT_SETTING = "agentCredit";

export interface AgentCredit {
  enabled: boolean;
  /** The name on the line. Empty: each agent's own name. */
  name: string;
  /** The address on the line. Empty: each agent's own `<id>@agents.localhost`. */
  email: string;
}

export const NO_AGENT_CREDIT: AgentCredit = { enabled: false, name: "", email: "" };

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const BAD_NAME = /[<>\x00-\x1f\x7f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const BAD_EMAIL = /[<>\s\x00-\x1f\x7f]/;

/** Whether `name` can stand in a `Co-authored-by: name <email>` line. Empty is fine. */
export function isCreditName(name: string): boolean {
  return name.length <= 200 && !BAD_NAME.test(name);
}

/** Whether `email` can stand in a `Co-authored-by: name <email>` line. Empty is fine. */
export function isCreditEmail(email: string): boolean {
  return email.length <= 200 && !BAD_EMAIL.test(email);
}

/**
 * The setting as written in a site's settings, whatever is there. Anything that is not
 * exactly `enabled: true` is off, and a name or address that could not be written into a
 * commit counts as not given.
 */
export function readAgentCredit(settings: Readonly<Record<string, unknown>>): AgentCredit {
  const raw = Object.hasOwn(settings, AGENT_CREDIT_SETTING)
    ? settings[AGENT_CREDIT_SETTING]
    : undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return NO_AGENT_CREDIT;
  const { enabled, name, email } = raw as Record<string, unknown>;
  const text = (value: unknown, valid: (text: string) => boolean) => {
    const trimmed = typeof value === "string" ? value.trim() : "";
    return valid(trimmed) ? trimmed : "";
  };
  return {
    enabled: enabled === true,
    name: text(name, isCreditName),
    email: text(email, isCreditEmail),
  };
}

/**
 * The co-authors of a commit, given the agents that worked on it (`draftCommitMessage`).
 * None when the setting is off. A name or address in the setting replaces each agent's
 * own; agents that end up as the same line are named once.
 */
export function creditAgents(
  agents: readonly { name: string; email: string }[],
  credit: AgentCredit,
): { name: string; email: string }[] {
  if (!credit.enabled) return [];
  const seen = new Set<string>();
  const out: { name: string; email: string }[] = [];
  for (const agent of agents) {
    const who = { name: credit.name || agent.name, email: credit.email || agent.email };
    const line = `${who.name} <${who.email}>`;
    if (seen.has(line)) continue;
    seen.add(line);
    out.push(who);
  }
  return out;
}

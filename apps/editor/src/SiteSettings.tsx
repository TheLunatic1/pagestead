import type { JsonValue } from "@pagestead/schema";
import { Button, Dialog, Input } from "@pagestead/ui";
import type { ComponentType, ReactNode } from "react";
import { can } from "./access/access.ts";
import { AgentSettings, BriefSettings } from "./drafts/AgentSettings.tsx";
import { hasEngine } from "./engine.ts";
import { type MessageKey, t } from "./i18n.ts";
import { ConsentSettings } from "./languages/ConsentSettings.tsx";
import { WebhookSettings } from "./SiteHooks.tsx";
import { AddressSettings, HostingSettings, RedirectSettings } from "./SiteWeb.tsx";
import { dispatch, useDoc } from "./session.ts";
import { createStore, useSelector } from "./store.ts";

/**
 * Site settings: what belongs to the whole site and not to one page.
 *
 * Everything here is in the document (`site.name`, `site.settings`), so it is written
 * to `cms.config.json`, travels with the repo, and is undone like any other edit. A
 * control changes the site with one `site.update` command the moment it is committed;
 * the dialog has nothing of its own to save.
 *
 * To add settings: write a component that reads what it shows with `useSiteSetting` (or
 * `useDoc`) and writes with `setSiteSetting`, and add it to `SECTIONS` below.
 */

const state = createStore({ open: false });

export function openSiteSettings(): void {
  state.set({ open: true });
}

/** One key of the site's settings, as it is in the document right now. */
export function useSiteSetting(key: string): JsonValue | undefined {
  return useDoc((doc) => {
    const settings = doc.site.site?.settings;
    return settings && Object.hasOwn(settings, key) ? settings[key] : undefined;
  });
}

/** Set one key of the site's settings: one command, one undo step. */
export function setSiteSetting(key: string, value: JsonValue): void {
  dispatch("site.update", { set: { [key]: value } });
}

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <h3 className="settings-heading ui-micro">{title}</h3>
      {children}
    </section>
  );
}

// ---- General -----------------------------------------------------------------

function GeneralSettings() {
  const name = useDoc((doc) => doc.site.site?.name ?? "");
  return (
    <>
      <label className="ui-micro" htmlFor="settings-site-name">
        {t("settings.site.name")}
      </label>
      <Input
        id="settings-site-name"
        value={name}
        maxLength={200}
        onCommit={(next) => {
          if (next !== name) dispatch("site.update", { name: next });
        }}
        data-testid="settings-site-name"
      />
    </>
  );
}

// ---- Site icon ---------------------------------------------------------------

/** `settings.favicon`: the renderer links it from every published page. */
function FaviconSettings() {
  const raw = useSiteSetting("favicon");
  const icon = typeof raw === "string" ? raw : "";
  return (
    <>
      <label className="ui-micro" htmlFor="settings-favicon">
        {t("settings.favicon.label")}
      </label>
      <Input
        id="settings-favicon"
        mono
        value={icon}
        maxLength={500}
        placeholder="/favicon.svg"
        onCommit={(next) => {
          const value = next.trim();
          if (value === icon) return;
          if (value === "") dispatch("site.update", { unset: ["favicon"] });
          else setSiteSetting("favicon", value);
        }}
        data-testid="settings-favicon"
      />
      <p className="settings-hint">{t("settings.favicon.hint")}</p>
    </>
  );
}

// ---- Versions ------------------------------------------------------------------

/**
 * The same key and the same rules as the Engine, which reads the setting when it saves
 * a version (`@pagestead/git`, agent-credit.ts). That package runs Git and cannot be loaded in
 * a browser, so the three lines are repeated here.
 */
const AGENT_CREDIT_SETTING = "agentCredit";
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const BAD_NAME = /[<>\x00-\x1f\x7f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
const BAD_EMAIL = /[<>\s\x00-\x1f\x7f]/;

interface AgentCredit {
  enabled: boolean;
  name: string;
  email: string;
}

function readAgentCredit(raw: JsonValue | undefined): AgentCredit {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { enabled: false, name: "", email: "" };
  return {
    enabled: raw.enabled === true,
    name: typeof raw.name === "string" ? raw.name : "",
    email: typeof raw.email === "string" ? raw.email : "",
  };
}

function VersionSettings() {
  const credit = readAgentCredit(useSiteSetting(AGENT_CREDIT_SETTING));
  const write = (patch: Partial<AgentCredit>) =>
    setSiteSetting(AGENT_CREDIT_SETTING, { ...credit, ...patch });
  const nameBad = BAD_NAME.test(credit.name);
  const emailBad = BAD_EMAIL.test(credit.email);
  return (
    <>
      <label className="settings-check">
        <input
          type="checkbox"
          className="settings-checkbox"
          checked={credit.enabled}
          onChange={(event) => write({ enabled: event.target.checked })}
          data-testid="settings-agent-credit"
        />
        <span>{t("settings.agentCredit")}</span>
      </label>
      <p className="settings-hint">{t("settings.agentCredit.hint")}</p>
      <label className="ui-micro" htmlFor="settings-agent-name">
        {t("settings.agentCredit.name")}
      </label>
      <Input
        id="settings-agent-name"
        value={credit.name}
        disabled={!credit.enabled}
        invalid={nameBad}
        maxLength={200}
        placeholder={t("settings.agentCredit.name.placeholder")}
        onCommit={(next) => {
          const name = next.trim();
          if (name !== credit.name && !BAD_NAME.test(name)) write({ name });
        }}
        data-testid="settings-agent-name"
      />
      <label className="ui-micro" htmlFor="settings-agent-email">
        {t("settings.agentCredit.email")}
      </label>
      <Input
        id="settings-agent-email"
        mono
        value={credit.email}
        disabled={!credit.enabled}
        invalid={emailBad}
        maxLength={200}
        placeholder={t("settings.agentCredit.email.placeholder")}
        onCommit={(next) => {
          const email = next.trim();
          if (email !== credit.email && !BAD_EMAIL.test(email)) write({ email });
        }}
        data-testid="settings-agent-email"
      />
      {credit.enabled && (
        <code className="settings-preview" data-testid="settings-agent-preview">
          Co-authored-by: {credit.name || t("settings.agentCredit.name.placeholder")} &lt;
          {credit.email || t("settings.agentCredit.email.placeholder")}&gt;
        </code>
      )}
    </>
  );
}

// ---- The dialog ------------------------------------------------------------------

interface Section {
  id: string;
  title: MessageKey;
  Body: ComponentType;
  /** Left out when this says no. Default: always there. */
  shown?: () => boolean;
}

const SECTIONS: readonly Section[] = [
  { id: "general", title: "settings.general", Body: GeneralSettings },
  { id: "address", title: "settings.address", Body: AddressSettings },
  { id: "favicon", title: "settings.favicon", Body: FaviconSettings },
  { id: "redirects", title: "settings.redirects", Body: RedirectSettings },
  { id: "consent", title: "consent.title", Body: ConsentSettings },
  { id: "hosting", title: "settings.hosting", Body: HostingSettings },
  {
    id: "webhooks",
    title: "hooks.title",
    Body: WebhookSettings,
    shown: () => hasEngine() && can("admin"),
  },
  { id: "brief", title: "agents.brief", Body: BriefSettings },
  {
    id: "agents",
    title: "agents.title",
    Body: AgentSettings,
    shown: () => hasEngine() && can("admin"),
  },
  { id: "versions", title: "settings.versions", Body: VersionSettings },
];

export function SiteSettings() {
  const open = useSelector(state.subscribe, state.get, (s) => s.open);
  const close = () => state.set({ open: false });
  if (!open) return null;
  return (
    <Dialog
      open
      onClose={close}
      title={t("settings.title")}
      description={t("settings.description")}
      className="settings-dialog"
      data-testid="site-settings"
      footer={
        <Button variant="primary" size="sm" onClick={close} data-testid="settings-done">
          {t("settings.done")}
        </Button>
      }
    >
      <div className="settings-body ui-scroll">
        {SECTIONS.filter(({ shown }) => shown?.() ?? true).map(({ id, title, Body }) => (
          <SettingsSection key={id} title={t(title)}>
            <Body />
          </SettingsSection>
        ))}
      </div>
    </Dialog>
  );
}

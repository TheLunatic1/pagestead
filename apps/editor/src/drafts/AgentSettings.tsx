import { Button, IconButton, Input, Select } from "@pagestead/ui";
import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../engine.ts";
import { t } from "../i18n.ts";
import { setSiteSetting, useSiteSetting } from "../SiteSettings.tsx";
import { dispatch, notify } from "../session.ts";
import { attempt } from "./state.ts";

const ACCESS = ["drafts", "live", "read"] as const;
type Access = (typeof ACCESS)[number];

interface Agent {
  id: string;
  name: string;
  access: Access;
  lastUsed?: string;
}

/** `settings.brief`: goes with everything an agent is told about the site. */
export function BriefSettings() {
  const saved = useSiteSetting("brief");
  const brief = typeof saved === "string" ? saved : "";
  const [text, setText] = useState(brief);
  useEffect(() => setText(brief), [brief]);
  return (
    <>
      <textarea
        className="text-area ui-scroll"
        rows={4}
        maxLength={8000}
        aria-label={t("agents.brief")}
        placeholder={t("agents.brief.placeholder")}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          if (text === brief) return;
          if (text.trim() === "") dispatch("site.update", { unset: ["brief"] });
          else setSiteSetting("brief", text);
        }}
        data-testid="settings-brief"
      />
      <p className="settings-hint">{t("agents.brief.hint")}</p>
    </>
  );
}

function Setup({ label, text }: { label: string; text: string }) {
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => notify(t("agents.copied"), "success"),
      (error: unknown) => notify(String(error), "error"),
    );
  return (
    <div className="agent-setup">
      <span className="ui-micro">{label}</span>
      <Button size="sm" onClick={() => void copy()}>
        {t("agents.copy")}
      </Button>
      <pre className="ui-scroll">{text}</pre>
    </div>
  );
}

export function AgentSettings() {
  const [agents, setAgents] = useState<readonly Agent[]>([]);
  const [name, setName] = useState("");
  const [access, setAccess] = useState<Access>("drafts");
  const [made, setMade] = useState<{ name: string; secret: string } | null>(null);
  const load = async () => {
    const got = await attempt(() => api<{ agents: Agent[] }>("GET", "agents"));
    if (got) setAgents(got.agents);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when the section opens
  useEffect(() => {
    void load();
  }, []);

  const url = `${window.location.origin}/_mcp`;
  const server = { url, headers: { Authorization: `Bearer ${made?.secret}` } };
  return (
    <>
      <p className="settings-hint">{t("agents.hint")}</p>
      {agents.map((agent) => (
        <div key={agent.id} className="agent-row" data-testid="agent">
          <b>{agent.name}</b>
          <span className="settings-hint">
            {t(`agents.access.${agent.access}`)} ·{" "}
            {agent.lastUsed
              ? t("agents.used", { date: new Date(agent.lastUsed).toLocaleDateString() })
              : t("agents.unused")}
          </span>
          <IconButton
            label={t("agents.remove", { name: agent.name })}
            onClick={() => void attempt(() => api("DELETE", `agents/${agent.id}`)).then(load)}
          >
            <Trash2 size={13} />
          </IconButton>
        </div>
      ))}
      {made ? (
        <div className="agent-key" data-testid="agent-key">
          <b>{t("agents.key", { name: made.name })}</b>
          <p className="settings-hint">{t("agents.key.text")}</p>
          <Setup
            label={t("agents.key.terminal")}
            text={`claude mcp add --transport http my-site ${url} --header "Authorization: Bearer ${made.secret}"`}
          />
          <Setup
            label={t("agents.key.json")}
            text={JSON.stringify({ mcpServers: { "my-site": server } }, null, 2)}
          />
          <Button size="sm" variant="primary" onClick={() => setMade(null)}>
            {t("agents.done")}
          </Button>
        </div>
      ) : (
        <form
          className="agent-new"
          onSubmit={async (event) => {
            event.preventDefault();
            const got = await attempt(() =>
              api<{ agent: Agent; secret: string }>("POST", "agents", { name, access }),
            );
            if (!got) return;
            setMade({ name: got.agent.name, secret: got.secret });
            setName("");
            await load();
          }}
        >
          <Input
            value={name}
            maxLength={60}
            onChange={setName}
            placeholder={t("agents.name")}
            aria-label={t("agents.name")}
            data-testid="agent-name"
          />
          <Select
            size="sm"
            ariaLabel={t("agents.access")}
            value={access}
            onChange={(next) => setAccess(next as Access)}
            options={ACCESS.map((value) => ({ value, label: t(`agents.access.${value}`) }))}
          />
          <Button type="submit" size="sm" disabled={name.trim() === ""} data-testid="agent-add">
            {t("agents.add")}
          </Button>
        </form>
      )}
    </>
  );
}

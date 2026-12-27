import { Button, IconButton, Input } from "@pagestead/ui";
import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "./engine.ts";
import { t } from "./i18n.ts";
import { notify } from "./session.ts";

/** Webhooks are the server's and not the document's, so this section talks to the Engine. */

const EVENTS = ["content", "form", "member", "order", "version", "publish"] as const;
type HookEvent = (typeof EVENTS)[number];

interface Webhook {
  id: string;
  url: string;
  events: HookEvent[];
  secret: string;
  last?: { at: string; ok: boolean; status?: number; message?: string };
}

function lastCall({ last }: Webhook): string {
  if (!last) return t("hooks.never");
  const at = new Date(last.at).toLocaleString();
  if (last.ok) return t("hooks.ok", { at });
  const reason = last.message ?? t("hooks.status", { status: String(last.status) });
  return t("hooks.failed", { at, reason });
}

export function WebhookSettings() {
  const [hooks, setHooks] = useState<Webhook[]>([]);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<readonly HookEvent[]>(["content"]);
  const [busy, setBusy] = useState(false);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      setHooks((await api<{ webhooks: Webhook[] }>("GET", "webhooks")).webhooks);
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when the section opens
  useEffect(() => {
    void act(async () => {});
  }, []);

  const copy = (secret: string) =>
    navigator.clipboard.writeText(secret).then(
      () => notify(t("hooks.secret.copied")),
      (error: unknown) => notify(String(error), "error"),
    );

  return (
    <>
      <p className="settings-hint">{t("hooks.hint")}</p>
      {hooks.map((hook) => (
        <div key={hook.id} className="hook" data-testid="webhook">
          <code className="hook-url">{hook.url}</code>
          <IconButton
            label={t("hooks.remove", { url: hook.url })}
            disabled={busy}
            onClick={() => void act(() => api("DELETE", `webhooks/${hook.id}`))}
          >
            <Trash2 size={13} />
          </IconButton>
          <p className="settings-hint">
            {hook.events.map((event) => t(`hooks.event.${event}`)).join(" · ")}
            <br />
            <span data-testid="webhook-last">{lastCall(hook)}</span>
          </p>
          <div className="hook-actions">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void act(() => api("POST", `webhooks/${hook.id}/test`))}
            >
              {t("hooks.test")}
            </Button>
            <Button size="sm" onClick={() => void copy(hook.secret)}>
              {t("hooks.secret")}
            </Button>
          </div>
        </div>
      ))}
      <form
        className="hook-new"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await act(() => api("POST", "webhooks", { url, events }))) setUrl("");
        }}
      >
        {EVENTS.map((event) => (
          <label key={event} className="settings-check">
            <input
              type="checkbox"
              className="settings-checkbox"
              checked={events.includes(event)}
              onChange={({ target }) =>
                setEvents(EVENTS.filter((e) => (e === event ? target.checked : events.includes(e))))
              }
              data-testid={`webhook-event-${event}`}
            />
            <span>{t(`hooks.event.${event}`)}</span>
          </label>
        ))}
        <div className="hook-address">
          <Input
            mono
            aria-label={t("hooks.url")}
            placeholder="https://example.com/hook"
            value={url}
            maxLength={2000}
            onChange={setUrl}
            data-testid="webhook-url"
          />
          <Button
            type="submit"
            size="sm"
            disabled={busy || !url.trim() || events.length === 0}
            data-testid="webhook-add"
          >
            {t("hooks.add")}
          </Button>
        </div>
      </form>
    </>
  );
}

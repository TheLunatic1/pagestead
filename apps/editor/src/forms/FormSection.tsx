import { type FormSettings as Settings, siteForm } from "@pagestead/doc";
import { Button, Input, Select } from "@pagestead/ui";
import { useCallback } from "react";
import { useCan } from "../access/access.ts";
import { hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { Section } from "../inspector/rows.tsx";
import { dispatch, useDoc } from "../session.ts";
import { openMessages, useFreshForms, useInbox } from "./state.ts";
import "./forms.css";

/** What happens with what visitors send: for a selected form of the site, else nothing. */
export function FormSection({ id }: { id: string }) {
  const text = useDoc(
    useCallback((doc) => JSON.stringify(siteForm(doc, id)?.settings ?? null), [id]),
  );
  return text === "null" ? null : <FormSettings id={id} settings={JSON.parse(text)} />;
}

function FormSettings({ id, settings }: { id: string; settings: Settings }) {
  // Whether the server can send email is known once the forms were asked for.
  useFreshForms();
  const pages = JSON.parse(
    useDoc((doc) =>
      JSON.stringify(
        Object.values(doc.pages)
          .filter((page) => !page.path.includes("["))
          .map(({ path, title }) => ({ value: path, label: title || path })),
      ),
    ),
  ) as { value: string; label: string }[];
  const mail = useInbox((s) => s.mail);
  const read = useCan("content.write");
  const set = (change: Record<string, unknown>) => dispatch("form.update", { id, ...change });
  const { name = "", success = "", message = "" } = settings;
  const notify = (settings.notify ?? []).join(", ");
  return (
    <Section name="form" title={t("forms.section")}>
      <div className="form-section" data-testid="form-section">
        <p className="insp-note">{t("forms.section.text")}</p>
        <span className="ui-micro">{t("forms.name")}</span>
        <Input
          aria-label={t("forms.name")}
          value={name}
          onCommit={(next) => next.trim() !== name && set({ name: next.trim() || null })}
          data-testid="form-name"
        />
        <span className="ui-micro">{t("forms.notify")}</span>
        <Input
          aria-label={t("forms.notify")}
          placeholder={t("forms.notify.placeholder")}
          value={notify}
          onCommit={(next) => {
            const list = next.split(/[\s,;]+/).filter(Boolean);
            if (list.join(", ") !== notify) set({ notify: list.length > 0 ? list : null });
          }}
          data-testid="form-notify"
        />
        {notify !== "" && (
          <>
            {hasEngine() && !mail && <p className="insp-note">{t("forms.noMail")}</p>}
            <p className="insp-note">{t("forms.notify.hint")}</p>
          </>
        )}
        <label className="shell-check" title={t("forms.newsletter.hint")}>
          <input
            type="checkbox"
            className="shell-checkbox"
            checked={settings.newsletter === true}
            onChange={(event) => set({ newsletter: event.target.checked })}
            data-testid="form-newsletter"
          />
          <span>{t("forms.newsletter")}</span>
        </label>
        <span className="ui-micro">{t("forms.success")}</span>
        <Select
          ariaLabel={t("forms.success")}
          size="sm"
          value={success}
          options={[
            { value: "", label: t("forms.success.plain") },
            ...(success === "" || pages.some((page) => page.value === success)
              ? []
              : [{ value: success, label: success }]),
            ...pages,
          ]}
          onChange={(next) => set({ success: next || null })}
          data-testid="form-success"
        />
        {success === "" && (
          <>
            <span className="ui-micro">{t("forms.message")}</span>
            <Input
              aria-label={t("forms.message")}
              placeholder={t("forms.message.placeholder")}
              value={message}
              onCommit={(next) => next.trim() !== message && set({ message: next.trim() || null })}
              data-testid="form-message"
            />
          </>
        )}
        {read && (
          <Button size="sm" onClick={() => openMessages(id)} data-testid="form-messages">
            {t("forms.open")}
          </Button>
        )}
      </div>
    </Section>
  );
}

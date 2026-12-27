import { CONSENT_SETTING, siteConsent } from "@pagestead/doc";
import { t } from "../i18n.ts";
import { useDoc } from "../session.ts";
import { Field } from "./Field.tsx";
import "./languages.css";
import { setSiteSetting } from "../SiteSettings.tsx";

/** `settings.consent`: whether and how visitors are asked about cookies. */
export function ConsentSettings() {
  const consent = siteConsent({ site: useDoc((doc) => doc.site) });
  const set = (change: Partial<typeof consent>) =>
    setSiteSetting(CONSENT_SETTING, { ...consent, ...change });
  return (
    <>
      <label className="shell-check">
        <input
          type="checkbox"
          checked={consent.on}
          onChange={(event) => set({ on: event.target.checked })}
          data-testid="consent-on"
        />
        <span>{t("consent.on")}</span>
      </label>
      <p className="insp-note">{t("consent.hint")}</p>
      {consent.on &&
        (["text", "accept", "refuse", "link"] as const).map((name) => (
          <div key={name} className="consent-field">
            <span className="ui-micro">{t(`consent.${name}`)}</span>
            <Field
              label={t(`consent.${name}`)}
              value={consent[name]}
              onCommit={(value) => set({ [name]: value })}
              data-testid={`consent-${name}`}
            />
          </div>
        ))}
    </>
  );
}

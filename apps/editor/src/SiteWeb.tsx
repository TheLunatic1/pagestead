import {
  FORMS_URL_SETTING,
  formsUrl,
  HIDDEN_SETTING,
  type Redirect,
  redirectProblem,
  STATIC_BRANCH_SETTING,
  siteFeeds,
  siteForms,
  siteRedirects,
  siteUrl,
  staticBranch,
  staticBranchName,
} from "@pagestead/doc";
import { Button, IconButton, Input } from "@pagestead/ui";
import { ArrowRight, Trash2 } from "lucide-react";
import { useState } from "react";
import { t } from "./i18n.ts";
import { dispatch, notify, useDoc } from "./session.ts";

/** Sections of the Site settings dialog about the site on the web: its address and what leads to it. */

export function AddressSettings() {
  const url = useDoc((doc) => siteUrl(doc) ?? "");
  const hidden = useDoc((doc) => doc.site.site?.settings[HIDDEN_SETTING] === true);
  const forms = useDoc((doc) => siteForms(doc).length > 0);
  const formsAt = useDoc(formsUrl);
  const feeds = useDoc((doc) =>
    siteFeeds(doc)
      .map(({ path }) => path)
      .join(", "),
  );
  return (
    <>
      <label className="ui-micro" htmlFor="settings-url">
        {t("settings.url")}
      </label>
      <Input
        id="settings-url"
        mono
        value={url}
        maxLength={300}
        placeholder="https://example.com"
        onCommit={(next) => {
          const value = next.trim();
          // "example.com" is what people type, and there is one thing it can mean.
          const full = value === "" || /^https?:\/\//i.test(value) ? value : `https://${value}`;
          if (full.replace(/\/+$/, "") !== url) dispatch("site.setUrl", { url: full || null });
        }}
        data-testid="settings-url"
      />
      <p className="settings-hint">{t("settings.url.hint")}</p>
      <label className="settings-check">
        <input
          type="checkbox"
          className="settings-checkbox"
          checked={hidden}
          onChange={(event) =>
            dispatch(
              "site.update",
              event.target.checked
                ? { set: { [HIDDEN_SETTING]: true } }
                : { unset: [HIDDEN_SETTING] },
            )
          }
          data-testid="settings-hidden"
        />
        <span>{t("settings.hidden")}</span>
      </label>
      <p className="settings-hint">{t("settings.hidden.hint")}</p>
      {forms && (
        <>
          <label className="ui-micro" htmlFor="settings-forms-url">
            {t("forms.url")}
          </label>
          <Input
            id="settings-forms-url"
            mono
            value={formsAt}
            maxLength={300}
            placeholder="https://studio.example.com"
            onCommit={(next) => {
              const value = next.trim().replace(/\/+$/, "");
              if (value === formsAt) return;
              dispatch(
                "site.update",
                value === ""
                  ? { unset: [FORMS_URL_SETTING] }
                  : { set: { [FORMS_URL_SETTING]: value } },
              );
            }}
            data-testid="settings-forms-url"
          />
          <p className="settings-hint">{t("forms.url.hint")}</p>
        </>
      )}
      {feeds && (
        <p className="settings-hint" data-testid="settings-feeds">
          {t("settings.feeds", { feeds })}
        </p>
      )}
    </>
  );
}

/** The finished site on a branch of its own, for hosts that only serve files. */
export function HostingSettings() {
  const branch = useDoc((doc) => staticBranch(doc) ?? "");
  const set = (next: string) =>
    dispatch(
      "site.update",
      next === "" ? { unset: [STATIC_BRANCH_SETTING] } : { set: { [STATIC_BRANCH_SETTING]: next } },
    );
  return (
    <>
      <label className="settings-check">
        <input
          type="checkbox"
          className="settings-checkbox"
          checked={branch !== ""}
          onChange={(event) => set(event.target.checked ? "published" : "")}
          data-testid="settings-static"
        />
        <span>{t("settings.static")}</span>
      </label>
      <p className="settings-hint">{t("settings.static.hint")}</p>
      {branch !== "" && (
        <>
          <label className="ui-micro" htmlFor="settings-static-branch">
            {t("settings.static.branch")}
          </label>
          <Input
            id="settings-static-branch"
            mono
            value={branch}
            maxLength={100}
            onCommit={(next) => {
              const value = next.trim();
              if (value === branch) return;
              if (staticBranchName(value)) set(value);
              else notify(t("settings.static.bad"), "error");
            }}
            data-testid="settings-static-branch"
          />
          <p className="settings-hint">{t("settings.static.steps", { branch })}</p>
        </>
      )}
    </>
  );
}

function RedirectRow({ redirect }: { redirect: Redirect }) {
  const { from, to, temporary = false } = redirect;
  const change = (next: Partial<Redirect>) =>
    dispatch("redirect.set", { from, to, temporary, ...next, replace: from });
  return (
    <li className="redirect-row" data-testid="redirect-row">
      <Input
        mono
        aria-label={t("settings.redirects.from")}
        value={from}
        onCommit={(next) => next.trim() !== from && change({ from: next })}
      />
      <ArrowRight size={13} aria-hidden="true" />
      <Input
        mono
        aria-label={t("settings.redirects.to")}
        value={to}
        onCommit={(next) => next.trim() !== to && change({ to: next })}
      />
      <label className="redirect-temporary" title={t("settings.redirects.temporary.hint")}>
        <input
          type="checkbox"
          className="settings-checkbox"
          checked={temporary}
          onChange={(event) => change({ temporary: event.target.checked })}
        />
        {t("settings.redirects.temporary")}
      </label>
      <IconButton
        label={t("settings.redirects.remove", { from })}
        onClick={() => dispatch("redirect.remove", { from })}
      >
        <Trash2 size={13} />
      </IconButton>
    </li>
  );
}

export function RedirectSettings() {
  const redirects = JSON.parse(useDoc((doc) => JSON.stringify(siteRedirects(doc)))) as Redirect[];
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const problem =
    from.trim() && to.trim()
      ? redirectProblem({ from: from.trim().replace(/(.)\/+$/, "$1"), to: to.trim() })
      : undefined;
  return (
    <>
      <p className="settings-hint">{t("settings.redirects.hint")}</p>
      {redirects.length > 0 && (
        <ul className="redirect-list">
          {redirects.map((redirect) => (
            <RedirectRow key={redirect.from} redirect={redirect} />
          ))}
        </ul>
      )}
      <form
        className="redirect-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (dispatch("redirect.set", { from, to }) === undefined) return;
          setFrom("");
          setTo("");
        }}
      >
        <Input
          mono
          aria-label={t("settings.redirects.from")}
          placeholder="/old-page"
          value={from}
          onChange={setFrom}
          data-testid="redirect-from"
        />
        <ArrowRight size={13} aria-hidden="true" />
        <Input
          mono
          aria-label={t("settings.redirects.to")}
          placeholder="/new-page"
          value={to}
          onChange={setTo}
          data-testid="redirect-to"
        />
        <Button
          type="submit"
          size="sm"
          disabled={!from.trim() || !to.trim() || problem !== undefined}
          data-testid="redirect-add"
        >
          {t("settings.redirects.add")}
        </Button>
      </form>
      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

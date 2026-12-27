import {
  type Automation,
  type AutomationStep,
  type AutomationTrigger,
  siteAutomations,
  siteForms,
} from "@pagestead/doc";
import { Button, Dialog, IconButton, Input, Select } from "@pagestead/ui";
import { ArrowLeft, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAccess } from "../access/access.ts";
import { api, errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { useMemberSettings } from "../members/state.ts";
import { dispatch, notify, useDoc } from "../session.ts";
import type { outreachMessages } from "./messages.ts";
import { closeOutreach } from "./state.ts";
import "./outreach.css";

type Key = keyof typeof outreachMessages;
const option = <V extends string>(prefix: string, values: readonly V[]) =>
  values.map((value) => ({ value, label: t(`${prefix}${value}` as Key) }));

interface Run {
  id: string;
  automation: string;
  name: string;
  at: string;
  ok: boolean | null;
  message: string;
}

const DAY = 60 * 24;
const SCHEDULES = {
  hour: "0 * * * *",
  day: "0 8 * * *",
  week: "0 8 * * 1",
  month: "0 8 1 * *",
} as const;

const recipe = (name: Key, when: AutomationTrigger, steps: AutomationStep[]): Automation => ({
  id: crypto.randomUUID().slice(0, 8),
  name: t(name),
  on: true,
  when,
  steps,
});
/** Things people set up most, to be changed from there. */
const RECIPES: Record<string, (me: string) => Automation> = {
  answer: () =>
    recipe("auto.recipe.answer", { type: "form" }, [
      {
        do: "email",
        to: "{email}",
        subject: "Thank you for writing",
        text: "Hello {name},\n\nthank you for your message. We will answer soon.\n\n{site}",
      },
    ]),
  welcome: () =>
    recipe("auto.recipe.welcome", { type: "member", change: "joined" }, [
      {
        do: "email",
        to: "{email}",
        subject: "Welcome to {site}",
        text: "Hello {name},\n\nit is good to have you here.",
      },
    ]),
  follow: () =>
    recipe("auto.recipe.follow", { type: "form" }, [
      { do: "wait", minutes: 3 * DAY },
      {
        do: "email",
        to: "{email}",
        subject: "Is there anything else?",
        text: "Hello {name},\n\ndid you get what you were looking for? Just answer this email.",
      },
    ]),
  tell: (me) =>
    recipe("auto.recipe.tell", { type: "content", change: "published" }, [
      { do: "email", to: me, subject: "Published: {title}", text: "{title} is on the site now." },
    ]),
  weekly: (me) =>
    recipe("auto.recipe.weekly", { type: "schedule", at: SCHEDULES.week }, [
      { do: "email", to: me, subject: "A new week for {site}", text: "What is new this week?" },
    ]),
  blank: () =>
    recipe("auto.new", { type: "form" }, [{ do: "email", to: "", subject: "", text: "" }]),
};

const EMPTY_STEP: Record<AutomationStep["do"], () => AutomationStep> = {
  email: () => ({ do: "email", to: "{email}", subject: "", text: "" }),
  newsletter: () => ({ do: "newsletter" }),
  group: () => ({ do: "group", group: "" }),
  entry: () => ({ do: "entry", collection: "", values: {} }),
  call: () => ({ do: "call", url: "https://" }),
  wait: () => ({ do: "wait", minutes: DAY }),
};
const STEPS = Object.keys(EMPTY_STEP) as AutomationStep["do"][];

function useSite() {
  return JSON.parse(
    useDoc((doc) =>
      JSON.stringify({
        forms: siteForms(doc).map(({ id, name, fields }) => ({
          id,
          name,
          fields: fields.map((field) => field.label),
        })),
        collections: Object.values(doc.collections).map(({ id, name, fields }) => ({
          id,
          name,
          fields: fields.map((field) => ({ name: field.name, label: field.label ?? field.name })),
        })),
      }),
    ),
  ) as {
    forms: { id: string; name: string; fields: string[] }[];
    collections: { id: string; name: string; fields: { name: string; label: string }[] }[];
  };
}

/** The names a text can use, for what sets the automation off. */
function known(when: AutomationTrigger, site: ReturnType<typeof useSite>): string[] {
  if (when.type === "form") {
    const forms = when.form ? site.forms.filter(({ id }) => id === when.form) : site.forms;
    return [
      ...new Set(["email", ...forms.flatMap(({ fields }) => fields), "form", "page", "site"]),
    ];
  }
  if (when.type === "member") return ["name", "email", "site"];
  if (when.type === "content") {
    const fields = site.collections.find(({ id }) => id === when.collection)?.fields ?? [];
    return [...new Set(["title", "slug", ...fields.map(({ name }) => name), "collection", "site"])];
  }
  if (when.type === "order") return ["number", "name", "email", "total", "items", "site"];
  return ["date", "time", "site"];
}

function When({ when, set }: { when: AutomationTrigger; set(next: AutomationTrigger): void }) {
  const site = useSite();
  const preset =
    when.type === "schedule"
      ? (Object.entries(SCHEDULES).find(([, at]) => at === when.at)?.[0] ?? "own")
      : "";
  return (
    <div className="out-line">
      <Select
        ariaLabel={t("auto.when")}
        value={when.type}
        options={option("auto.when.", ["form", "member", "content", "order", "schedule"])}
        onChange={(type) =>
          set(
            type === "member"
              ? { type, change: "joined" }
              : type === "content"
                ? { type, change: "published" }
                : type === "schedule"
                  ? { type, at: SCHEDULES.day }
                  : type === "order"
                    ? { type }
                    : { type: "form" },
          )
        }
        data-testid="auto-when"
      />
      {when.type === "form" && (
        <Select
          ariaLabel={t("auto.when.form")}
          value={when.form ?? ""}
          options={[
            { value: "", label: t("auto.form.any") },
            ...site.forms.map(({ id, name }) => ({ value: id, label: name })),
          ]}
          onChange={(form) => set(form ? { type: "form", form } : { type: "form" })}
        />
      )}
      {when.type === "member" && (
        <Select
          ariaLabel={t("auto.when.member")}
          value={when.change}
          options={option("auto.change.", ["joined", "approved"])}
          onChange={(change) => set({ type: "member", change: change as "joined" })}
        />
      )}
      {when.type === "content" && (
        <>
          <Select
            ariaLabel={t("auto.when.content")}
            value={when.change}
            options={option("auto.change.", ["published", "updated", "unpublished", "removed"])}
            onChange={(change) => set({ ...when, change: change as "published" })}
          />
          <Select
            ariaLabel={t("auto.collection.any")}
            value={when.collection ?? ""}
            options={[
              { value: "", label: t("auto.collection.any") },
              ...site.collections.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            onChange={(collection) => {
              const { collection: _old, ...rest } = when;
              set(collection ? { ...rest, collection } : rest);
            }}
          />
        </>
      )}
      {when.type === "schedule" && (
        <>
          <Select
            ariaLabel={t("auto.when.schedule")}
            value={preset}
            options={option("auto.schedule.", ["hour", "day", "week", "month", "own"])}
            onChange={(next) =>
              set({
                type: "schedule",
                at: next === "own" ? "30 8 * * 1-5" : SCHEDULES[next as keyof typeof SCHEDULES],
              })
            }
          />
          {preset === "own" && (
            <Input
              mono
              aria-label={t("auto.schedule.hint")}
              title={t("auto.schedule.hint")}
              value={when.at}
              onChange={(at) => set({ type: "schedule", at })}
            />
          )}
        </>
      )}
    </div>
  );
}

const UNITS = { minutes: 1, hours: 60, days: DAY } as const;

function Wait({ minutes, set }: { minutes: number; set(minutes: number): void }) {
  const [unit, setUnit] = useState<keyof typeof UNITS>(
    minutes % DAY === 0 ? "days" : minutes % 60 === 0 ? "hours" : "minutes",
  );
  return (
    <div className="out-line">
      <Input
        type="number"
        min={1}
        aria-label={t("auto.step.wait")}
        value={String(minutes / UNITS[unit])}
        onChange={(text) => {
          const count = Math.round(Number(text) * UNITS[unit]);
          if (count >= 1) set(Math.min(count, 60 * DAY));
        }}
      />
      <Select
        ariaLabel={t("auto.step.wait")}
        value={unit}
        options={option("auto.wait.", ["minutes", "hours", "days"])}
        onChange={(next) => {
          const count = minutes / UNITS[unit];
          setUnit(next as typeof unit);
          set(Math.min(Math.max(1, Math.round(count * UNITS[next as typeof unit])), 60 * DAY));
        }}
      />
    </div>
  );
}

function Step({ step, set }: { step: AutomationStep; set(next: AutomationStep): void }) {
  const { collections } = useSite();
  const { groups } = useMemberSettings();
  if (step.do === "email")
    return (
      <>
        <Input
          prefix={t("auto.to")}
          aria-label={t("auto.to")}
          value={step.to}
          onChange={(to) => set({ ...step, to })}
          data-testid="auto-to"
        />
        <Input
          prefix={t("auto.subject")}
          aria-label={t("auto.subject")}
          value={step.subject}
          onChange={(subject) => set({ ...step, subject })}
          data-testid="auto-subject"
        />
        <textarea
          className="ui-input"
          aria-label={t("auto.message")}
          rows={5}
          value={step.text}
          onChange={(event) => set({ ...step, text: event.target.value })}
        />
      </>
    );
  if (step.do === "newsletter")
    return <p className="insp-note">{t("auto.step.newsletter.hint", { email: "{email}" })}</p>;
  if (step.do === "wait")
    return <Wait minutes={step.minutes} set={(minutes) => set({ ...step, minutes })} />;
  if (step.do === "group")
    return (
      <Select
        ariaLabel={t("auto.step.group")}
        value={step.group}
        options={groups.map((value) => ({ value, label: value }))}
        onChange={(group) => set({ ...step, group })}
      />
    );
  if (step.do === "call")
    return (
      <>
        <Input
          mono
          aria-label={t("auto.step.call")}
          value={step.url}
          onChange={(url) => set({ ...step, url })}
        />
        <p className="insp-note">{t("auto.step.call.hint")}</p>
      </>
    );
  const fields = collections.find(({ id }) => id === step.collection)?.fields ?? [];
  return (
    <>
      <Select
        ariaLabel={t("auto.step.entry")}
        value={step.collection}
        options={collections.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={(collection) => set({ ...step, collection, values: {} })}
      />
      {fields.map(({ name, label }) => (
        <Input
          key={name}
          prefix={label}
          aria-label={label}
          value={step.values[name] ?? ""}
          onChange={(value) => set({ ...step, values: { ...step.values, [name]: value } })}
        />
      ))}
      <label className="shell-check">
        <input
          type="checkbox"
          className="shell-checkbox"
          checked={step.publish === true}
          onChange={(event) => set({ ...step, publish: event.target.checked })}
        />
        <span>{t("auto.step.entry.publish")}</span>
      </label>
    </>
  );
}

function Editor(props: { automation: Automation; isNew: boolean; back(): void }) {
  const { isNew, back } = props;
  const [automation, setAutomation] = useState(props.automation);
  const site = useSite();
  const { when, only, steps } = automation;
  const set = (change: Partial<Automation>) => setAutomation((old) => ({ ...old, ...change }));
  const names = known(when, site);
  return (
    <form
      className="out-editor ui-scroll"
      onSubmit={(event) => {
        event.preventDefault();
        if (dispatch("automation.set", { automation }) !== undefined) back();
      }}
    >
      <div className="out-bar">
        <Button size="sm" variant="ghost" onClick={back}>
          <ArrowLeft size={12} /> {t("auto.open")}
        </Button>
        <span className="topbar-spacer" />
        {!isNew && (
          <IconButton
            label={t("auto.delete")}
            onClick={() => {
              dispatch("automation.remove", { id: automation.id });
              back();
            }}
          >
            <Trash2 size={14} />
          </IconButton>
        )}
        <Button type="submit" size="sm" variant="primary" data-testid="auto-save">
          {t("auto.save")}
        </Button>
      </div>
      <Input
        aria-label={t("auto.name")}
        value={automation.name}
        onChange={(name) => set({ name })}
        data-testid="auto-name"
      />
      <h3 className="ui-micro">{t("auto.when")}</h3>
      <When when={when} set={(next) => set({ when: next })} />
      {only ? (
        <div className="out-line">
          <span>{t("auto.only")}</span>
          <Select
            ariaLabel={t("auto.only.field")}
            value={only.field}
            options={[...new Set([...names, only.field])].map((value) => ({ value, label: value }))}
            onChange={(field) => set({ only: { ...only, field } })}
          />
          <Select
            ariaLabel={t("auto.only")}
            value={only.is}
            options={option("auto.only.", ["is", "not", "has"])}
            onChange={(is) => set({ only: { ...only, is: is as "is" } })}
          />
          <Input
            aria-label={t("auto.only.value")}
            value={only.value}
            onChange={(value) => set({ only: { ...only, value } })}
          />
          <IconButton
            size="sm"
            label={t("auto.remove")}
            onClick={() => setAutomation(({ only: _gone, ...rest }) => rest)}
          >
            <Trash2 size={13} />
          </IconButton>
        </div>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => set({ only: { field: names[0]!, is: "has", value: "" } })}
        >
          <Plus size={12} /> {t("auto.only.add")}
        </Button>
      )}
      <h3 className="ui-micro">{t("auto.then")}</h3>
      <ol className="out-steps">
        {steps.map((step, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: steps have no name of their own, and their order is what is edited
          <li key={`${i}-${step.do}`}>
            <header>
              <strong>{t(`auto.step.${step.do}`)}</strong>
              {i > 0 && (
                <IconButton
                  size="sm"
                  label={t("auto.up")}
                  onClick={() => set({ steps: steps.with(i - 1, step).with(i, steps[i - 1]!) })}
                >
                  <ArrowUp size={13} />
                </IconButton>
              )}
              {steps.length > 1 && (
                <IconButton
                  size="sm"
                  label={t("auto.remove")}
                  onClick={() => set({ steps: steps.filter((_, at) => at !== i) })}
                >
                  <Trash2 size={13} />
                </IconButton>
              )}
            </header>
            <Step step={step} set={(next) => set({ steps: steps.with(i, next) })} />
          </li>
        ))}
      </ol>
      <div className="out-chips">
        {STEPS.map((kind) => (
          <Button
            key={kind}
            size="sm"
            onClick={() => set({ steps: [...steps, EMPTY_STEP[kind]()] })}
          >
            <Plus size={12} /> {t(`auto.step.${kind}`)}
          </Button>
        ))}
      </div>
      <p className="insp-note">
        {t("auto.known")} {names.map((name) => `{${name}}`).join(" ")}
      </p>
    </form>
  );
}

export function AutomationsDialog() {
  const list = JSON.parse(useDoc((doc) => JSON.stringify(siteAutomations(doc)))) as Automation[];
  const me = useAccess((s) => s.person?.email ?? "");
  const [chosen, setChosen] = useState<{ automation: Automation; isNew: boolean } | null>(null);
  const [state, setState] = useState<{ on: boolean; runs: Run[] }>({ on: true, runs: [] });
  const load = useCallback(() => {
    if (hasEngine())
      void api<typeof state>("GET", "automations").then(setState, (error) =>
        notify(errorText(error), "error"),
      );
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);
  return (
    <Dialog
      open
      onClose={closeOutreach}
      className="out-dialog"
      title={t("auto.open")}
      description={t("auto.text")}
      data-testid="automations-dialog"
    >
      {chosen ? (
        <Editor {...chosen} back={() => setChosen(null)} />
      ) : (
        <div className="out-body ui-scroll">
          {!state.on && <p className="insp-note">{t("auto.off")}</p>}
          <ul className="out-list">
            {list.map((automation) => (
              <li key={automation.id} data-testid="automation">
                <button type="button" onClick={() => setChosen({ automation, isNew: false })}>
                  <strong>{automation.name}</strong>
                  <small>
                    {t(`auto.when.${automation.when.type}`)} →{" "}
                    {automation.steps.map((step) => t(`auto.step.${step.do}`)).join(", ")}
                  </small>
                </button>
                <label className="shell-check">
                  <input
                    type="checkbox"
                    className="shell-checkbox"
                    checked={automation.on}
                    onChange={(event) =>
                      dispatch("automation.set", {
                        automation: { ...automation, on: event.target.checked },
                      })
                    }
                  />
                  <span>{t("auto.on")}</span>
                </label>
              </li>
            ))}
          </ul>
          <h3 className="ui-micro">{t("auto.recipes")}</h3>
          <div className="out-recipes">
            {Object.entries(RECIPES).map(([name, make]) => (
              <button
                key={name}
                type="button"
                onClick={() => setChosen({ automation: make(me), isNew: true })}
                data-testid={`auto-recipe-${name}`}
              >
                {t(`auto.recipe.${name}` as Key)}
              </button>
            ))}
          </div>
          {state.on && (
            <>
              <h3 className="ui-micro">{t("auto.runs")}</h3>
              {state.runs.length === 0 && <p className="insp-note">{t("auto.runs.none")}</p>}
              <ul className="out-list">
                {state.runs.slice(0, 20).map((run) => (
                  <li key={run.id}>
                    <span>
                      <strong>{run.name}</strong>
                      <small>{new Date(run.at).toLocaleString()}</small>
                    </span>
                    <small data-bad={run.ok === false || undefined}>
                      {run.ok === null
                        ? t("auto.run.open")
                        : run.ok
                          ? t("auto.run.ok")
                          : run.message}
                    </small>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}

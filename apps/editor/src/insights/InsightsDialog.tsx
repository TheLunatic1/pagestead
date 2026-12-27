import { Button, Dialog, Select, Tabs } from "@pagestead/ui";
import { CircleAlert, CircleCheck, Lightbulb, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { askAi } from "../App.tsx";
import { useCan } from "../access/access.ts";
import { ai } from "../ai/state.ts";
import { api, errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { dispatch, notify, ui, useDoc } from "../session.ts";
import type { insightMessages } from "./messages.ts";
import { type InsightTab, insights, useInsights } from "./state.ts";
import "./insights.css";

interface Count {
  name: string;
  count: number;
}
interface Stats {
  on: true;
  days: { day: string; visitors: number; views: number }[];
  pages: Count[];
  sources: Count[];
  devices: Count[];
  missing: Count[];
  forms: Count[];
}
interface Issue {
  code: string;
  level: "problem" | "advice";
  pageId?: string;
  path?: string;
  detail?: string;
}

const RANGES = ["7", "30", "90", "365"];
const number = (value: number) => value.toLocaleString();
const dayName = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** The next round number, so that the line at the top says something. */
function ceiling(most: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(most, 1)));
  const step = [1, 2, 4, 5, 10].find((each) => each * power >= most) ?? 10;
  return Math.max(4, step * power);
}

function Chart({ days }: { days: Stats["days"] }) {
  const [at, setAt] = useState<number | null>(null);
  const top = ceiling(Math.max(...days.map(({ visitors }) => visitors)));
  const shown = at === null ? undefined : days[at];
  return (
    <figure className="ins-chart" data-testid="insights-chart">
      <figcaption className="ui-micro">{t("insights.chart")}</figcaption>
      <div className="ins-plot">
        <div className="ins-scale" aria-hidden="true">
          <span>{number(top)}</span>
          <span>{number(top / 2)}</span>
          <span>0</span>
        </div>
        <div
          className="ins-canvas"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const index = Math.floor(((event.clientX - box.left) / box.width) * days.length);
            setAt(Math.max(0, Math.min(days.length - 1, index)));
          }}
          onPointerLeave={() => setAt(null)}
        >
          <div className="ins-bars" aria-hidden="true">
            {days.map(({ day, visitors }, i) => (
              <span key={day} data-over={i === at || undefined}>
                {visitors > 0 && (
                  <i className="ins-bar" style={{ height: `${(visitors / top) * 100}%` }} />
                )}
              </span>
            ))}
          </div>
          {shown && at !== null && (
            <div
              className="ins-tip"
              style={{ left: `${Math.min(86, Math.max(14, ((at + 0.5) / days.length) * 100))}%` }}
            >
              <strong>{number(shown.visitors)}</strong> {t("insights.visitors")}
              <br />
              <span>
                {dayName(shown.day)} · {number(shown.views)} {t("insights.views")}
              </span>
            </div>
          )}
        </div>
        <div className="ins-days" aria-hidden="true">
          <span>{dayName(days[0]!.day)}</span>
          <span>{dayName(days.at(-1)!.day)}</span>
        </div>
      </div>
      <table className="ins-hidden">
        <thead>
          <tr>
            <th>{t("insights.day")}</th>
            <th>{t("insights.visitors")}</th>
            <th>{t("insights.views")}</th>
          </tr>
        </thead>
        <tbody>
          {days.map(({ day, visitors, views }) => (
            <tr key={day}>
              <td>{dayName(day)}</td>
              <td>{visitors}</td>
              <td>{views}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function List(props: { title: string; items: Count[]; name?(name: string): string }) {
  const { title, items, name = (value) => value } = props;
  const [all, setAll] = useState(false);
  const most = items[0]?.count ?? 1;
  return (
    <section className="ins-list">
      <h3 className="ui-micro">{title}</h3>
      {items.length === 0 && <p>{t("insights.nothing")}</p>}
      <ol>
        {(all ? items : items.slice(0, 6)).map((item) => (
          <li key={item.name}>
            <i style={{ width: `${(item.count / most) * 100}%` }} />
            <span title={name(item.name)}>{name(item.name)}</span>
            <b>{number(item.count)}</b>
          </li>
        ))}
      </ol>
      {!all && items.length > 6 && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          + {items.length - 6}
        </Button>
      )}
    </section>
  );
}

const translated = (prefix: string, known: readonly string[]) => (name: string) =>
  known.includes(name) ? t(`${prefix}${name}` as keyof typeof insightMessages) : name;

function Visitors() {
  const [range, setRange] = useState("30");
  const [stats, setStats] = useState<Stats | { on: false } | null>(null);
  const admin = useCan("admin");
  const counting = useDoc((doc) => doc.site.site?.settings.analytics !== false);
  useEffect(() => {
    let left = false;
    api<Stats | { on: false }>("GET", `stats?days=${range}`).then(
      (next) => !left && setStats(next),
      (error) => notify(errorText(error), "error"),
    );
    return () => {
      left = true;
    };
  }, [range]);
  if (!stats) return null;
  if (!stats.on) return <p className="ins-note">{t("insights.off")}</p>;
  const sum = (key: "visitors" | "views") => stats.days.reduce((all, day) => all + day[key], 0);
  const [visitors, views] = [sum("visitors"), sum("views")];
  const tiles = [
    [t("insights.visitors"), number(visitors)],
    [t("insights.views"), number(views)],
    [t("insights.perVisitor"), visitors ? (views / visitors).toFixed(1) : "–"],
    [t("insights.messages"), number(stats.forms.reduce((all, { count }) => all + count, 0))],
  ] as const;
  return (
    <>
      <div className="ins-bar-top">
        <Select
          value={range}
          onChange={setRange}
          options={RANGES.map((value) => ({ value, label: t("insights.days", { count: value }) }))}
          ariaLabel={t("insights.range")}
          size="sm"
          data-testid="insights-range"
        />
        {admin && (
          <label title={t("insights.count.hint")}>
            <input
              type="checkbox"
              checked={counting}
              onChange={(event) =>
                dispatch(
                  "site.update",
                  event.target.checked
                    ? { unset: ["settings.analytics"] }
                    : { set: { "settings.analytics": false } },
                )
              }
            />
            {t("insights.count")}
          </label>
        )}
      </div>
      <dl className="ins-tiles">
        {tiles.map(([label, value]) => (
          <div key={label}>
            <dt className="ui-micro">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {visitors === 0 ? (
        <p className="ins-note">{t("insights.empty")}</p>
      ) : (
        <Chart days={stats.days} />
      )}
      <div className="ins-lists">
        <List title={t("insights.pages")} items={stats.pages} />
        <List
          title={t("insights.sources")}
          items={stats.sources}
          name={translated("insights.source.", ["direct"])}
        />
        <List
          title={t("insights.devices")}
          items={stats.devices}
          name={translated("insights.device.", ["computer", "phone", "tablet"])}
        />
        {stats.missing.length > 0 && <List title={t("insights.missing")} items={stats.missing} />}
      </div>
    </>
  );
}

function CheckUp() {
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const designs = useCan("design.write");
  const check = useCallback(async () => {
    setIssues(null);
    try {
      setIssues((await api<{ issues: Issue[] }>("GET", "audit")).issues);
    } catch (error) {
      notify(errorText(error), "error");
    }
  }, []);
  useEffect(() => void check(), [check]);
  if (!issues) return null;
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) {
    const path = issue.path ?? "";
    groups.set(path, [...(groups.get(path) ?? []), issue]);
  }
  const problems = issues.filter(({ level }) => level === "problem").length;
  return (
    <>
      <div className="ins-bar-top">
        <span data-testid="check-summary">
          {issues.length === 0
            ? t("check.fine")
            : t("check.summary", { problems, advice: issues.length - problems })}
        </span>
        <span className="topbar-spacer" />
        <Button size="sm" variant="ghost" onClick={() => void check()}>
          <RefreshCw size={12} /> {t("check.again")}
        </Button>
        {designs && issues.length > 0 && (
          <Button
            size="sm"
            onClick={() => {
              insights.set({ open: false });
              ai.set({ draft: t("check.ask.text") });
              askAi([]);
            }}
          >
            <Sparkles size={12} /> {t("check.ask")}
          </Button>
        )}
      </div>
      {issues.length === 0 && <CircleCheck size={28} className="ins-fine" />}
      {[...groups].map(([path, list]) => (
        <section key={path} className="ins-issues">
          <h3>{path || t("check.site")}</h3>
          <ul>
            {list.map((issue, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a list that is only ever replaced
              <li key={i} data-level={issue.level}>
                {issue.level === "problem" ? <CircleAlert size={13} /> : <Lightbulb size={13} />}
                <button
                  type="button"
                  disabled={!issue.pageId}
                  onClick={() => {
                    ui.set({ pageId: issue.pageId!, selection: [] });
                    insights.set({ open: false });
                  }}
                >
                  {t(`check.${issue.code}` as keyof typeof insightMessages)}
                  {issue.detail && <code>{issue.detail}</code>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export function InsightsDialog() {
  const { open, tab } = useInsights();
  if (!open) return null;
  return (
    <Dialog
      open
      onClose={() => insights.set({ open: false })}
      title={t("insights.open")}
      className="ins-dialog"
      data-testid="insights"
    >
      <Tabs
        value={tab}
        onChange={(next) => insights.set({ tab: next as InsightTab })}
        items={[
          { value: "visitors", label: t("insights.visitors") },
          { value: "check", label: t("insights.check") },
        ]}
      />
      <div className="ins-body ui-scroll">{tab === "visitors" ? <Visitors /> : <CheckUp />}</div>
    </Dialog>
  );
}

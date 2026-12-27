import { GROUP_NAME, type Joining, MEMBERS_SETTING } from "@pagestead/doc";
import { Button, Dialog, IconButton, Input, Menu, Select } from "@pagestead/ui";
import { Download, Ellipsis, Plus, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, engineSite, errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { dispatch, notify } from "../session.ts";
import { Confirm } from "../theme/shared.tsx";
import { membersUi, useMemberSettings, useMembersUi } from "./state.ts";
import "./members.css";

interface Member {
  id: string;
  name: string;
  email: string;
  status: "active" | "waiting" | "blocked";
  confirmed: boolean;
  groups: string[];
  createdAt: string;
  seenAt: string | null;
}
interface Answer {
  on: boolean;
  mail: boolean;
  total: number;
  waiting: number;
  members: Member[];
}

const PAGE = 200;

/** Who may join, and the groups there are. Part of the site, so also there before it is public. */
function Rules() {
  const settings = useMemberSettings();
  const [name, setName] = useState("");
  const save = (change: Partial<typeof settings>) =>
    dispatch("site.update", { set: { [MEMBERS_SETTING]: { ...settings, ...change } } });
  const add = () => {
    const group = name.trim();
    if (!GROUP_NAME.test(group)) notify(t("members.groups.invalid"), "error");
    else {
      if (!settings.groups.includes(group)) save({ groups: [...settings.groups, group] });
      setName("");
    }
  };
  return (
    <div className="mem-rules">
      <div>
        <span className="ui-micro">{t("members.join")}</span>
        <Select
          ariaLabel={t("members.join")}
          value={settings.join}
          options={(["open", "approve", "closed"] as const).map((value) => ({
            value,
            label: t(`members.join.${value}`),
          }))}
          onChange={(join) => save({ join: join as Joining })}
          data-testid="members-join"
        />
      </div>
      <div>
        <span className="ui-micro" title={t("members.groups.hint")}>
          {t("members.groups")}
        </span>
        <form
          className="mem-groups"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          {settings.groups.map((group) => (
            <span key={group} className="mem-chip">
              {group}
              <button
                type="button"
                aria-label={t("members.groups.remove", { name: group })}
                onClick={() => save({ groups: settings.groups.filter((each) => each !== group) })}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          <Input
            aria-label={t("members.groups.add")}
            placeholder={t("members.groups.add")}
            value={name}
            onChange={setName}
            data-testid="members-group"
          />
        </form>
      </div>
    </div>
  );
}

function Row(props: { member: Member; groups: string[]; act(call: () => Promise<unknown>): void }) {
  const { member, groups, act } = props;
  const [removing, setRemoving] = useState(false);
  const path = `members/${member.id}`;
  const patch = (change: Partial<Member>) => act(() => api("PATCH", path, change));
  const link = () =>
    act(async () => {
      const { link } = await api<{ link: string }>("POST", `${path}/link`);
      await navigator.clipboard.writeText(link);
      notify(t("members.link.copied"));
    });
  return (
    <li className="mem-row" data-testid="member">
      <span>
        <strong>{member.name}</strong>
        <small>
          {member.email}
          {!member.confirmed && ` · ${t("members.unconfirmed")}`}
        </small>
      </span>
      <span className="mem-chips">
        {member.groups.map((group) => (
          <span key={group} className="mem-chip">
            {group}
          </span>
        ))}
      </span>
      {member.status === "waiting" ? (
        <Button size="sm" onClick={() => patch({ status: "active" })} data-testid="member-approve">
          {t("members.approve")}
        </Button>
      ) : (
        <small data-status={member.status}>{t(`members.status.${member.status}`)}</small>
      )}
      <Menu
        align="end"
        items={[
          ...groups.map((group) => ({
            id: `group-${group}`,
            label: `${member.groups.includes(group) ? "✓ " : ""}${group}`,
            onSelect: () =>
              patch({
                groups: member.groups.includes(group)
                  ? member.groups.filter((each) => each !== group)
                  : [...member.groups, group],
              }),
          })),
          { id: "link", label: t("members.link"), onSelect: link },
          {
            id: "block",
            label: t(member.status === "blocked" ? "members.unblock" : "members.block"),
            onSelect: () => patch({ status: member.status === "blocked" ? "active" : "blocked" }),
          },
          { id: "remove", label: t("members.remove"), onSelect: () => setRemoving(true) },
        ]}
        trigger={
          <IconButton size="sm" label={t("members.actions", { name: member.name })}>
            <Ellipsis size={14} />
          </IconButton>
        }
      />
      <Confirm
        open={removing}
        title={t("members.remove.title")}
        description={t("members.remove.text", { name: member.name })}
        confirm={t("members.remove")}
        onClose={() => setRemoving(false)}
        onConfirm={() => act(() => api("DELETE", path))}
        data-testid="member-remove-dialog"
      />
    </li>
  );
}

function Everybody() {
  const { groups } = useMemberSettings();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState<{ name: string; email: string } | null>(null);
  const load = useCallback(
    (before?: string) => {
      const query = new URLSearchParams({ search, ...(before ? { before } : {}) });
      return api<Answer>("GET", `members?${query}`);
    },
    [search],
  );
  useEffect(() => {
    let left = false;
    if (!hasEngine()) return;
    load().then(
      (next) => !left && setAnswer(next),
      (error) => notify(errorText(error), "error"),
    );
    return () => {
      left = true;
    };
  }, [load]);
  const act = (call: () => Promise<unknown>) =>
    void call()
      .then(() => load())
      .then(setAnswer, (error) => notify(errorText(error), "error"));
  if (!hasEngine()) return <p className="insp-note">{t("members.off")}</p>;
  if (!answer) return null;
  if (!answer.on) return <p className="insp-note">{t("members.off")}</p>;
  const { members } = answer;
  return (
    <>
      {!answer.mail && <p className="insp-note">{t("members.noMail")}</p>}
      <div className="mem-bar">
        <Input
          type="search"
          aria-label={t("members.search")}
          placeholder={t("members.search")}
          value={search}
          onChange={setSearch}
          data-testid="members-search"
        />
        <a
          className="ui-btn ui-btn--sm ui-btn--ghost"
          href={`/_api/members.csv?site=${encodeURIComponent(engineSite() ?? "")}`}
          download
        >
          <Download size={12} /> {t("members.export")}
        </a>
        <Button
          size="sm"
          onClick={() => setAdding(adding ? null : { name: "", email: "" })}
          data-testid="members-add"
        >
          <Plus size={12} /> {t("members.add")}
        </Button>
      </div>
      {adding && (
        <form
          className="mem-bar"
          onSubmit={(event) => {
            event.preventDefault();
            act(async () => {
              const { link } = await api<{ link: string }>("POST", "members", adding);
              setAdding(null);
              await navigator.clipboard.writeText(link);
              notify(t("members.link.copied"));
            });
          }}
        >
          <Input
            autoFocus
            aria-label={t("members.name")}
            placeholder={t("members.name")}
            value={adding.name}
            onChange={(name) => setAdding({ ...adding, name })}
            data-testid="members-add-name"
          />
          <Input
            type="email"
            aria-label={t("members.email")}
            placeholder={t("members.email")}
            value={adding.email}
            onChange={(email) => setAdding({ ...adding, email })}
            data-testid="members-add-email"
          />
          <Button type="submit" size="sm" variant="primary">
            {t("members.add")}
          </Button>
        </form>
      )}
      {members.length === 0 && (
        <p className="insp-note">
          {search ? t("members.found") : `${t("members.none")} ${t("members.none.how")}`}
        </p>
      )}
      <ul className="mem-list ui-scroll">
        {members.map((member) => (
          <Row key={member.id} member={member} groups={groups} act={act} />
        ))}
        {members.length > 0 && members.length % PAGE === 0 && (
          <li>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void load(members.at(-1)?.id).then((next) =>
                  setAnswer({ ...next, members: [...members, ...next.members] }),
                )
              }
            >
              {t("members.more")}
            </Button>
          </li>
        )}
      </ul>
    </>
  );
}

export function MembersDialog() {
  if (!useMembersUi()) return null;
  return (
    <Dialog
      open
      onClose={() => membersUi.set({ open: false })}
      className="mem-dialog"
      title={t("members.open")}
      description={t("members.text")}
      data-testid="members-dialog"
    >
      <Rules />
      <Everybody />
    </Dialog>
  );
}

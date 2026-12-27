import { Button, Dialog, IconButton, Input, Menu, Select } from "@pagestead/ui";
import { Check, Copy, KeyRound, MoreHorizontal, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { notify } from "../session.ts";
import { Confirm } from "../theme/shared.tsx";
import { useAccess } from "./access.ts";
import "./access.css";

const ROLES = ["owner", "admin", "designer", "editor", "viewer"] as const;
type Role = (typeof ROLES)[number];

interface Person {
  id: string;
  name: string;
  email: string;
  role: Role;
}

interface Invitation {
  id: string;
  email: string;
  role: Role;
  personId?: string;
  expiresAt: string;
}

interface Everyone {
  people: Person[];
  invitations: Invitation[];
}

/** How often the open dialog looks who has joined, in milliseconds. */
const REFRESH = 4000;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** A link that can be read only now: with a button to take it along. */
function LinkBox({ email, link }: { email: string; link: string }) {
  const [copied, setCopied] = useState(false);
  const { href: url, hostname } = new URL(link, window.location.href);
  // Served to this computer alone: the address means something else on any other.
  const local = /^(localhost|127\.|\[::1\])/.test(hostname);
  return (
    <section className="people-link" data-testid="people-link">
      <strong>{t("people.link.title", { email })}</strong>
      <p>{t("people.link.text")}</p>
      {local && <p data-testid="people-link-local">{t("people.link.local")}</p>}
      <div className="people-link-row">
        <Input mono readOnly aria-label={t("people.link.title", { email })} value={url} />
        <Button
          onClick={() => {
            void navigator.clipboard.writeText(url).then(
              () => setCopied(true),
              (error: unknown) => notify(errorText(error), "error"),
            );
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}{" "}
          {t(copied ? "people.copied" : "people.copy")}
        </Button>
      </div>
    </section>
  );
}

/** Shown while the site has no accounts: whoever holds the owner link makes the first. */
function FirstAccount({ onDone }: { onDone(): void }) {
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const create = async () => {
    try {
      await api("POST", "people/owner", form);
      notify(t("people.first.done"), "success");
      onDone();
    } catch (problem) {
      setError(errorText(problem));
    }
  };
  const field = (name: keyof typeof form, label: string, type: string, autoComplete: string) => (
    <>
      <span className="ui-micro">{label}</span>
      <Input
        type={type}
        autoComplete={autoComplete}
        aria-label={label}
        value={form[name]}
        onChange={(value) => setForm((old) => ({ ...old, [name]: value }))}
        data-testid={`people-first-${name}`}
      />
    </>
  );
  return (
    <form
      className="access-form"
      data-testid="people-first"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <strong>{t("people.first.title")}</strong>
      <p className="access-hint">{t("people.first.text")}</p>
      {field("name", t("people.first.name"), "text", "name")}
      {field("email", t("people.invite.email"), "email", "username")}
      {field("password", t("people.first.password"), "password", "new-password")}
      {error && (
        <p className="access-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" data-testid="people-first-create">
        {t("people.first.create")}
      </Button>
    </form>
  );
}

export function PeopleDialog({ onClose }: { onClose(): void }) {
  const { me, myRole } = useAccess((s) => ({ me: s.person?.id, myRole: s.role }));
  const [all, setAll] = useState<Everyone | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const [link, setLink] = useState<{ email: string; link: string } | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const load = useCallback(async () => {
    try {
      setAll(await api<Everyone>("GET", "people"));
    } catch (error) {
      notify(errorText(error), "error");
    }
  }, []);
  useEffect(() => {
    void load();
    // Somebody who was just sent a link joins while this is open.
    const timer = setInterval(
      () => void api<Everyone>("GET", "people").then(setAll, () => undefined),
      REFRESH,
    );
    return () => clearInterval(timer);
  }, [load]);

  /** Do something, then show the list as the Engine has it now. */
  const act = async <T,>(method: string, path: string, body?: unknown): Promise<T | undefined> => {
    try {
      return await api<T>(method, path, body);
    } catch (error) {
      notify(errorText(error), "error");
      return undefined;
    } finally {
      await load();
    }
  };
  const makeLink = async (path: string, body?: unknown) => {
    const made = await act<{ invitation: Invitation; link: string }>("POST", path, body);
    if (made) setLink({ email: made.invitation.email, link: made.link });
    return made !== undefined;
  };

  // Nobody manages anyone above themselves; the Engine holds to it too.
  const mine = ROLES.filter((each) => myRole === "owner" || each !== "owner");
  const options = mine.map((each) => ({ value: each, label: t(`people.role.${each}`) }));
  return (
    <Dialog
      open
      onClose={onClose}
      className="people-dialog"
      title={t("people.title")}
      description={t("people.text")}
      data-testid="people-dialog"
    >
      {all && all.people.length === 0 && <FirstAccount onDone={() => void load()} />}
      {all && all.people.length > 0 && (
        <>
          <form
            className="people-invite"
            onSubmit={(event) => {
              event.preventDefault();
              void makeLink("people/invitations", { email, role }).then((done) => {
                if (done) setEmail("");
              });
            }}
          >
            <Input
              type="email"
              aria-label={t("people.invite.email")}
              placeholder={t("people.invite.email")}
              value={email}
              onChange={setEmail}
              data-testid="people-email"
            />
            <Select
              ariaLabel={t("people.role", { name: email })}
              value={role}
              options={options}
              onChange={(next) => setRole(next as Role)}
              data-testid="people-invite-role"
            />
            <Button
              type="submit"
              variant="primary"
              disabled={email.trim() === ""}
              data-testid="people-invite"
            >
              {t("people.invite")}
            </Button>
          </form>
          <p className="access-hint">{t(`people.role.${role}.text`)}</p>
          {link && all.invitations.some((each) => each.email === link.email) && (
            <LinkBox key={link.link} {...link} />
          )}
          <ul className="people-list ui-scroll">
            {all.people.map((person) => {
              const above = person.role === "owner" && myRole !== "owner";
              return (
                <li key={person.id} data-testid={`person-${person.email}`}>
                  <span className="people-who">
                    <strong>
                      {person.name}
                      {person.id === me && <em>{t("people.you")}</em>}
                    </strong>
                    <small>{person.email}</small>
                  </span>
                  {above ? (
                    <span className="people-role">{t("people.role.owner")}</span>
                  ) : (
                    <Select
                      className="people-role"
                      size="sm"
                      ariaLabel={t("people.role", { name: person.name })}
                      value={person.role}
                      options={options}
                      onChange={(next) => void act("PATCH", `people/${person.id}`, { role: next })}
                      data-testid={`person-role-${person.email}`}
                    />
                  )}
                  <Menu
                    align="end"
                    items={[
                      {
                        id: "reset",
                        label: t("people.reset"),
                        icon: <KeyRound size={13} />,
                        disabled: above,
                        onSelect: () => void makeLink(`people/${person.id}/reset`),
                      },
                      {
                        id: "remove",
                        label: t("people.remove"),
                        icon: <Trash2 size={13} />,
                        danger: true,
                        disabled: above || person.id === me,
                        onSelect: () => setRemoving(person),
                      },
                    ]}
                    trigger={
                      <IconButton size="sm" label={t("people.more", { name: person.name })}>
                        <MoreHorizontal size={14} />
                      </IconButton>
                    }
                  />
                </li>
              );
            })}
            {all.invitations.map((invitation) => (
              <li key={invitation.id} data-testid={`invitation-${invitation.email}`}>
                <span className="people-who">
                  <strong>{invitation.email}</strong>
                  <small>
                    {t(invitation.personId ? "people.reset.waiting" : "people.invited", {
                      date: day(invitation.expiresAt),
                    })}
                  </small>
                </span>
                <span className="people-role">{t(`people.role.${invitation.role}`)}</span>
                <IconButton
                  size="sm"
                  label={t("people.revoke", { email: invitation.email })}
                  onClick={() => void act("DELETE", `people/invitations/${invitation.id}`)}
                >
                  <X size={14} />
                </IconButton>
              </li>
            ))}
          </ul>
        </>
      )}
      <Confirm
        open={removing !== null}
        title={t("people.remove.title", { name: removing?.name ?? "" })}
        description={t("people.remove.text")}
        confirm={t("people.remove")}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && void act("DELETE", `people/${removing.id}`)}
        data-testid="person-remove"
      />
    </Dialog>
  );
}

import { Button, Dialog, IconButton, Input, Menu, type MenuItem } from "@pagestead/ui";
import { CircleUser, KeyRound, LogOut, Users } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { notify } from "../session.ts";
import { toSignIn, useAccess, useCan } from "./access.ts";
import { PeopleDialog } from "./PeopleDialog.tsx";

function PasswordDialog({ onClose }: { onClose(): void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api("POST", "me/password", { current, next });
      notify(t("account.password.done"), "success");
      onClose();
    } catch (problem) {
      setError(errorText(problem));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={t("account.password")} data-testid="password-dialog">
      <form
        className="access-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <span className="ui-micro">{t("account.password.current")}</span>
        <Input
          autoFocus
          type="password"
          autoComplete="current-password"
          aria-label={t("account.password.current")}
          value={current}
          onChange={setCurrent}
        />
        <span className="ui-micro">{t("account.password.next")}</span>
        <Input
          type="password"
          autoComplete="new-password"
          aria-label={t("account.password.next")}
          value={next}
          onChange={setNext}
        />
        <p className="access-hint">{t("account.password.hint")}</p>
        {error && (
          <p className="access-error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" disabled={busy || next === ""}>
          {t("account.password")}
        </Button>
      </form>
    </Dialog>
  );
}

/** Who is signed in, and what they can do about it. Only where there are accounts. */
export function AccountMenu() {
  const { person, accounts } = useAccess((s) => ({ person: s.person, accounts: s.accounts }));
  const role = useAccess((s) => s.role);
  const admin = useCan("admin");
  const [dialog, setDialog] = useState<"people" | "password" | null>(null);
  if (!accounts) return null;
  const items: MenuItem[] = [
    {
      type: "label",
      label: person
        ? `${person.name} · ${t(`people.role.${role}` as "people.role.owner")}`
        : t("account.token"),
    },
  ];
  if (admin)
    items.push({
      id: "people",
      label: t("people.open"),
      icon: <Users size={13} />,
      onSelect: () => setDialog("people"),
    });
  if (person)
    items.push({
      id: "password",
      label: t("account.password"),
      icon: <KeyRound size={13} />,
      onSelect: () => setDialog("password"),
    });
  items.push({
    id: "sign-out",
    label: t("account.signOut"),
    icon: <LogOut size={13} />,
    onSelect: () => {
      void fetch("/_auth/logout", { method: "POST", credentials: "same-origin" }).then(
        toSignIn,
        (error: unknown) => notify(errorText(error), "error"),
      );
    },
  });
  return (
    <>
      <Menu
        align="end"
        items={items}
        trigger={
          <IconButton label={t("account.menu")} data-testid="account-menu">
            <CircleUser size={15} />
          </IconButton>
        }
      />
      {dialog === "people" && <PeopleDialog onClose={() => setDialog(null)} />}
      {dialog === "password" && <PasswordDialog onClose={() => setDialog(null)} />}
    </>
  );
}

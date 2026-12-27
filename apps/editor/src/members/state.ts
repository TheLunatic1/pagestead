import { memberSettings } from "@pagestead/doc";
import { t } from "../i18n.ts";
import { useDoc } from "../session.ts";
import { createStore, useSelector } from "../store.ts";

export const membersUi = createStore({ open: false });
export const useMembersUi = () => useSelector(membersUi.subscribe, membersUi.get, (s) => s.open);
export const openMembers = () => membersUi.set({ open: true });

export const useMemberSettings = () =>
  JSON.parse(useDoc((doc) => JSON.stringify(memberSettings(doc)))) as ReturnType<
    typeof memberSettings
  >;

/** Members, and each group: the choices for who sees something. `value` may name a lost group. */
export function useAudiences(value: string): { value: string; label: string }[] {
  const { groups } = useMemberSettings();
  const known = value.startsWith("group:") ? [...new Set([...groups, value.slice(6)])] : groups;
  return [
    { value: "members", label: t("members.access.members") },
    ...known.map((name) => ({
      value: `group:${name}`,
      label: t("members.access.group", { name }),
    })),
  ];
}

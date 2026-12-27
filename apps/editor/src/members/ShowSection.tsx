import { SHOW_ATTRIBUTE } from "@pagestead/doc";
import { Select } from "@pagestead/ui";
import { t } from "../i18n.ts";
import { Section } from "../inspector/rows.tsx";
import { dispatch, useDoc } from "../session.ts";
import { useAudiences } from "./state.ts";

/** Who sees the selected element, on a site with members. */
export function ShowSection({ id }: { id: string }) {
  const value = useDoc((doc) => {
    const node = doc.nodes[id];
    if (!node || node.parentId === null || node.kind === "slot") return null;
    const show = node.props[SHOW_ATTRIBUTE];
    return typeof show === "string" ? show : "";
  });
  const audiences = useAudiences(value ?? "");
  if (value === null) return null;
  return (
    <Section name="show" title={t("members.show")}>
      <Select
        ariaLabel={t("members.show")}
        size="sm"
        value={value}
        options={[
          { value: "", label: t("members.access.all") },
          ...audiences,
          { value: "visitors", label: t("members.show.visitors") },
        ]}
        onChange={(next) =>
          dispatch(
            "node.setProps",
            next === "" ? { id, unset: [SHOW_ATTRIBUTE] } : { id, set: { [SHOW_ATTRIBUTE]: next } },
          )
        }
        data-testid="show-to"
      />
      {value !== "" && <p className="insp-note">{t("members.show.hint")}</p>}
    </Section>
  );
}

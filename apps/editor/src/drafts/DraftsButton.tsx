import { Button } from "@pagestead/ui";
import { GitCompareArrows } from "lucide-react";
import { useEffect } from "react";
import { t } from "../i18n.ts";
import { useUi } from "../session.ts";
import { openDrafts, refreshDrafts, useCurrentDraft, useDrafts, workOn } from "./state.ts";
import "./drafts.css";

/** An agent hands a draft in while nobody clicks anything here. */
const LOOK_EVERY_MS = 20_000;

export function DraftsButton() {
  const connection = useUi((s) => s.connection);
  const available = useDrafts((s) => s.available);
  const ready = useDrafts((s) => s.drafts.filter((draft) => draft.review).length);
  useEffect(() => {
    if (connection !== "online") return;
    const look = () => {
      if (document.visibilityState === "visible") void refreshDrafts();
    };
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    window.addEventListener("focus", look);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", look);
    };
  }, [connection]);
  if (!available) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => openDrafts()}
      title={ready > 0 ? t("drafts.open.ready", { count: ready }) : t("drafts.open")}
      data-testid="open-drafts"
    >
      <GitCompareArrows size={13} /> <span className="top-label">{t("drafts.open")}</span>
      {ready > 0 && <span className="drafts-count">{ready}</span>}
    </Button>
  );
}

/** Said over everything for as long as what is edited is not the site. */
export function DraftBanner() {
  const draft = useCurrentDraft();
  if (!draft) return null;
  return (
    <div className="draft-banner" role="status" data-testid="draft-banner">
      <span>{t("drafts.banner", { name: draft.name })}</span>
      <Button size="sm" onClick={() => openDrafts(draft.id)} data-testid="draft-compare">
        {t("drafts.banner.review")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => workOn(null)} data-testid="draft-back">
        {t("drafts.banner.back")}
      </Button>
    </div>
  );
}

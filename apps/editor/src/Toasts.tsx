import { AlertTriangle, Check, Info, X } from "lucide-react";
import { t } from "./i18n.ts";
import { dismissToast, useUi } from "./session.ts";

const ICONS = {
  info: <Info size={14} />,
  success: <Check size={14} />,
  error: <AlertTriangle size={14} />,
};

/** What just happened, and above all what went wrong: readable, in view, dismissible. */
export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    <div className="toasts" data-testid="toasts">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="toast"
          data-kind={toast.kind}
          data-testid="toast"
          role={toast.kind === "error" ? "alert" : "status"}
        >
          <span className="toast-icon">{ICONS[toast.kind]}</span>
          <span className="toast-text">{toast.text}</span>
          <button
            type="button"
            className="toast-close"
            aria-label={t("toast.dismiss")}
            onClick={() => dismissToast(toast.id)}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

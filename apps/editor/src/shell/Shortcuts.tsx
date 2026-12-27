import { Button, Dialog, Kbd } from "@pagestead/ui";
import { type MessageKey, t } from "../i18n.ts";
import { closeDialog } from "./shell.ts";

interface Group {
  title: MessageKey;
  keys: readonly (readonly [keys: string, what: MessageKey])[];
}

/** Every shortcut the Studio has. Kept beside the handlers' names, not generated from them. */
const GROUPS: readonly Group[] = [
  {
    title: "shortcuts.group.edit",
    keys: [
      ["Ctrl Z", "top.undo"],
      ["Ctrl Shift Z / Ctrl Y", "top.redo"],
      ["Ctrl D", "action.duplicate"],
      ["Del / Backspace", "action.delete"],
      ["Enter", "action.edit"],
      ["Ctrl K", "top.palette"],
      ["?", "shortcuts.open"],
    ],
  },
  {
    title: "shortcuts.group.select",
    keys: [
      ["↑ ↓", "shortcuts.siblings"],
      ["←", "action.selectParent"],
      ["→", "shortcuts.firstChild"],
      ["Esc", "shortcuts.escape"],
    ],
  },
  {
    title: "shortcuts.group.text",
    keys: [
      ["Enter", "shortcuts.text.enter"],
      ["Shift Enter", "action.editing.break"],
      ["Ctrl Enter", "action.editing.done"],
      ["Esc", "shortcuts.text.cancel"],
    ],
  },
  {
    title: "shortcuts.group.stage",
    keys: [
      ["Ctrl Wheel", "top.zoom"],
      ["Ctrl +", "top.zoomIn"],
      ["Ctrl −", "top.zoomOut"],
      ["Ctrl 0", "stage.zoom100"],
      ["Shift 1", "top.fit"],
      ["Space + drag", "stage.hand"],
      ["Middle\u00a0button + drag", "stage.hand"],
    ],
  },
];

export function Shortcuts() {
  return (
    <Dialog
      open
      onClose={closeDialog}
      title={t("shortcuts.title")}
      description={t("shortcuts.description")}
      className="shortcuts"
      data-testid="shortcuts"
      footer={
        <Button variant="primary" size="sm" onClick={closeDialog} data-testid="shortcuts-close">
          {t("settings.done")}
        </Button>
      }
    >
      <div className="shortcuts-body ui-scroll">
        {GROUPS.map((group) => (
          <section key={group.title}>
            <h3 className="ui-micro">{t(group.title)}</h3>
            <dl>
              {group.keys.map(([keys, what]) => (
                <div key={`${keys}-${what}`} className="shortcut">
                  <dt>{t(what)}</dt>
                  <dd>
                    {keys.split(" / ").map((combo, index) => (
                      <span key={combo}>
                        {index > 0 && <span className="shortcut-or">{t("shortcuts.or")}</span>}
                        {combo.split(" ").map((key) =>
                          key === "+" ? (
                            <span key={key} className="shortcut-plus">
                              +
                            </span>
                          ) : (
                            <Kbd key={key}>{key}</Kbd>
                          ),
                        )}
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

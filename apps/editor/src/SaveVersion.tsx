import { Button, Popover } from "@pagestead/ui";
import { GitCommitHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { errorText } from "./engine.ts";
import { t } from "./i18n.ts";
import { notify, useUi } from "./session.ts";
import {
  type ChangedFile,
  draftMessage,
  hasUnsaved,
  refreshVersions,
  saveVersion,
  useVersions,
} from "./versions.ts";

const MARK: Record<ChangedFile["state"], string> = {
  added: "A",
  untracked: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  conflicted: "!",
};

export function FileList({ files }: { files: readonly ChangedFile[] }) {
  return (
    <ul className="file-list ui-scroll" data-testid="version-files">
      {files.map((file) => (
        <li key={file.path} title={`${file.state}: ${file.path}`}>
          <span className="file-mark" data-state={file.state}>
            {MARK[file.state]}
          </span>
          <span className="file-path">{file.path}</span>
        </li>
      ))}
    </ul>
  );
}

function SaveForm({ onDone }: { onDone(): void }) {
  const state = useVersions((s) => ({
    files: s.files,
    isRepo: s.isRepo,
    follows: s.follows,
    busy: s.busy,
  }));
  const [message, setMessage] = useState("");
  const [drafting, setDrafting] = useState(true);
  // Until the user types, the field follows the draft; after that it is theirs.
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    let current = true;
    void refreshVersions();
    draftMessage()
      .then((draft) => {
        if (current) setMessage((old) => (old === "" ? draft : old));
      })
      .catch((error: unknown) => notify(errorText(error), "error"))
      .finally(() => {
        if (current) setDrafting(false);
      });
    return () => {
      current = false;
    };
  }, []);

  const saving = state.busy === "save";
  return (
    <form
      className="version-pop"
      data-testid="version-form"
      onSubmit={(event) => {
        event.preventDefault();
        void saveVersion(message).then((saved) => {
          if (saved) onDone();
        });
      }}
    >
      <label className="ui-micro" htmlFor="version-message">
        {t("versions.message")}
      </label>
      <textarea
        id="version-message"
        className="text-area ui-scroll"
        rows={4}
        spellCheck={false}
        data-testid="version-message"
        data-drafted={!drafting && !touched ? "" : undefined}
        placeholder={t(drafting ? "versions.message.drafting" : "versions.message.placeholder")}
        value={message}
        onChange={(event) => {
          setTouched(true);
          setMessage(event.target.value);
        }}
      />
      {state.isRepo && (
        <span className="ui-micro">{t("versions.files", { count: state.files.length })}</span>
      )}
      {state.files.length > 0 && <FileList files={state.files} />}
      {!state.isRepo && <p className="version-note">{t("versions.files.first")}</p>}
      {state.follows && <p className="version-note">{t("versions.follows")}</p>}
      <Button
        type="submit"
        variant="primary"
        size="sm"
        disabled={saving}
        data-testid="version-save"
      >
        {t(saving ? "versions.saving" : "versions.save.confirm")}
      </Button>
    </form>
  );
}

/** The top bar's "Save version": everything changed since the last one, as one commit. */
export function SaveVersion() {
  const [open, setOpen] = useState(false);
  const demo = useUi((s) => s.connection === "demo");
  const unsaved = useVersions(hasUnsaved);
  // With no site folder there is nothing to save, but the button still says why.
  const enabled = demo || unsaved;
  return (
    <Popover
      // Not closed by `enabled` turning off for a moment: what was typed would be gone.
      open={open}
      onOpenChange={setOpen}
      align="end"
      trigger={
        <Button
          size="sm"
          disabled={!enabled}
          title={t(enabled ? "versions.save.unsaved" : "versions.save.none")}
          data-testid="save-version"
          data-unsaved={unsaved ? "" : undefined}
        >
          <GitCommitHorizontal size={13} /> <span className="top-save">{t("versions.save")}</span>
        </Button>
      }
    >
      {demo ? (
        <p className="version-pop version-note" data-testid="version-demo">
          {t("versions.demo")}
        </p>
      ) : (
        <SaveForm onDone={() => setOpen(false)} />
      )}
    </Popover>
  );
}

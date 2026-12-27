import { Button, Input } from "@pagestead/ui";
import { ArrowDown, ArrowUp, GitBranch, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../i18n.ts";
import { useUi } from "../session.ts";
import {
  coAuthorName,
  connectRemote,
  dismissConflict,
  hasUnsaved,
  type PullConflict,
  publish,
  pull,
  refreshVersions,
  relativeTime,
  resolveConflict,
  subjectOf,
  useVersions,
} from "../versions.ts";

function ConnectRemote({ busy }: { busy: boolean }) {
  const [url, setUrl] = useState("");
  return (
    <form
      className="versions-remote"
      data-testid="versions-remote"
      onSubmit={(event) => {
        event.preventDefault();
        if (url.trim() !== "") void connectRemote(url);
      }}
    >
      <p className="version-note">{t("versions.remote.none")}</p>
      <div className="versions-remote-row">
        <Input
          mono
          value={url}
          onChange={setUrl}
          aria-label={t("versions.remote.url")}
          placeholder={t("versions.remote.placeholder")}
          data-testid="versions-remote-url"
        />
        <Button
          type="submit"
          size="sm"
          disabled={busy || url.trim() === ""}
          data-testid="versions-remote-connect"
        >
          {t("versions.remote.connect")}
        </Button>
      </div>
    </form>
  );
}

/**
 * A pull that was stopped: what clashes, that nothing was changed, and the ways out, each
 * a button. Choosing a side asks once more, because it decides whose work shows.
 */
function Conflict({ conflict, busy }: { conflict: PullConflict; busy: boolean }) {
  const [choice, setChoice] = useState<"mine" | "theirs" | null>(null);
  return (
    <div className="versions-conflicts" role="alert" data-testid="versions-conflicts">
      <strong>
        <TriangleAlert size={12} /> {t("versions.conflict.title")}
      </strong>
      <p className="versions-conflicts-help">
        {t("versions.conflict.what", { count: conflict.files.length })}
      </p>
      <ul data-testid="versions-conflict-files">
        {conflict.files.map((file) => (
          <li key={file}>{file}</li>
        ))}
      </ul>
      {choice === null ? (
        <>
          <p className="versions-conflicts-help">{t("versions.conflict.safe")}</p>
          <div className="versions-conflicts-actions">
            <Button
              size="sm"
              disabled={busy}
              title={t("versions.conflict.mine.hint")}
              onClick={() => setChoice("mine")}
              data-testid="versions-keep-mine"
            >
              {t("versions.conflict.mine")}
            </Button>
            <Button
              size="sm"
              disabled={busy}
              title={t("versions.conflict.theirs.hint")}
              onClick={() => setChoice("theirs")}
              data-testid="versions-take-theirs"
            >
              {t("versions.conflict.theirs")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              title={t("versions.conflict.later.hint")}
              onClick={dismissConflict}
              data-testid="versions-conflict-later"
            >
              {t("versions.conflict.later")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="versions-conflicts-help" data-testid="versions-conflict-confirm-text">
            {t(`versions.conflict.confirm.${choice}`)}
          </p>
          <div className="versions-conflicts-actions">
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => void resolveConflict(choice)}
              data-testid="versions-conflict-confirm"
            >
              {busy
                ? t("versions.resolving")
                : t("versions.conflict.confirm", {
                    choice: t(`versions.conflict.${choice}`).toLowerCase(),
                  })}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setChoice(null)}
              data-testid="versions-conflict-back"
            >
              {t("versions.conflict.back")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** The site's history: what was saved, by whom, and the way to and from the remote. */
export function VersionsPanel() {
  const demo = useUi((s) => s.connection === "demo");
  const state = useVersions((s) => s);
  // Relative times go stale; a panel left open keeps them honest.
  const [, tick] = useState(0);
  useEffect(() => {
    void refreshVersions();
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (demo)
    return (
      <div className="panel versions-panel" data-testid="versions-panel">
        <p className="panel-empty" data-testid="versions-demo">
          {t("versions.demo")}
        </p>
      </div>
    );

  const remote = state.remotes.find((r) => r.name === "origin") ?? state.remotes[0];
  const busy = state.busy !== null;
  const unsaved = hasUnsaved(state) ? state.files.length : 0;
  const branch = !state.isRepo
    ? t("versions.branch.none")
    : (state.branch ?? t("versions.branch.detached"));
  return (
    <div className="panel versions-panel" data-testid="versions-panel">
      <div className="panel-head">
        <div className="versions-bar">
          <span
            className="versions-branch"
            title={t("versions.branch")}
            data-testid="versions-branch"
          >
            <GitBranch size={12} />
            <span>{branch}</span>
          </span>
          {state.ahead > 0 && (
            <span className="versions-count" title={t("versions.ahead", { count: state.ahead })}>
              <ArrowUp size={11} />
              {state.ahead}
            </span>
          )}
          {state.behind > 0 && (
            <span className="versions-count" title={t("versions.behind", { count: state.behind })}>
              <ArrowDown size={11} />
              {state.behind}
            </span>
          )}
          <span className="topbar-spacer" />
          {remote && (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                title={t("versions.pull.hint")}
                onClick={() => void pull()}
                data-testid="versions-pull"
              >
                {t(state.busy === "pull" ? "versions.pulling" : "versions.pull")}
              </Button>
              <Button
                size="sm"
                disabled={busy || !state.isRepo}
                title={t("versions.publish.hint", { url: remote.url })}
                onClick={() => void publish()}
                data-testid="versions-publish"
              >
                {t(state.busy === "publish" ? "versions.publishing" : "versions.publish")}
              </Button>
            </>
          )}
        </div>
        {remote && (
          <span
            className="versions-remote-url"
            title={remote.url}
            data-testid="versions-remote-name"
          >
            {remote.url}
          </span>
        )}
        {state.loaded && !remote && <ConnectRemote busy={busy} />}
        {state.conflict && <Conflict conflict={state.conflict} busy={busy} />}
      </div>
      <div className="panel-body ui-scroll">
        <h3 className="ui-micro versions-heading">
          {t("versions.history")}
          {unsaved > 0 && (
            <span className="versions-unsaved" data-testid="versions-unsaved">
              {t("versions.unsaved", { count: unsaved })}
            </span>
          )}
        </h3>
        {state.loaded && state.commits.length === 0 && (
          <p className="panel-empty">{t("versions.history.empty")}</p>
        )}
        <ol className="versions-list" data-testid="versions-list">
          {state.commits.map((commit) => (
            <li key={commit.hash} className="version" data-testid="version" title={commit.message}>
              <span className="version-subject">{subjectOf(commit.message)}</span>
              <code className="version-hash">{commit.shortHash}</code>
              <span className="version-meta">
                {commit.authorName} · {relativeTime(commit.time)}
                {commit.coAuthors.length > 0 &&
                  ` · ${t("versions.with", {
                    names: commit.coAuthors.map(coAuthorName).join(", "),
                  })}`}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

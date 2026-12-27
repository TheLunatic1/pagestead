import { Button, Dialog, IconButton, Input, Menu } from "@pagestead/ui";
import {
  CircleAlert,
  Component,
  Ellipsis,
  FileCode2,
  KeyRound,
  Plus,
  Server,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useCan } from "../access/access.ts";
import { addMentions, ai } from "../ai/state.ts";
import { api } from "../engine.ts";
import { t } from "../i18n.ts";
import { type Group, groupOf } from "./files.ts";
import {
  allowFile,
  attempt,
  code,
  createFile,
  deleteFile,
  type FunctionsView,
  isDirty,
  openFile,
  refreshCode,
  renameFile,
  saveFile,
  useCode,
} from "./state.ts";
import "./code.css";

const Editor = lazy(() => import("./Editor.tsx"));
const GROUPS: readonly Group[] = ["components", "functions", "other"];
const ICONS = { components: Component, functions: Server, other: FileCode2 };
const SHORT = { components: "code/components/", functions: "code/functions/", other: "code/" };

function NewFile({ group, onClose }: { group: Group; onClose(): void }) {
  const [name, setName] = useState("");
  const busy = useCode((s) => s.busy);
  const create = async () => {
    if (name.trim() && (await createFile(group, name))) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t(`code.new.${group}`)}
      description={t(`code.new.hint.${group}`)}
      footer={
        <>
          <Button onClick={onClose}>{t("code.cancel")}</Button>
          <Button
            variant="primary"
            disabled={busy || !name.trim()}
            onClick={() => void create()}
            data-testid="code-create"
          >
            {t("code.new.create")}
          </Button>
        </>
      }
    >
      <Input
        mono
        autoFocus
        value={name}
        onChange={setName}
        aria-label={t(`code.new.name.${group}`)}
        placeholder={t(`code.new.name.${group}`)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void create();
        }}
        data-testid="code-new-name"
      />
    </Dialog>
  );
}

function Packages() {
  const { packages, busy } = useCode((s) => ({ packages: s.packages, busy: s.busy }));
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const change = (action: "add" | "remove", which: string) =>
    attempt(async () => {
      await api("POST", `code/packages/${action}`, { name: which });
      await refreshCode();
      return true;
    });
  return (
    <section>
      <h3>{t("code.packages")}</h3>
      {packages.map((each) => (
        <div key={each.name} className="code-package">
          <span title={each.version}>{each.name}</span>
          <IconButton
            label={t("code.packages.remove", { name: each.name })}
            size="sm"
            disabled={busy}
            onClick={() => void change("remove", each.name)}
          >
            <Trash2 size={12} />
          </IconButton>
        </div>
      ))}
      <form
        className="code-package-new"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!name.trim()) return;
          setAdding(true);
          if (await change("add", name.trim())) setName("");
          setAdding(false);
        }}
      >
        <Input
          mono
          value={adding ? t("code.packages.adding") : name}
          disabled={adding}
          onChange={setName}
          aria-label={t("code.packages.add")}
          placeholder={t("code.packages.add")}
          data-testid="code-package"
        />
      </form>
    </section>
  );
}

/** What the functions are given, and what they had to say. */
function ServerPanel({ view }: { view: FunctionsView }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [lines, setLines] = useState<{ at: string; level: string; text: string }[]>([]);
  useEffect(() => {
    const read = () =>
      api<{ lines: typeof lines }>("GET", "functions/log").then(
        (answer) => setLines(answer.lines),
        // The Engine is away for a moment; the next look finds it.
        () => {},
      );
    void read();
    const timer = setInterval(read, 2000);
    return () => clearInterval(timer);
  }, []);
  const set = (which: string, next: string | null) =>
    attempt(async () => {
      code.set({
        functions: await api<FunctionsView>("PUT", "functions/env", { name: which, value: next }),
      });
      return true;
    });
  return (
    <div className="code-server ui-scroll" data-testid="code-server">
      <h2>{t("code.server")}</h2>
      <p>{t("code.server.text")}</p>
      {view.env.map((each) => (
        <div key={each.name} className="code-secret">
          <code>{each.name}</code>
          {each.source === "host" ? (
            <span className="ui-micro">{t("code.secret.host")}</span>
          ) : (
            <IconButton
              label={t("code.secret.remove", { name: each.name })}
              size="sm"
              onClick={() => void set(each.name, null)}
            >
              <Trash2 size={12} />
            </IconButton>
          )}
        </div>
      ))}
      <form
        className="code-secret-new"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!(await set(name.trim(), value))) return;
          setName("");
          setValue("");
        }}
      >
        <Input
          mono
          value={name}
          onChange={(next) => setName(next.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))}
          aria-label={t("code.secret.name")}
          placeholder={t("code.secret.name")}
          data-testid="secret-name"
        />
        <input
          className="ai-key"
          type="password"
          autoComplete="off"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-label={t("code.secret.value")}
          placeholder={t("code.secret.value")}
          data-testid="secret-value"
        />
        <Button type="submit" size="sm" disabled={!name || !value} data-testid="secret-save">
          {t("code.secret.add")}
        </Button>
      </form>
      <h3>{t("code.log")}</h3>
      {lines.length === 0 ? (
        <p>{t("code.log.empty")}</p>
      ) : (
        <ol className="code-log" data-testid="code-log">
          {lines.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines are only ever added
            <li key={i} data-level={line.level}>
              <time>{new Date(line.at).toLocaleTimeString()}</time> {line.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function FunctionBar({ view, path }: { view: FunctionsView; path: string }) {
  const own = view.functions.find(({ file }) => file === path);
  if (!own) return null;
  return (
    <div className="code-function" data-testid="code-function">
      {own.methods.length > 0 && (
        <span>
          {t("code.address")} <code>{own.methods.join(", ")}</code>{" "}
          {own.route.includes("[") ? (
            <code>{own.route}</code>
          ) : (
            <a href={own.route} target="_blank" rel="noreferrer">
              {own.route}
            </a>
          )}
        </span>
      )}
      {own.schedule && <span>{t("code.schedule", { schedule: own.schedule })}</span>}
      {own.events.length > 0 && <span>{t("code.events", { events: own.events.join(", ") })}</span>}
    </div>
  );
}

export function CodeScreen() {
  const state = useCode((s) => s);
  const admin = useCan("admin");
  const [making, setMaking] = useState<Group | null>(null);
  const [server, setServer] = useState(false);
  const [asking, setAsking] = useState<{ go(): void } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { file, files, functions, problems } = state;
  const dirty = isDirty(state);
  const own = useMemo(
    () => problems.filter((problem) => problem.file === file?.path),
    [problems, file?.path],
  );
  if (!state.open) return null;

  const leave = (go: () => void) => (dirty ? setAsking({ go }) : go());
  const close = () => leave(() => code.set({ open: false, file: null, text: "" }));
  const waiting = functions?.waiting ?? [];
  const held = (path: string | undefined) => state.held.find((each) => each.path === path);
  // A function waits in the list above the file, with everything else it is made of.
  const reading = file && groupOf(file.path) !== "functions" ? held(file.path) : undefined;
  // What runs on the server is an admin's to change; everybody else may read it.
  const locked = file !== null && groupOf(file.path) === "functions" && !admin;

  return (
    <div
      className="code-screen"
      role="dialog"
      aria-label={t("code.open")}
      data-testid="code-screen"
    >
      <aside className="code-side">
        <header>
          <h2>{t("code.open")}</h2>
          <IconButton label={t("code.close")} size="sm" onClick={close} data-testid="code-close">
            <X size={14} />
          </IconButton>
        </header>
        <div className="ui-scroll">
          {GROUPS.map((group) => {
            const Icon = ICONS[group];
            return (
              <section key={group}>
                <h3>
                  {t(`code.${group}`)}
                  {(group !== "functions" || (admin && functions)) && (
                    <IconButton
                      label={t(`code.new.${group}`)}
                      size="sm"
                      onClick={() => leave(() => setMaking(group))}
                      data-testid={`code-new-${group}`}
                    >
                      <Plus size={13} />
                    </IconButton>
                  )}
                </h3>
                {files
                  .filter(({ path }) => groupOf(path) === group)
                  .map(({ path }) => (
                    <button
                      key={path}
                      type="button"
                      className="code-file"
                      aria-current={!server && file?.path === path}
                      data-broken={problems.some((each) => each.file === path) || undefined}
                      onClick={() =>
                        leave(() => {
                          setServer(false);
                          void openFile(path);
                        })
                      }
                    >
                      <Icon size={13} />
                      <span>{path.slice(SHORT[group].length)}</span>
                      {(waiting.includes(path) || held(path)) && <CircleAlert size={12} />}
                    </button>
                  ))}
                {group === "functions" && admin && functions && (
                  <button
                    type="button"
                    className="code-file"
                    aria-current={server}
                    onClick={() => setServer(true)}
                    data-testid="code-server-open"
                  >
                    <KeyRound size={13} />
                    <span>{t("code.server")}</span>
                  </button>
                )}
              </section>
            );
          })}
          {admin && <Packages />}
        </div>
      </aside>
      <main className="code-main">
        {waiting.length > 0 && functions && (
          <div className="code-waiting" role="alert" data-testid="code-waiting">
            <p>{t("code.waiting")}</p>
            <div>
              {waiting.map((path) => (
                <button
                  key={path}
                  type="button"
                  onClick={() => leave(() => void openFile(path))}
                  // The packages are read in the list on the left.
                  disabled={!path.startsWith("code/")}
                >
                  {path}
                </button>
              ))}
              {admin && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={state.busy}
                  onClick={() =>
                    void attempt(async () => {
                      await api("POST", "functions/allow", { seen: functions.state });
                    }).then(refreshCode)
                  }
                  data-testid="code-allow"
                >
                  {t("code.waiting.allow")}
                </Button>
              )}
            </div>
          </div>
        )}
        {reading && !server && (
          <div className="code-waiting" role="alert" data-testid="code-held">
            <p>{t("code.held", { by: reading.by })}</p>
            <div>
              <Button
                size="sm"
                variant="primary"
                disabled={state.busy || dirty}
                onClick={() => void allowFile()}
                data-testid="code-held-allow"
              >
                {t("code.waiting.allow")}
              </Button>
            </div>
          </div>
        )}
        {server && functions ? (
          <ServerPanel view={functions} />
        ) : file ? (
          <>
            <header className="code-head">
              <code>{file.path}</code>
              {dirty && <span className="code-dot" title={t("code.unsaved")} />}
              <span className="topbar-spacer" />
              <Button
                size="sm"
                onClick={() => {
                  addMentions([{ kind: "file", label: file.path, text: state.text }]);
                  leave(() => {
                    code.set({ open: false });
                    ai.set({ focus: ai.get().focus + 1 });
                  });
                }}
              >
                <Sparkles size={12} /> {t("code.ask")}
              </Button>
              {!locked && (
                <>
                  <Menu
                    align="end"
                    trigger={
                      <IconButton label={t("code.menu")} size="sm" data-testid="code-menu">
                        <Ellipsis size={14} />
                      </IconButton>
                    }
                    items={[
                      {
                        id: "rename",
                        label: t("code.rename"),
                        onSelect: () => setRenaming(file.path),
                      },
                      { id: "delete", label: t("code.delete"), onSelect: () => setDeleting(true) },
                    ]}
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!dirty || state.busy}
                    onClick={() => void saveFile()}
                    data-testid="code-save"
                  >
                    {t("code.save")}
                  </Button>
                </>
              )}
            </header>
            {functions && <FunctionBar view={functions} path={file.path} />}
            <Suspense fallback={<div className="code-editor" />}>
              <Editor
                path={file.path}
                text={state.text}
                problems={own}
                onChange={(text) => code.set({ text })}
                onSave={() => {
                  if (!locked) void saveFile();
                }}
              />
            </Suspense>
            <footer className="code-problems" data-testid="code-problems">
              {own.length === 0 ? (
                <span className="ui-micro">{t("code.fine")}</span>
              ) : (
                own.map((problem) => (
                  <p key={`${problem.line}${problem.message}`}>
                    <CircleAlert size={12} /> {problem.line ? `${problem.line}: ` : ""}
                    {problem.message}
                  </p>
                ))
              )}
            </footer>
          </>
        ) : (
          <p className="code-none">{t("code.pick")}</p>
        )}
      </main>
      {making && <NewFile group={making} onClose={() => setMaking(null)} />}
      <Dialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={t("code.unsaved")}
        description={t("code.discard")}
        footer={
          <>
            <Button onClick={() => setAsking(null)}>{t("code.discard.no")}</Button>
            <Button
              variant="primary"
              onClick={() => {
                if (file) code.set({ text: file.saved });
                asking?.go();
                setAsking(null);
              }}
            >
              {t("code.discard.yes")}
            </Button>
          </>
        }
      />
      <Dialog
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title={t("code.rename")}
        footer={
          <Button
            variant="primary"
            onClick={async () => {
              if (renaming && (await renameFile(renaming.trim()))) setRenaming(null);
            }}
          >
            {t("code.rename")}
          </Button>
        }
      >
        <Input mono value={renaming ?? ""} onChange={setRenaming} aria-label={t("code.rename")} />
      </Dialog>
      <Dialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={t("code.delete")}
        description={t("code.delete.sure", { name: file?.path ?? "" })}
        footer={
          <>
            <Button onClick={() => setDeleting(false)}>{t("code.cancel")}</Button>
            <Button
              variant="primary"
              onClick={() => {
                setDeleting(false);
                void deleteFile();
              }}
            >
              {t("code.delete")}
            </Button>
          </>
        }
      />
    </div>
  );
}

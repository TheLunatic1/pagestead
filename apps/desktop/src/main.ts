// The start window. Everything it can do goes through six commands of the shell; the
// dialogs, the Engine and the site windows are the shell's business.
import { invoke } from "@tauri-apps/api/core";

interface RecentSite {
  path: string;
  name: string;
  /** Milliseconds since the Unix epoch. */
  openedAt: number;
  /** Whether the folder is still there. */
  exists: boolean;
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`the page has no #${id}`);
  return found as T;
}

const list = element<HTMLUListElement>("recent");
const empty = element<HTMLParagraphElement>("empty");
const status = element<HTMLParagraphElement>("status");
const openButton = element<HTMLButtonElement>("open");
const newButton = element<HTMLButtonElement>("new");
const cloneButton = element<HTMLButtonElement>("clone");
const cloneForm = element<HTMLFormElement>("clone-form");
const cloneUrl = element<HTMLInputElement>("clone-url");

const DAY = 24 * 60 * 60 * 1000;

export function when(openedAt: number, now: number): string {
  const age = Math.max(0, now - openedAt);
  if (age < 60_000) return "just now";
  if (age < 60 * 60_000) return `${Math.floor(age / 60_000)} min ago`;
  if (age < DAY) return `${Math.floor(age / (60 * 60_000))} h ago`;
  if (age < 2 * DAY) return "yesterday";
  if (age < 30 * DAY) return `${Math.floor(age / DAY)} days ago`;
  return new Date(openedAt).toLocaleDateString();
}

function setBusy(text: string | undefined): void {
  const busy = text !== undefined;
  status.textContent = text ?? "";
  status.classList.toggle("busy", busy);
  status.classList.remove("error");
  for (const control of document.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
    "button, input",
  ))
    control.disabled = busy;
}

function row(site: RecentSite): HTMLLIElement {
  const item = document.createElement("li");
  if (!site.exists) item.classList.add("missing");

  const open = document.createElement("button");
  open.type = "button";
  open.className = "site";
  open.title = site.exists ? site.path : `${site.path} (this folder is gone)`;
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = site.name;
  const time = document.createElement("span");
  time.className = "when";
  time.textContent = site.exists ? when(site.openedAt, Date.now()) : "folder not found";
  const path = document.createElement("span");
  path.className = "path";
  path.textContent = site.path;
  open.append(name, time, path);
  open.addEventListener("click", () => {
    if (site.exists) void run(`Starting ${site.name}…`, "open_recent", { path: site.path });
  });

  const forget = document.createElement("button");
  forget.type = "button";
  forget.className = "forget";
  forget.textContent = "×";
  forget.title = "Remove from this list (the folder is not touched)";
  forget.setAttribute("aria-label", `Remove ${site.name} from the list`);
  forget.addEventListener("click", async () => {
    await invoke("forget_recent", { path: site.path });
    await refresh();
  });

  item.append(open, forget);
  return item;
}

async function refresh(): Promise<void> {
  const sites = await invoke<RecentSite[]>("recent_sites");
  list.replaceChildren(...sites.map(row));
  empty.hidden = sites.length > 0;
}

/**
 * Run a command that may take a while. Opening a site shows its own error dialogs; what
 * a command rejects with is shown here. Returns whether it went through.
 */
async function run(
  text: string,
  command: string,
  args?: Record<string, unknown>,
): Promise<boolean> {
  setBusy(text);
  try {
    await invoke(command, args);
  } catch (error) {
    setBusy(undefined);
    status.textContent = String(error);
    status.classList.add("error");
    return false;
  }
  setBusy(undefined);
  await refresh();
  return true;
}

openButton.addEventListener("click", () => void run("Opening…", "open_site_folder"));
newButton.addEventListener("click", () => void run("Creating…", "new_site"));
cloneButton.addEventListener("click", () => {
  cloneForm.hidden = !cloneForm.hidden;
  cloneButton.setAttribute("aria-expanded", String(!cloneForm.hidden));
  if (!cloneForm.hidden) cloneUrl.focus();
});
cloneForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = cloneUrl.value.trim();
  if (url === "") {
    cloneUrl.focus();
    return;
  }
  // The address stays in the field when cloning fails, so it can be corrected.
  if (await run("Cloning… this can take a while for a large site.", "clone_site", { url })) {
    cloneUrl.value = "";
    cloneForm.hidden = true;
    cloneButton.setAttribute("aria-expanded", "false");
  }
});
// A site opened from the menu or from another window changes the list too.
window.addEventListener("focus", () => void refresh());
// The context menu of a web page (Back, Reload, Inspect) has no place on a start screen.
window.addEventListener("contextmenu", (event) => event.preventDefault());

void refresh();

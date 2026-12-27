import type { Permission } from "@pagestead/commands";
import { hasEngine } from "../engine.ts";
import { createStore, useSelector } from "../store.ts";

/** Who is using the Studio, and what they may do in it. */
export interface Access {
  role: string;
  /** Null for whoever opened the Studio with a link or a token. */
  person: { id: string; name: string; email: string } | null;
  permissions: "*" | readonly Permission[];
  /** Whether this Engine has accounts to manage. */
  accounts: boolean;
}

// Until the Engine says otherwise nothing is hidden: the demo has no Engine to ask, and
// what somebody may do is decided by the Engine, never here.
const access = createStore<Access>({
  role: "owner",
  person: null,
  permissions: "*",
  accounts: false,
});

const allows = (state: Access, permission: Permission) =>
  state.permissions === "*" || state.permissions.includes(permission);

export function can(permission: Permission): boolean {
  return allows(access.get(), permission);
}

export function useCan(permission: Permission): boolean {
  return useSelector(access.subscribe, access.get, (state) => allows(state, permission));
}

export function useAccess<R>(selector: (state: Access) => R): R {
  return useSelector(access.subscribe, access.get, selector);
}

export function toSignIn(): void {
  window.location.assign("/_auth/login");
}

/** Whoever this is. "out" when the session is over, undefined when the Engine is not there. */
async function ask(): Promise<Access | "out" | undefined> {
  try {
    const response = await fetch("/_api/me", { credentials: "same-origin" });
    if (response.status === 401) return "out";
    return response.ok ? ((await response.json()) as Access) : undefined;
  } catch {
    return undefined;
  }
}

/** Learn what this person may do. False when they have to sign in first. */
export async function loadAccess(): Promise<boolean> {
  const found = await ask();
  if (found === "out") {
    toSignIn();
    return false;
  }
  if (found) access.set(found);
  return true;
}

let asking = false;

/**
 * The connection was lost: the network, or somebody has changed what this person may do.
 * With another role the Studio starts again, because what it shows depends on it.
 */
export async function checkAccess(): Promise<void> {
  if (!hasEngine() || asking) return;
  asking = true;
  const found = await ask();
  asking = false;
  if (found === "out") toSignIn();
  else if (found && found.role !== access.get().role) window.location.reload();
}

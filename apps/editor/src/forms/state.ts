import { useEffect } from "react";
import { can } from "../access/access.ts";
import { api, hasEngine } from "../engine.ts";
import { createStore, useSelector } from "../store.ts";

export interface FormSummary {
  id: string;
  name: string;
  page?: string;
  total: number;
  unread: number;
  spam: number;
}

interface State {
  open: boolean;
  formId: string | null;
  forms: FormSummary[] | null;
  /** Whether the server can send email. */
  mail: boolean;
}

export const inbox = createStore<State>({ open: false, formId: null, forms: null, mail: true });

export function useInbox<R>(selector: (state: State) => R): R {
  return useSelector(inbox.subscribe, inbox.get, selector);
}

export function openMessages(formId: string | null = null): void {
  inbox.set({ open: true, formId });
}

export async function loadForms(): Promise<void> {
  const { forms, mail } = await api<{ forms: FormSummary[]; mail: boolean }>("GET", "forms");
  inbox.set({ forms, mail });
}

/** How often a screen that shows how many are unread looks again, in milliseconds. */
const REFRESH = 30_000;

/** Keep the counts fresh while something on the screen shows them. */
export function useFreshForms(): void {
  useEffect(() => {
    if (!hasEngine() || !can("content.write")) return;
    const load = () => void loadForms().catch(() => undefined);
    load();
    const timer = setInterval(load, REFRESH);
    return () => clearInterval(timer);
  }, []);
}

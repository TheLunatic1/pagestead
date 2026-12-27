import { createStore, useSelector } from "../store.ts";

export type OutreachScreen = "newsletter" | "automations";
export const outreach = createStore<{ open: OutreachScreen | null }>({ open: null });
export const useOutreach = () => useSelector(outreach.subscribe, outreach.get, (s) => s.open);
export const openOutreach = (open: OutreachScreen) => outreach.set({ open });
export const closeOutreach = () => outreach.set({ open: null });

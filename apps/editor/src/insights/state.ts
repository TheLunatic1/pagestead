import { createStore, useSelector } from "../store.ts";

export type InsightTab = "visitors" | "check";
export const insights = createStore<{ open: boolean; tab: InsightTab }>({
  open: false,
  tab: "visitors",
});
export const useInsights = () => useSelector(insights.subscribe, insights.get, (s) => s);
export const openInsights = (tab: InsightTab = "visitors") => insights.set({ open: true, tab });

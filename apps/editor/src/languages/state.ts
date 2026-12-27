import { createStore, useSelector } from "../store.ts";

const languages = createStore({ open: false });
export const useLanguagesOpen = () =>
  useSelector(languages.subscribe, languages.get, (s) => s.open);
export const openLanguages = () => languages.set({ open: true });
export const closeLanguages = () => languages.set({ open: false });

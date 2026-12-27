import { createStore, useSelector } from "../store.ts";

const shop = createStore({ open: false });
export const useShopOpen = () => useSelector(shop.subscribe, shop.get, (s) => s.open);
export const openShop = () => shop.set({ open: true });
export const closeShop = () => shop.set({ open: false });

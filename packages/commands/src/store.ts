import { STORE_SETTING, StoreSettings, siteStore } from "@pagestead/doc";
import { type JsonValue, SITE_ID } from "@pagestead/schema";
import { z } from "zod";
import { defineCommand, reject } from "./registry.ts";

export const storeSet = defineCommand({
  name: "store.set",
  description:
    "Open the store, or change how it sells: the collection its products are in, the currency, shipping, the countries it sends to, taxes and discount codes (worked out by Stripe), paying later, and who is told about orders. Only what is given changes.",
  input: z.object({ set: StoreSettings.partial() }),
  permission: "admin",
  destructive: false,
  run(ctx, { set }) {
    const given = Object.fromEntries(
      Object.entries(set).filter(([, value]) => value !== undefined),
    );
    const before = siteStore(ctx.doc);
    const next = StoreSettings.parse({ ...before, ...given });
    if (before && JSON.stringify(before) === JSON.stringify(next)) reject("nothing to change");
    return {
      changes: [
        {
          op: "patch",
          table: "site",
          id: SITE_ID,
          set: { [`settings.${STORE_SETTING}`]: next as unknown as JsonValue },
          unset: [],
        },
      ],
    };
  },
});

export const storeCommands = [storeSet];

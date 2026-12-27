import type { StoreSettings } from "@pagestead/doc";
import { Button, IconButton, Input, Select } from "@pagestead/ui";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { Field } from "../languages/Field.tsx";
import { dispatch, notify, useDoc } from "../session.ts";
import { currencyOptions, type ShopState } from "./ShopDialog.tsx";

export function SellSettings(props: {
  store: StoreSettings;
  /** Null where the store does not run. */
  state: ShopState | null;
  changed(): Promise<void>;
}) {
  const { store, state, changed } = props;
  const set = (change: Partial<StoreSettings>) => dispatch("store.set", { set: change });
  const collections = Object.values(useDoc((doc) => doc.collections) ?? {});
  const { shipping, later } = store;
  const change = (index: number, next: Partial<StoreSettings["shipping"][number]>) =>
    set({ shipping: shipping.map((way, i) => (i === index ? { ...way, ...next } : way)) });
  const number = (text: string) => {
    const value = Number(text.replace(",", "."));
    return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  const check = (name: "tax" | "codes", label: string) => (
    <label className="shell-check">
      <input
        type="checkbox"
        checked={store[name]}
        onChange={(event) => set({ [name]: event.target.checked })}
      />
      <span>{label}</span>
    </label>
  );
  return (
    <div className="shop-settings">
      <div className="out-bar">
        <span className="ui-micro">{t("shop.collection")}</span>
        <Select
          ariaLabel={t("shop.collection")}
          value={store.collection}
          options={collections.map(({ id, name }) => ({ value: id, label: name }))}
          onChange={(collection) => set({ collection })}
        />
        <Select
          ariaLabel={t("shop.currency")}
          value={store.currency}
          options={currencyOptions}
          onChange={(currency) => set({ currency })}
        />
      </div>
      <Card state={state} changed={changed} />
      <section>
        <h3 className="ui-micro">{t("shop.ship")}</h3>
        {shipping.map((way, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: ways of sending have no names of their own
          <div key={i} className="out-line">
            <Input
              aria-label={t("shop.ship.name")}
              value={way.name}
              onCommit={(name) => name.trim() && change(i, { name: name.trim() })}
            />
            <Input
              aria-label={t("shop.ship.price")}
              prefix={t("shop.ship.price")}
              value={String(way.price)}
              onCommit={(text) => {
                const price = number(text);
                if (price !== undefined) change(i, { price });
              }}
            />
            <Input
              aria-label={t("shop.ship.free")}
              prefix={t("shop.ship.free")}
              value={way.freeFrom === undefined ? "" : String(way.freeFrom)}
              onCommit={(text) => change(i, { freeFrom: number(text) })}
            />
            <IconButton
              size="sm"
              label={t("shop.ship.remove", { name: way.name })}
              onClick={() => set({ shipping: shipping.filter((_, at) => at !== i) })}
            >
              <Trash2 size={13} />
            </IconButton>
          </div>
        ))}
        {shipping.length < 5 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => set({ shipping: [...shipping, { name: t("shop.shipping"), price: 5 }] })}
            data-testid="shop-ship-add"
          >
            <Plus size={12} /> {t("shop.ship.add")}
          </Button>
        )}
        <Input
          aria-label={t("shop.countries")}
          placeholder={t("shop.countries")}
          value={store.countries.join(", ")}
          onCommit={(text) => {
            const countries = [
              ...new Set(
                text
                  .toUpperCase()
                  .split(/[\s,;]+/)
                  .filter(Boolean),
              ),
            ];
            if (countries.every((code) => /^[A-Z]{2}$/.test(code))) set({ countries });
            else notify(t("shop.countries.bad"), "error");
          }}
        />
      </section>
      <section>
        <label className="shell-check">
          <input
            type="checkbox"
            checked={later.on}
            onChange={(event) => set({ later: { ...later, on: event.target.checked } })}
            data-testid="shop-later"
          />
          <span>{t("shop.later")}</span>
        </label>
        {later.on && (
          <Field
            label={t("shop.later.text")}
            value={later.text}
            onCommit={(text) => set({ later: { ...later, text } })}
          />
        )}
        {check("tax", t("shop.taxes"))}
        {check("codes", t("shop.codes"))}
      </section>
      <section>
        <h3 className="ui-micro">{t("shop.notify")}</h3>
        <Input
          aria-label={t("shop.notify")}
          placeholder="you@example.com"
          value={store.notify.join(", ")}
          onCommit={(text) => set({ notify: text.split(/[\s,;]+/).filter(Boolean) })}
        />
      </section>
    </div>
  );
}

function Card({ state, changed }: { state: ShopState | null; changed(): Promise<void> }) {
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const payment = state?.payment;
  const about = !payment ? "dev" : !payment.card ? "off" : payment.test ? "test" : "on";
  return (
    <section>
      <h3 className="ui-micro">{t("shop.card")}</h3>
      <p className="insp-note">
        {t(`shop.card.${about}`)} {payment?.fixed && t("shop.card.fixed")}
      </p>
      {payment && !payment.fixed && (
        <>
          <div className="out-line">
            {(
              [
                ["shop.card.key", key, setKey, payment.card],
                ["shop.card.secret", secret, setSecret, payment.webhook],
              ] as const
            ).map(([label, value, change, known]) => (
              <Input
                key={label}
                type="password"
                autoComplete="off"
                aria-label={t(label)}
                placeholder={known ? "••••••••" : t(label)}
                value={value}
                onChange={change}
              />
            ))}
            <Button
              size="sm"
              disabled={!key && !secret}
              onClick={() =>
                void api("PUT", "store/keys", {
                  ...(key ? { key } : {}),
                  ...(secret ? { webhookSecret: secret } : {}),
                }).then(
                  () => {
                    setKey("");
                    setSecret("");
                    void changed();
                  },
                  (error) => notify(errorText(error), "error"),
                )
              }
            >
              {t("shop.save")}
            </Button>
          </div>
          <p className="insp-note">{t("shop.card.hook", { url: state?.webhook ?? "" })}</p>
        </>
      )}
    </section>
  );
}

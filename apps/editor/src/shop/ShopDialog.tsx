import { type StoreSettings, siteStore } from "@pagestead/doc";
import { Button, Dialog, Select, Tabs } from "@pagestead/ui";
import { useCallback, useEffect, useState } from "react";
import { closeContent, openContent } from "../content/state.ts";
import { api, errorText, hasEngine } from "../engine.ts";
import { t } from "../i18n.ts";
import { dispatchAll, getDoc, notify, useDoc } from "../session.ts";
import { Orders, type Summary } from "./Orders.tsx";
import { SellSettings } from "./SellSettings.tsx";
import { Stock, type StockProduct } from "./Stock.tsx";
import { closeShop, useShopOpen } from "./state.ts";
import { storeSteps } from "./steps.ts";
import "../outreach/outreach.css";
import "./shop.css";

export interface ShopState {
  on: true;
  payment: { card: boolean; test: boolean; webhook: boolean; fixed: boolean };
  summary: Summary;
  products: StockProduct[];
  webhook: string;
}

const CURRENCIES =
  "AED AUD BDT BRL CAD CHF CNY CZK DKK EUR GBP HKD HUF IDR ILS INR JPY KES KRW LKR MXN MYR NGN NOK NPR NZD PHP PKR PLN RON SAR SEK SGD THB TRY TWD USD VND ZAR".split(
    " ",
  );
export const currencyOptions = CURRENCIES.map((value) => ({
  value,
  label: `${value} · ${new Intl.DisplayNames(["en"], { type: "currency" }).of(value) ?? value}`,
}));

export function ShopDialog() {
  return useShopOpen() ? <OpenDialog /> : null;
}

function OpenDialog() {
  const store = siteStore({ site: useDoc((doc) => doc.site) });
  return (
    <Dialog
      open
      onClose={closeShop}
      className="out-dialog"
      title={t("shop.open")}
      description={t("shop.text")}
      data-testid="shop-dialog"
    >
      {store ? <Shop store={store} /> : <Start />}
    </Dialog>
  );
}

function Start() {
  const [currency, setCurrency] = useState("USD");
  return (
    <div className="out-body">
      <p className="insp-note">{t("shop.start.text")}</p>
      <div className="out-bar">
        <Select
          ariaLabel={t("shop.currency")}
          value={currency}
          options={currencyOptions}
          onChange={setCurrency}
          data-testid="shop-currency"
        />
        <Button
          variant="primary"
          onClick={() => {
            if (!dispatchAll(storeSteps(getDoc(), currency))) return;
            const { collection } = siteStore(getDoc())!;
            closeShop();
            closeContent();
            openContent(collection);
          }}
          data-testid="shop-start"
        >
          {t("shop.start")}
        </Button>
      </div>
    </div>
  );
}

function Shop({ store }: { store: StoreSettings }) {
  const [state, setState] = useState<ShopState | null>(null);
  const [asked, setAsked] = useState(!hasEngine());
  const [tab, setTab] = useState("orders");
  const load = useCallback(async () => {
    if (!hasEngine()) return;
    try {
      const answer = await api<ShopState | { on: false }>("GET", "store");
      setState(answer.on ? answer : null);
    } catch (error) {
      notify(errorText(error), "error");
    }
    setAsked(true);
  }, []);
  useEffect(() => void load(), [load]);
  if (!asked) return null;
  const shown = state ? tab : "settings";
  return (
    <>
      {state ? (
        <Tabs
          value={tab}
          onChange={setTab}
          items={(["orders", "products", "settings"] as const).map((value) => ({
            value,
            label: t(`shop.tab.${value}`),
          }))}
        />
      ) : (
        <p className="insp-note">{t("shop.off")}</p>
      )}
      <div className="out-body ui-scroll">
        {state && shown === "orders" && <Orders summary={state.summary} changed={load} />}
        {state && shown === "products" && <Stock products={state.products} changed={load} />}
        {shown === "settings" && <SellSettings store={store} state={state} changed={load} />}
      </div>
    </>
  );
}

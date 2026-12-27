import { formatMoney, minorUnits } from "@pagestead/doc";
import { Button, Input } from "@pagestead/ui";
import { ArrowLeft, Download } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, engineSite, errorText } from "../engine.ts";
import { t } from "../i18n.ts";
import { notify } from "../session.ts";
import { Confirm } from "../theme/shared.tsx";

export interface Summary {
  days: number;
  count: number;
  toSend: number;
  toPay: number;
  totals: { currency: string; amount: number }[];
}
interface Order {
  id: string;
  number: number;
  status: "open" | "waiting" | "paid" | "sent" | "cancelled";
  method: string;
  paid: boolean;
  email: string;
  name: string;
  address: Record<"line1" | "line2" | "postcode" | "city" | "region" | "country", string> | null;
  note: string;
  items: { title: string; variant: string; quantity: number; price: number; digital: boolean }[];
  currency: string;
  shipping: number;
  shippingName: string;
  tax: number;
  discount: number;
  total: number;
  refunded: number;
  tracking: string;
  at: string;
}

const statusOf = (order: Order) =>
  t(
    `shop.status.${order.refunded > 0 && order.refunded >= order.total ? "refunded" : order.status}`,
  );
const fail = (error: unknown) => notify(errorText(error), "error");

export function Orders({ summary, changed }: { summary: Summary; changed(): Promise<void> }) {
  const [search, setSearch] = useState("");
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [more, setMore] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const load = useCallback(
    async (before?: number) => {
      const query = new URLSearchParams({ search, ...(before ? { before: String(before) } : {}) });
      try {
        const found = await api<{ orders: Order[]; more: boolean }>("GET", `store/orders?${query}`);
        setOrders((known) => (before ? [...(known ?? []), ...found.orders] : found.orders));
        setMore(found.more);
      } catch (error) {
        fail(error);
      }
    },
    [search],
  );
  useEffect(() => {
    const timer = setTimeout(() => void load(), 200);
    return () => clearTimeout(timer);
  }, [load]);
  const order = orders?.find(({ id }) => id === chosen);
  if (order)
    return (
      <OneOrder
        order={order}
        back={() => setChosen(null)}
        update={(next) => {
          setOrders((known) => known?.map((each) => (each.id === next.id ? next : each)) ?? null);
          void changed();
        }}
      />
    );
  const amount = summary.totals.map((each) => formatMoney(each.amount, each.currency)).join(" + ");
  return (
    <>
      <p className="insp-note" data-testid="shop-summary">
        {[
          t("shop.sum", { count: summary.count, days: summary.days, amount: amount || "0" }),
          ...(summary.toSend > 0 ? [t("shop.sum.send", { count: summary.toSend })] : []),
          ...(summary.toPay > 0 ? [t("shop.sum.pay", { count: summary.toPay })] : []),
        ].join(" · ")}
      </p>
      <div className="out-bar">
        <Input
          type="search"
          aria-label={t("shop.search")}
          placeholder={t("shop.search")}
          value={search}
          onChange={setSearch}
        />
        <a
          className="ui-btn ui-btn--sm ui-btn--ghost"
          href={`/_api/store/orders.csv?site=${encodeURIComponent(engineSite() ?? "")}`}
          download
        >
          <Download size={12} /> {t("shop.export")}
        </a>
      </div>
      {orders?.length === 0 && <p className="insp-note">{t("shop.none")}</p>}
      <ul className="out-list">
        {orders?.map((each) => (
          <li key={each.id}>
            <button type="button" onClick={() => setChosen(each.id)} data-testid="shop-order">
              <strong>
                {each.number} · {each.name || each.email}
              </strong>
              <small>
                {each.items.map(({ quantity, title }) => `${quantity} × ${title}`).join(", ")}
              </small>
            </button>
            <small>{new Date(each.at).toLocaleDateString()}</small>
            <small>{statusOf(each)}</small>
            <span>{formatMoney(each.total, each.currency)}</span>
          </li>
        ))}
      </ul>
      {more && (
        <Button size="sm" variant="ghost" onClick={() => void load(orders?.at(-1)?.number)}>
          {t("shop.more")}
        </Button>
      )}
    </>
  );
}

function OneOrder(props: { order: Order; back(): void; update(order: Order): void }) {
  const { order, back, update } = props;
  const [tracking, setTracking] = useState(order.tracking);
  const [asking, setAsking] = useState<"cancel" | "refund" | null>(null);
  const left = order.total - order.refunded;
  const units = minorUnits(order.currency);
  const [amount, setAmount] = useState("");
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  const money = (value: number) => formatMoney(value, order.currency);
  const act = async (what: string, body: object = {}) => {
    setBusy(true);
    try {
      update(await api<Order>("POST", `store/orders/${order.id}/${what}`, body));
      setAsking(null);
    } catch (error) {
      fail(error);
    }
    setBusy(false);
  };
  const { address } = order;
  const rows: [string, string][] = [
    ...order.items.map((item): [string, string] => [
      `${item.quantity} × ${item.title}${item.variant ? ` (${item.variant})` : ""}`,
      money(item.price * item.quantity),
    ]),
    ...(order.shippingName || order.shipping
      ? [[order.shippingName || t("shop.shipping"), money(order.shipping)] as [string, string]]
      : []),
    ...(order.discount
      ? [[t("shop.discount"), `−${money(order.discount)}`] as [string, string]]
      : []),
    ...(order.tax ? [[t("shop.tax"), money(order.tax)] as [string, string]] : []),
    [t("shop.total"), money(order.total)],
    ...(order.refunded ? [[t("shop.refunded"), money(order.refunded)] as [string, string]] : []),
  ];
  return (
    <>
      <div className="out-bar">
        <Button size="sm" variant="ghost" onClick={back}>
          <ArrowLeft size={12} /> {t("shop.back")}
        </Button>
        <strong>{t("shop.order", { number: order.number })}</strong>
        <span className="topbar-spacer" />
        <span data-testid="shop-status">{statusOf(order)}</span>
      </div>
      <div className="shop-order">
        <dl>
          {rows.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <address>
          <strong>{order.name}</strong>
          <a href={`mailto:${order.email}`}>{order.email}</a>
          {address &&
            [
              address.line1,
              address.line2,
              `${address.postcode} ${address.city}`.trim(),
              address.region,
              address.country,
            ]
              .filter(Boolean)
              .map((line) => <span key={line}>{line}</span>)}
          {order.note && (
            <span>
              {t("shop.note")}: {order.note}
            </span>
          )}
        </address>
      </div>
      {(order.status === "paid" || order.status === "sent" || order.status === "waiting") &&
        order.items.some(({ digital }) => !digital) && (
          <div className="out-bar">
            <Input
              aria-label={t("shop.tracking")}
              placeholder={t("shop.tracking")}
              value={tracking}
              onChange={setTracking}
            />
            <Button
              size="sm"
              disabled={busy || (order.status === "sent" && tracking === order.tracking)}
              onClick={() => void act("sent", { tracking })}
              data-testid="shop-sent"
            >
              {t("shop.mark.sent")}
            </Button>
          </div>
        )}
      <div className="out-bar">
        {order.status === "waiting" && (
          <>
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => void act("paid")}
              data-testid="shop-paid"
            >
              {t("shop.mark.paid")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking("cancel")}>
              {t("shop.cancel")}
            </Button>
          </>
        )}
        {order.paid && left > 0 && asking !== "refund" && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setAmount(String(left / units));
              setAsking("refund");
            }}
            data-testid="shop-refund"
          >
            {t("shop.refund")}
          </Button>
        )}
      </div>
      {asking === "refund" && (
        <div className="shop-box">
          <p className="insp-note">
            {t(order.method === "card" ? "shop.refund.card" : "shop.refund.later")}
          </p>
          <label className="shell-check">
            <input
              type="checkbox"
              checked={restock}
              onChange={(event) => setRestock(event.target.checked)}
            />
            <span>{t("shop.refund.stock")}</span>
          </label>
          <div className="out-bar">
            <Input
              aria-label={t("shop.refund.amount")}
              prefix={order.currency}
              inputMode="decimal"
              value={amount}
              onChange={setAmount}
              data-testid="shop-refund-amount"
            />
            <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>
              {t("theme.cancel")}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={busy || !(Number(amount.replace(",", ".")) > 0)}
              onClick={() =>
                void act("refund", {
                  amount: Math.round(Number(amount.replace(",", ".")) * units),
                  restock,
                })
              }
              data-testid="shop-refund-confirm"
            >
              {t("shop.refund")}
            </Button>
          </div>
        </div>
      )}
      <Confirm
        open={asking === "cancel"}
        title={t("shop.cancel")}
        description={t("shop.cancel.text")}
        confirm={t("shop.cancel")}
        onClose={() => setAsking(null)}
        onConfirm={() => void act("cancel")}
      />
    </>
  );
}

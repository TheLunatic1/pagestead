import type { Permission } from "@pagestead/commands";
import {
  cartPage,
  FORM_EMAIL,
  formatMoney,
  localPath,
  STORE_CHECKOUT,
  STORE_PATH,
  siteStore,
} from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { readCookie } from "./auth.ts";
import { cells } from "./form-inbox.ts";
import { Limits } from "./limits.ts";
import { escapeHtml, plainPage, SIGN_IN_HEADERS, sentPage } from "./sign-in-pages.ts";
import {
  type CartItem,
  type CartLine,
  MAX_LINES,
  MAX_QUANTITY,
  type Order,
  type Store,
  StoreError,
} from "./store.ts";
import type { CartMessage } from "./store-page.ts";
import { StripeError } from "./stripe.ts";

/**
 * Buying, and the Studio's half of the store. A visitor needs no script: every step is a form.
 * The cart is a cookie that holds what and how many; what it costs is looked up every time.
 */

export const CART_COOKIE = "cms_cart";
/** The order somebody is paying, so that going back does not hold its goods. */
const ORDER_COOKIE = "cms_order";
const ORDERS_PER_ADDRESS = 20;

export interface StoreRoutesEnv {
  Variables: { site: { readonly doc: Document; readonly name: string } };
}

export interface StoreRouteDeps<E extends StoreRoutesEnv> {
  need(permission: Permission): MiddlewareHandler<E>;
  errorBody(code: string, message: string): { error: { code: string; message: string } };
  readJson(c: Context<E>): Promise<unknown>;
  site: { readonly doc: Document; readonly name: string };
  /** Only where the site is public. */
  store: Store | undefined;
  address(c: Context<E>): string | null;
  homeOf(c: Context<E>): string | undefined;
  secure(c: Context<E>): boolean;
}

export function readCart(headers: Headers): CartItem[] {
  try {
    const list = JSON.parse(
      decodeURIComponent(readCookie(headers.get("cookie"), CART_COOKIE) ?? "[]"),
    ) as unknown;
    if (!Array.isArray(list)) return [];
    return list.slice(0, MAX_LINES).flatMap((item) => {
      if (!Array.isArray(item)) return [];
      const [product, variant, quantity] = item;
      return typeof product === "string" &&
        typeof variant === "string" &&
        Number.isInteger(quantity) &&
        quantity > 0
        ? [{ product, variant, quantity: Math.min(quantity, MAX_QUANTITY) }]
        : [];
    });
  } catch {
    return [];
  }
}

const text = (value: unknown, most: number) =>
  typeof value === "string" ? value.trim().slice(0, most) : "";

export function registerStoreRoutes<E extends StoreRoutesEnv>(
  host: Hono<E>,
  deps: StoreRouteDeps<E>,
): void {
  const app = host as unknown as Hono<StoreRoutesEnv>;
  const { need, errorBody, readJson, site, store, address, homeOf, secure } =
    deps as unknown as StoreRouteDeps<StoreRoutesEnv>;
  type C = Context<StoreRoutesEnv>;
  const cookie = (c: C, name: string, value: string, seconds: number) =>
    c.header(
      "Set-Cookie",
      `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure(c) ? "; Secure" : ""}`,
      { append: true },
    );
  const say = (c: C, title: string, about: string, status: 200 | 404) =>
    c.body(
      sentPage({ title, text: about, siteName: site.name, back: "/" }),
      status,
      SIGN_IN_HEADERS,
    );

  if (store) {
    const orders = new Limits();
    app.use(`${STORE_PATH}*`, bodyLimit({ maxSize: 256 * 1024 }));
    app.use(`${STORE_PATH}*`, async (c, next) => {
      c.header("Cache-Control", "private, no-store");
      await next();
    });

    /** The cart's page, in the language of the page somebody came from. */
    const cartAt = (c: C): string => {
      const page = cartPage(site.doc) ?? "/";
      try {
        const from = new URL(c.req.header("referer") ?? "").pathname;
        const [, first = ""] = from.split("/");
        const languages = site.doc.site.site?.settings.languages as
          | { others?: { code?: string }[] }
          | undefined;
        if (languages?.others?.some(({ code }) => code === first)) return localPath(first, page);
      } catch {
        // Nobody said where they came from.
      }
      return page;
    };
    const toCart = (c: C, code?: CartMessage) =>
      c.redirect(`${encodeURI(cartAt(c))}${code ? `?cart=${code}` : ""}`, 303);
    const keep = (c: C, items: CartItem[]): boolean => {
      const value = encodeURIComponent(
        JSON.stringify(items.map(({ product, variant, quantity }) => [product, variant, quantity])),
      );
      // Browsers drop a larger one without a word, and the cart with it.
      if (items.length > MAX_LINES || value.length > 3800) return false;
      cookie(c, CART_COOKIE, value, items.length > 0 ? 30 * 24 * 60 * 60 : 0);
      return true;
    };
    const cartOf = (c: C) => store.cart(readCart(c.req.raw.headers));

    app.post(`${STORE_PATH}add`, async (c) => {
      const form = await c.req.parseBody();
      const item = {
        product: text(form.product, 100),
        variant: text(form.variant, 200),
        quantity: Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(Number(form.quantity)) || 1)),
      };
      const [line] = store.cart([item]);
      if (!line) return toCart(c, "gone");
      if (line.left === 0) return toCart(c, "left");
      const cart = readCart(c.req.raw.headers);
      const same = cart.find((e) => e.product === item.product && e.variant === item.variant);
      const wanted = (same?.quantity ?? 0) + item.quantity;
      const quantity = Math.min(wanted, line.left ?? MAX_QUANTITY, MAX_QUANTITY);
      if (same) same.quantity = quantity;
      else cart.push({ ...item, quantity });
      if (!keep(c, cart)) return toCart(c, "full");
      return toCart(c, quantity < wanted ? "left" : "added");
    });

    // A new number for a line; none takes it out.
    app.post(`${STORE_PATH}set`, async (c) => {
      const form = await c.req.parseBody();
      const quantity = Math.trunc(Number(form.quantity));
      const cart = readCart(c.req.raw.headers).flatMap((item) => {
        if (item.product !== form.product || item.variant !== (form.variant ?? "")) return [item];
        return quantity > 0 ? [{ ...item, quantity: Math.min(quantity, MAX_QUANTITY) }] : [];
      });
      keep(c, cart);
      return toCart(c);
    });

    const fail = (c: C, error: unknown) => {
      if (error instanceof StoreError && ["left", "empty", "closed"].includes(error.code))
        return toCart(c, error.code as CartMessage);
      if (!(error instanceof StripeError)) throw error;
      console.error(`checkout: ${error.message}`);
      return toCart(c, "pay");
    };
    /** By card at once, when there is no other way to pay. */
    const byCard = async (c: C, cart: CartLine[]) => {
      if (!orders.allow(address(c) ?? "", ORDERS_PER_ADDRESS)) return toCart(c, "many");
      const home = homeOf(c);
      if (!home) return toCart(c, "closed");
      try {
        await store.abandon(readCookie(c.req.header("cookie") ?? null, ORDER_COOKIE));
        const { url, token } = await store.byCard(cart, home, encodeURI(cartAt(c)));
        cookie(c, ORDER_COOKIE, token, 24 * 60 * 60);
        return c.redirect(url, 303);
      } catch (error) {
        return fail(c, error);
      }
    };
    const checkout = (
      c: C,
      cart: CartLine[],
      error?: string,
      given: Record<string, unknown> = {},
    ) =>
      c.body(
        checkoutPage(site.doc, store, cart, { error, given, back: encodeURI(cartAt(c)) }),
        error ? 400 : 200,
        {
          ...SIGN_IN_HEADERS,
          // Its form can lead to the payment page.
          "Content-Security-Policy": SIGN_IN_HEADERS["Content-Security-Policy"]!.replace(
            "form-action 'self'",
            "form-action 'self' https:",
          ),
        },
      );

    app.post(STORE_CHECKOUT, async (c) => {
      const cart = cartOf(c);
      if (cart.length === 0) return toCart(c, "empty");
      const settings = siteStore(site.doc);
      const form = await c.req.parseBody();
      if (form.pay === "card" || (settings && !settings.later.on)) return byCard(c, cart);
      if (form.pay !== "later") return checkout(c, cart);
      if (!orders.allow(address(c) ?? "", ORDERS_PER_ADDRESS)) return toCart(c, "many");
      const read = (name: string, most = 200) => text(form[name], most).replace(/[\r\n]+/g, " ");
      const buyer = { email: read("email"), name: read("name") };
      if (!FORM_EMAIL.test(buyer.email) || !buyer.name)
        return checkout(c, cart, "Please fill in your name and email address.", form);
      const sent = cart.some(({ digital }) => !digital);
      const place = {
        line1: read("line1"),
        line2: read("line2"),
        postcode: read("postcode", 20),
        city: read("city"),
        region: read("region"),
        country: read("country", 60),
      };
      if (sent && (!place.line1 || !place.city))
        return checkout(c, cart, "Please fill in where to send it.", form);
      try {
        const token = store.later(cart, {
          ...buyer,
          address: sent ? place : null,
          note: text(form.note, 1000),
          shipping: Number(form.shipping) || 0,
        });
        keep(c, []);
        return c.redirect(`${STORE_PATH}order/${token}`, 303);
      } catch (error) {
        return fail(c, error);
      }
    });

    app.get(`${STORE_PATH}order/:token`, async (c) => {
      const token = c.req.param("token");
      const found = await store.byToken(token);
      if (!found) return say(c, "No such order", "Please check the link.", 404);
      if (
        found.order.status !== "open" &&
        readCookie(c.req.header("cookie") ?? null, ORDER_COOKIE) === token
      ) {
        if (found.order.paid) keep(c, []);
        cookie(c, ORDER_COOKIE, "", 0);
      }
      return c.body(orderPage(site, found.order, found.files, token), 200, SIGN_IN_HEADERS);
    });

    app.get(`${STORE_PATH}order/:token/:file`, async (c) => {
      const found = await store.byToken(c.req.param("token"));
      const file = found?.files.find(({ id }) => id === c.req.param("file"));
      if (!file) return say(c, "No such file", "Please check the link.", 404);
      return new Response(Bun.file(store.fileAt(file.id)), {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    });

    app.post(`${STORE_PATH}stripe`, async (c) => {
      const known = await store.webhook(await c.req.text(), c.req.header("stripe-signature"));
      return known ? c.json({ ok: true }) : c.json(errorBody("bad_signature", "not signed"), 400);
    });
  } else
    app.all(`${STORE_PATH}*`, (c) =>
      say(c, "The store is not open here", "It takes orders where the site is public.", 404),
    );

  // --- For the people of the store ----------------------------------------------------------

  const off = (c: C) =>
    c.json(errorBody("not_found", "the store runs where the site is public"), 404);
  const attempt = async (c: C, work: (store: Store) => unknown) => {
    if (!store) return off(c);
    try {
      return c.json((await work(store)) as object);
    } catch (error) {
      if (error instanceof StoreError)
        return c.json(errorBody(error.code, error.message), error.code === "not_found" ? 404 : 400);
      if (error instanceof StripeError) return c.json(errorBody("stripe", error.message), 502);
      throw error;
    }
  };
  const body = async (c: C) => (await readJson(c)) as Record<string, unknown>;
  const isAdmin = need("admin");

  app.get("/_api/store", isAdmin, (c) =>
    c.json(
      store
        ? {
            on: true,
            payment: store.payment(),
            summary: store.summary(),
            products: store.products(),
            webhook: `${homeOf(c) ?? ""}${STORE_PATH}stripe`,
          }
        : { on: false },
    ),
  );
  app.get("/_api/store/orders", isAdmin, (c) =>
    attempt(c, (store) =>
      store.orders({
        search: c.req.query("search"),
        ...(c.req.query("before") ? { before: Number(c.req.query("before")) } : {}),
      }),
    ),
  );
  app.get("/_api/store/orders.csv", isAdmin, (c) => {
    if (!store) return off(c);
    const rows: string[][] = [
      [
        "number",
        "date",
        "status",
        "name",
        "email",
        "address",
        "items",
        "total",
        "refunded",
        "currency",
      ],
    ];
    let before: number | undefined;
    for (;;) {
      const page = store.orders(before === undefined ? {} : { before });
      for (const order of page.orders)
        rows.push([
          String(order.number),
          order.at,
          order.status,
          order.name,
          order.email,
          addressLines(order).join(", "),
          order.items.map(itemLine).join("; "),
          formatMoney(order.total, order.currency),
          formatMoney(order.refunded, order.currency),
          order.currency,
        ]);
      before = page.orders.at(-1)?.number;
      if (!page.more) break;
    }
    return c.body(cells(rows), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="orders.csv"',
    });
  });
  app.post("/_api/store/orders/:id/:what", isAdmin, async (c) => {
    const { id, what } = c.req.param();
    const given = await body(c);
    return attempt(c, (store) => {
      if (what === "paid") return store.markPaid(id);
      if (what === "sent") return store.markSent(id, text(given.tracking, 500));
      if (what === "cancel") return store.cancel(id);
      if (what === "refund") return store.refund(id, Number(given.amount), given.restock === true);
      throw new StoreError("not_found", "there is no such thing to do");
    });
  });
  app.put("/_api/store/stock", isAdmin, async (c) => {
    const { product, variant, count } = await body(c);
    return attempt(c, (store) => {
      if (count !== null && !(Number.isInteger(count) && Number(count) >= 0))
        throw new StoreError("invalid", "a stock is a whole number");
      store.setStock(text(product, 100), text(variant, 200), count as number | null);
      return { products: store.products() };
    });
  });
  app.put("/_api/store/keys", isAdmin, async (c) => {
    const given = await body(c);
    return attempt(c, async (store) => {
      await store.setKeys({
        ...(typeof given.key === "string" ? { key: given.key.trim() } : {}),
        ...(typeof given.webhookSecret === "string"
          ? { webhookSecret: given.webhookSecret.trim() }
          : {}),
      });
      return { payment: store.payment() };
    });
  });
  app.post("/_api/store/files", isAdmin, async (c) => {
    const { product, name, size } = await body(c);
    return attempt(c, (store) => store.addFile(text(product, 100), text(name, 200), Number(size)));
  });
  app.put("/_api/store/files/:id", isAdmin, async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    return attempt(c, (store) =>
      store.addPiece(c.req.param("id")!, Number(c.req.query("at")), bytes),
    );
  });
  app.delete("/_api/store/files/:id", isAdmin, (c) =>
    attempt(c, async (store) => {
      await store.removeFile(c.req.param("id")!);
      return { ok: true };
    }),
  );
}

// --- Pages of the Engine's own ------------------------------------------------------------------

const itemLine = ({ quantity, title, variant }: Order["items"][number]) =>
  `${quantity} × ${title}${variant ? ` (${variant})` : ""}`;
const addressLines = ({ address }: Pick<Order, "address">) =>
  address
    ? [
        address.line1,
        address.line2,
        `${address.postcode} ${address.city}`.trim(),
        address.region,
        address.country,
      ].filter(Boolean)
    : [];
const rowsOf = (rows: [string, string][]) =>
  `<dl>${rows.map(([name, value]) => `<div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`;

function checkoutPage(
  doc: Document,
  store: Store,
  cart: CartLine[],
  {
    error,
    given,
    back,
  }: { error?: string | undefined; given: Record<string, unknown>; back: string },
): string {
  const { currency, later } = siteStore(doc)!;
  const money = (amount: number) => formatMoney(amount, currency);
  const goods = cart.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
  const shipping = store.shippingFor(cart);
  const field = (name: string, label: string, autocomplete: string, more = "") =>
    `<label>${label}<input name="${name}" autocomplete="${autocomplete}" value="${escapeHtml(text(given[name], 200))}" ${more}></label>`;
  const send = cart.some(({ digital }) => !digital)
    ? field("line1", "Address", "address-line1", "required") +
      field("line2", "Apartment, floor (optional)", "address-line2") +
      field("postcode", "Postal code", "postal-code") +
      field("city", "City", "address-level2", "required") +
      field("region", "State or region", "address-level1") +
      field("country", "Country", "country-name", "required")
    : "";
  const ways =
    shipping.length > 0
      ? `<label>Shipping<select name="shipping">${shipping
          .map(
            ({ name, price }, i) =>
              `<option value="${i}"${String(i) === given.shipping ? " selected" : ""}>${escapeHtml(name)}: ${escapeHtml(price === 0 ? "free" : money(price))}</option>`,
          )
          .join("")}</select></label>`
      : "";
  const card = store.payment().card
    ? `<form method="post" action="${STORE_CHECKOUT}"><button name="pay" value="card">Pay by card</button></form><p class="or">or</p>`
    : "";
  return plainPage(
    "Checkout",
    rowsOf([
      ...cart.map((line): [string, string] => [itemLine(line), money(line.price * line.quantity)]),
      ["Goods", money(goods)],
    ]) +
      `${error ? `<div role="alert">${escapeHtml(error)}</div>` : ""}${card}` +
      `<form method="post" action="${STORE_CHECKOUT}"><input type="hidden" name="pay" value="later">` +
      field("name", "Your name", "name", "required") +
      field("email", "Email", "email", 'type="email" required') +
      send +
      ways +
      `<label>Note (optional)<input name="note" autocomplete="off" value="${escapeHtml(text(given.note, 1000))}"></label>` +
      `${later.text ? `<p>${escapeHtml(later.text)}</p>` : ""}<button>Place the order</button></form>` +
      `<nav><a href="${escapeHtml(back)}">Back to the cart</a></nav>`,
  );
}

function orderPage(
  site: { readonly doc: Document; readonly name: string },
  order: Order,
  files: { id: string; name: string }[],
  token: string,
): string {
  const money = (amount: number) => formatMoney(amount, order.currency);
  const [title, about] =
    order.status === "open"
      ? [
          "Waiting for your payment",
          "This page will say when it has arrived. Load it again in a moment.",
        ]
      : order.status === "cancelled"
        ? order.refunded > 0
          ? ["Your order was refunded", "The money is on its way back to you."]
          : ["This order was called off", "Nothing was charged."]
        : order.status === "waiting"
          ? ["Thank you for your order", siteStore(site.doc)?.later.text ?? ""]
          : order.status === "sent"
            ? ["Your order is on its way", order.tracking]
            : ["Thank you for your order", "Your payment has arrived."];
  const rows: [string, string][] = order.items.map((item) => [
    itemLine(item),
    money(item.price * item.quantity),
  ]);
  if (order.shippingName || order.shipping > 0)
    rows.push([order.shippingName || "Shipping", money(order.shipping)]);
  if (order.discount > 0) rows.push(["Discount", `−${money(order.discount)}`]);
  if (order.tax > 0) rows.push(["Tax", money(order.tax)]);
  rows.push(["Total", money(order.total)]);
  if (order.refunded > 0) rows.push(["Given back", money(order.refunded)]);
  const sentTo = [order.name, ...addressLines(order)].filter(Boolean);
  return plainPage(
    title!,
    `<p>${escapeHtml(about!)}</p><p>Order ${order.number}</p>${rowsOf(rows)}` +
      (sentTo.length > 1 ? `<p>${sentTo.map(escapeHtml).join("<br>")}</p>` : "") +
      (files.length > 0
        ? `<p>${files.map(({ id, name }) => `<a class="file" href="${STORE_PATH}order/${token}/${id}">Download ${escapeHtml(name)}</a>`).join("")}</p>`
        : "") +
      `<nav><a href="/">Back to ${escapeHtml(site.name || "the site")}</a></nav>`,
  );
}

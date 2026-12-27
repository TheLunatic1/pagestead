import { Database } from "bun:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { appendFile, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  FORM_EMAIL,
  formatMoney,
  getRecord,
  type Product,
  productOf,
  type StoreSettings,
  siteProducts,
  siteStore,
  toMinor,
} from "@pagestead/doc";
import type { Document } from "@pagestead/schema";
import { writeAtomic } from "./files.ts";
import type { SendMail } from "./mail.ts";
import { Stripe, type StripeAddress, StripeError, type StripeSession } from "./stripe.ts";

/**
 * Orders, stock and files for sale: `.cms/store.db` and `.cms/store/`, never in the repo.
 *
 * Prices are always read from the site when an order is made; a visitor's cart only says what
 * and how many. Stock is taken the moment an order is made and given back when it comes to
 * nothing, so the last one is never sold twice.
 */

export class StoreError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface CartItem {
  product: string;
  variant: string;
  quantity: number;
}

export interface CartLine extends CartItem {
  title: string;
  image: string;
  /** Of one, in the smallest coin. */
  price: number;
  digital: boolean;
  /** Undefined when nobody counts. */
  left: number | undefined;
}

/**
 * `open`: at the payment page. `waiting`: to be paid some other way. `cancelled`: came to
 * nothing, or was called off. How much was given back is in `refunded`.
 */
export type OrderStatus = "open" | "waiting" | "paid" | "sent" | "cancelled";

export interface OrderAddress {
  line1: string;
  line2: string;
  postcode: string;
  city: string;
  region: string;
  country: string;
}

export interface Order {
  id: string;
  number: number;
  status: OrderStatus;
  /** "card" or "later". */
  method: string;
  paid: boolean;
  email: string;
  name: string;
  address: OrderAddress | null;
  note: string;
  items: {
    product: string;
    variant: string;
    title: string;
    quantity: number;
    price: number;
    digital: boolean;
  }[];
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

interface Row {
  id: string;
  seq: number;
  token: string;
  status: OrderStatus;
  method: string;
  paid: number;
  body: string;
  session: string | null;
  payment: string | null;
  refunded: number;
  at: string;
  made: number;
}
type Body = Omit<Order, "id" | "number" | "status" | "method" | "paid" | "refunded" | "at">;

export interface StoredFile {
  id: string;
  product: string;
  name: string;
  size: number;
}

export interface OrderEvent {
  number: number;
  name: string;
  email: string;
  total: string;
  items: string;
}

export interface StoreOptions {
  site: { readonly name: string; readonly doc: Document };
  sendMail?: SendMail | undefined;
  homeOf(): string | undefined;
  env?: Record<string, string | undefined>;
  onOrder?(order: OrderEvent): void;
  now?: () => number;
}

export const MAX_LINES = 50;
export const MAX_QUANTITY = 99;
export const ORDERS_PAGE = 100;
export const MAX_STORE_FILE = 2 * 1024 * 1024 * 1024;
/** Stripe closes a payment page no sooner than after half an hour. */
const OPEN_FOR = 35 * 60_000;
const SWEEP_MS = 60_000;
const FIRST_NUMBER = 1000;

/** Everywhere Stripe takes an address. */
const COUNTRIES =
  "AC AD AE AF AG AI AL AM AO AQ AR AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CV CW CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MK ML MM MN MO MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PY QA RE RO RS RU RW SA SB SC SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SZ TA TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VN VU WF WS XK YE YT ZA ZM ZW".split(
    " ",
  );

const parse = <T>(text: string): T => JSON.parse(text) as T;

export class Store {
  private open: Database | undefined;
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private sweeping: Promise<void> | undefined;
  private readonly settling = new Map<string, Promise<Order | undefined>>();
  private readonly refunding = new Set<string>();

  constructor(
    /** The site's `.cms` folder. */
    private readonly dir: string,
    private readonly options: StoreOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
    this.timer.unref();
  }

  private db(create: true): Database;
  private db(create?: false): Database | undefined;
  private db(create = false): Database | undefined {
    const file = join(this.dir, "store.db");
    if (this.open || (!create && !existsSync(file))) return this.open;
    mkdirSync(dirname(file), { recursive: true });
    const db = new Database(file, { create: true, strict: true });
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA busy_timeout = 5000");
    db.run(`CREATE TABLE IF NOT EXISTS orders (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      token TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      method TEXT NOT NULL,
      paid INTEGER NOT NULL DEFAULT 0,
      body TEXT NOT NULL,
      session TEXT UNIQUE,
      payment TEXT,
      refunded INTEGER NOT NULL DEFAULT 0,
      at TEXT NOT NULL,
      made INTEGER NOT NULL
    )`);
    db.run("CREATE INDEX IF NOT EXISTS orders_status ON orders (status)");
    db.run(`CREATE TABLE IF NOT EXISTS stock (
      product TEXT NOT NULL,
      variant TEXT NOT NULL,
      count INTEGER NOT NULL CHECK (count >= 0),
      PRIMARY KEY (product, variant)
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      product TEXT NOT NULL,
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      whole INTEGER NOT NULL
    )`);
    this.open = db;
    return db;
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    await this.sweeping;
    this.open?.close();
    this.open = undefined;
  }

  // --- Keys ---------------------------------------------------------------------------------

  private get keyFile() {
    return join(this.dir, "store.json");
  }

  private keys(): { key: string; webhookSecret: string; fixed: boolean } {
    const { env = {} } = this.options;
    if (env.CMS_STRIPE_KEY)
      return {
        key: env.CMS_STRIPE_KEY,
        webhookSecret: env.CMS_STRIPE_WEBHOOK_SECRET ?? "",
        fixed: true,
      };
    try {
      const saved = parse<Record<string, unknown>>(readFileSync(this.keyFile, "utf8"));
      const read = (name: string) => (typeof saved[name] === "string" ? saved[name] : "");
      return { key: read("key"), webhookSecret: read("webhookSecret"), fixed: false };
    } catch {
      return { key: "", webhookSecret: "", fixed: false };
    }
  }

  /** What may be said about the keys: never what they are. */
  payment(): { card: boolean; test: boolean; webhook: boolean; fixed: boolean } {
    const { key, webhookSecret, fixed } = this.keys();
    return { card: key !== "", test: /_test_/.test(key), webhook: webhookSecret !== "", fixed };
  }

  /** "" removes a key; left out, it stays as it is. */
  async setKeys(given: { key?: string; webhookSecret?: string }): Promise<void> {
    const { fixed, ...known } = this.keys();
    if (fixed) throw new StoreError("fixed", "the key is set where the server is started");
    if (given.key && !/^(?:sk|rk)_(?:live|test)_[A-Za-z0-9]+$/.test(given.key))
      throw new StoreError("invalid", 'a secret key of Stripe begins with "sk_" or "rk_"');
    if (given.webhookSecret && !/^whsec_[A-Za-z0-9+/=]+$/.test(given.webhookSecret))
      throw new StoreError("invalid", 'a signing secret of Stripe begins with "whsec_"');
    await mkdir(this.dir, { recursive: true });
    await writeAtomic(this.keyFile, `${JSON.stringify({ ...known, ...given }, null, 2)}\n`);
  }

  stripe(): Stripe | undefined {
    const { key, webhookSecret } = this.keys();
    if (!key) return undefined;
    return new Stripe({ key, webhookSecret, url: this.options.env?.CMS_STRIPE_URL });
  }

  // --- What is for sale -----------------------------------------------------------------------

  private left(product: string, variant: string): number | undefined {
    return this.db()
      ?.query<{ count: number }, { product: string; variant: string }>(
        "SELECT count FROM stock WHERE product = $product AND variant = $variant",
      )
      .get({ product, variant })?.count;
  }

  /** Whether there is any left of a product. */
  available(product: Product): boolean {
    const names = product.variants.length > 0 ? product.variants.map(({ name }) => name) : [""];
    return names.some((name) => this.left(product.id, name) !== 0);
  }

  setStock(product: string, variant: string, count: number | null): void {
    if (count === null)
      this.db()?.query("DELETE FROM stock WHERE product = $product AND variant = $variant").run({
        product,
        variant,
      });
    else
      this.db(true)
        .query(
          `INSERT INTO stock (product, variant, count) VALUES ($product, $variant, $count)
           ON CONFLICT (product, variant) DO UPDATE SET count = $count`,
        )
        .run({ product, variant, count });
  }

  /** The products with what is left of them, for the people of the store. */
  products() {
    const files = this.files();
    return siteProducts(this.options.site.doc).map((product) => ({
      ...product,
      files: files.filter((file) => file.product === product.id),
      stock: (product.variants.length > 0 ? product.variants.map(({ name }) => name) : [""]).map(
        (variant) => ({ variant, count: this.left(product.id, variant) ?? null }),
      ),
    }));
  }

  /** What a cart holds today: names and prices of now, nothing that is no longer sold. */
  cart(items: readonly CartItem[], doc = this.options.site.doc): CartLine[] {
    const lines: CartLine[] = [];
    for (const { product: id, variant, quantity } of items.slice(0, MAX_LINES)) {
      const product = productOf(doc, getRecord(doc.entries, id));
      if (!product) continue;
      const chosen = product.variants.find(({ name }) => name === variant);
      if (product.variants.length > 0 ? !chosen : variant !== "") continue;
      const left = this.left(id, variant);
      lines.push({
        product: id,
        variant,
        quantity: Math.max(1, Math.min(quantity, left || MAX_QUANTITY, MAX_QUANTITY)),
        title: product.title,
        image: product.image,
        price: chosen?.price ?? product.price,
        digital: product.digital,
        left,
      });
    }
    return lines;
  }

  // --- Making an order ------------------------------------------------------------------------

  private begin(order: Body, method: "card" | "later"): Row {
    const db = this.db(true);
    const row = {
      id: randomUUID(),
      token: randomBytes(24).toString("base64url"),
      status: method === "card" ? "open" : "waiting",
      method,
      body: JSON.stringify(order),
      at: new Date(this.now()).toISOString(),
      made: this.now(),
    };
    db.transaction(() => {
      const take = db.query(
        `UPDATE stock SET count = count - $quantity
         WHERE product = $product AND variant = $variant AND count >= $quantity`,
      );
      for (const { product, variant, quantity, title } of order.items) {
        if (this.left(product, variant) === undefined) continue;
        if (take.run({ product, variant, quantity }).changes === 0)
          throw new StoreError("left", `there are not that many left of ${title}`);
      }
      db.query(
        `INSERT INTO orders (id, token, status, method, body, at, made)
         VALUES ($id, $token, $status, $method, $body, $at, $made)`,
      ).run(row);
    }).immediate();
    return this.row("id", row.id)!;
  }

  private giveBack(order: Body): void {
    const give = this.db(true).query(
      "UPDATE stock SET count = count + $quantity WHERE product = $product AND variant = $variant",
    );
    for (const { product, variant, quantity } of order.items)
      give.run({ product, variant, quantity });
  }

  private items(cart: readonly CartLine[]): Order["items"] {
    if (cart.length === 0) throw new StoreError("empty", "the cart is empty");
    return cart.map(({ product, variant, title, quantity, price, digital }) => ({
      product,
      variant,
      title,
      quantity,
      price,
      digital,
    }));
  }

  private settings(): StoreSettings {
    const store = siteStore(this.options.site.doc);
    if (!store) throw new StoreError("closed", "this site has no store");
    return store;
  }

  /** What each way of sending costs for these goods. */
  shippingFor(cart: readonly Pick<CartLine, "price" | "quantity" | "digital">[]) {
    const { shipping, currency } = this.settings();
    if (cart.every(({ digital }) => digital)) return [];
    const goods = cart.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
    return shipping.map(({ name, price, freeFrom }) => ({
      name,
      price:
        freeFrom !== undefined && goods >= toMinor(freeFrom, currency)
          ? 0
          : toMinor(price, currency),
    }));
  }

  /** Makes an order to be paid by card. Resolves to where to pay it, and its token. */
  async byCard(cart: readonly CartLine[], home: string, back: string, email?: string) {
    const stripe = this.stripe();
    if (!stripe) throw new StoreError("closed", "cards are not taken at the moment");
    const { currency, tax, codes, countries } = this.settings();
    const items = this.items(cart);
    const sent = items.some(({ digital }) => !digital);
    const shipping = this.shippingFor(cart);
    const total = items.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
    const row = this.begin(
      {
        email: email ?? "",
        name: "",
        address: null,
        note: "",
        items,
        currency,
        shipping: 0,
        shippingName: "",
        tax: 0,
        discount: 0,
        total,
        tracking: "",
      },
      "card",
    );
    let session: StripeSession;
    try {
      session = await stripe.checkout(
        {
          mode: "payment",
          client_reference_id: row.id,
          success_url: `${home}/_store/order/${row.token}`,
          cancel_url: `${home}${back}`,
          expires_at: Math.floor((this.now() + OPEN_FOR) / 1000),
          customer_email: email || undefined,
          automatic_tax: tax ? { enabled: true } : undefined,
          allow_promotion_codes: codes || undefined,
          billing_address_collection: tax ? "required" : undefined,
          shipping_address_collection: sent
            ? {
                allowed_countries: Object.fromEntries(
                  (countries.length > 0 ? countries : COUNTRIES).entries(),
                ),
              }
            : undefined,
          shipping_options: shipping.map(({ name, price }) => ({
            shipping_rate_data: {
              type: "fixed_amount",
              display_name: name,
              fixed_amount: { amount: price, currency: currency.toLowerCase() },
            },
          })),
          line_items: items.map(({ title, variant, price, quantity }) => ({
            quantity,
            price_data: {
              currency: currency.toLowerCase(),
              unit_amount: price,
              product_data: { name: variant ? `${title} (${variant})` : title },
            },
          })),
        },
        row.id,
      );
      if (!session.url) throw new StripeError("Stripe gave no payment page");
    } catch (error) {
      this.cancelRow(row);
      throw error;
    }
    this.db(true).query("UPDATE orders SET session = $session WHERE id = $id").run({
      session: session.id,
      id: row.id,
    });
    return { url: session.url, token: row.token };
  }

  /** Makes an order that is paid in the way the store says. Resolves to its token. */
  later(
    cart: readonly CartLine[],
    buyer: Pick<Order, "email" | "name" | "address" | "note"> & { shipping: number },
  ): string {
    const { later, currency } = this.settings();
    if (!later.on) throw new StoreError("closed", "orders are paid by card");
    if (!FORM_EMAIL.test(buyer.email)) throw new StoreError("email", "that is no email address");
    const items = this.items(cart);
    const way = this.shippingFor(cart)[buyer.shipping];
    const { shipping: _, ...who } = buyer;
    const goods = items.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
    const row = this.begin(
      {
        ...who,
        items,
        currency,
        shipping: way?.price ?? 0,
        shippingName: way?.name ?? "",
        tax: 0,
        discount: 0,
        total: goods + (way?.price ?? 0),
        tracking: "",
      },
      "later",
    );
    this.tell(row);
    return row.token;
  }

  // --- What becomes of it ---------------------------------------------------------------------

  private row(by: "id" | "token" | "session" | "payment", value: string): Row | undefined {
    return (
      this.db()
        ?.query<Row, { value: string }>(`SELECT * FROM orders WHERE ${by} = $value`)
        .get({ value }) ?? undefined
    );
  }

  private view(row: Row): Order {
    const { id, seq, status, method, paid, refunded, at } = row;
    return {
      ...parse<Body>(row.body),
      id,
      number: FIRST_NUMBER + seq,
      status,
      method,
      paid: paid === 1,
      refunded,
      at,
    };
  }

  private write(row: Row, change: Partial<Body>): void {
    this.db(true)
      .query("UPDATE orders SET body = $body WHERE id = $id")
      .run({ id: row.id, body: JSON.stringify({ ...parse<Body>(row.body), ...change }) });
  }

  private cancelRow(row: Row): void {
    const db = this.db(true);
    db.transaction(() => {
      const { changes } = db
        .query("UPDATE orders SET status = 'cancelled' WHERE id = $id AND status != 'cancelled'")
        .run({ id: row.id });
      if (changes > 0) this.giveBack(parse<Body>(row.body));
    }).immediate();
  }

  /** Asks Stripe what became of an open order. The one place that makes an order a paid one. */
  private settle(row: Row): Promise<Order | undefined> {
    const known = this.settling.get(row.id);
    if (known) return known;
    const work = this.settled(row).finally(() => this.settling.delete(row.id));
    this.settling.set(row.id, work);
    return work;
  }

  private async settled(row: Row): Promise<Order | undefined> {
    const stripe = this.stripe();
    if (row.status !== "open" || !row.session || !stripe) return this.view(row);
    const session = await stripe.session(row.session);
    if (session.status === "expired") {
      this.cancelRow(row);
      return this.view(this.row("id", row.id)!);
    }
    if (session.status !== "complete" || session.payment_status === "unpaid") return this.view(row);
    const buyer = session.customer_details;
    const shipped = session.collected_information?.shipping_details ?? session.shipping_details;
    const place = (address: StripeAddress | null | undefined): OrderAddress | null =>
      address
        ? {
            line1: address.line1 ?? "",
            line2: address.line2 ?? "",
            postcode: address.postal_code ?? "",
            city: address.city ?? "",
            region: address.state ?? "",
            country: address.country ?? "",
          }
        : null;
    const { changes } = this.db(true)
      .query(
        "UPDATE orders SET status = 'paid', paid = 1, payment = $payment WHERE id = $id AND status = 'open'",
      )
      .run({ id: row.id, payment: session.payment_intent });
    if (changes === 0) return this.view(this.row("id", row.id)!);
    this.write(row, {
      email: buyer?.email ?? "",
      name: shipped?.name ?? buyer?.name ?? "",
      address: place(shipped?.address ?? buyer?.address),
      shipping: session.total_details?.amount_shipping ?? 0,
      tax: session.total_details?.amount_tax ?? 0,
      discount: session.total_details?.amount_discount ?? 0,
      total: session.amount_total ?? 0,
    });
    const paid = this.row("id", row.id)!;
    this.tell(paid);
    return this.view(paid);
  }

  /** Somebody went back from the payment page and orders anew: the old one lets its goods go. */
  async abandon(token: string | undefined): Promise<void> {
    const row = token ? this.row("token", token) : undefined;
    if (row?.status !== "open" || !row.session) return;
    // Refused when it was paid in this very moment; then that is what it becomes.
    await this.stripe()
      ?.expire(row.session)
      .catch(() => undefined);
    await this.settle(row).catch(() => undefined);
  }

  /** Orders whose buyers never came back from the payment page. */
  sweep(): Promise<void> {
    this.sweeping ??= (async () => {
      const rows =
        this.db()
          ?.query<Row, { before: number }>(
            "SELECT * FROM orders WHERE status = 'open' AND made < $before ORDER BY seq LIMIT 50",
          )
          .all({ before: this.now() - 30_000 }) ?? [];
      for (const row of rows) {
        // It never got a payment page: the server stopped in between.
        if (!row.session && this.now() - row.made > 5 * 60_000) this.cancelRow(row);
        else if (row.session && this.due(row)) await this.settle(row);
      }
    })()
      .catch((error) =>
        console.error(`open orders: ${error instanceof Error ? error.message : error}`),
      )
      .finally(() => {
        this.sweeping = undefined;
      });
    return this.sweeping;
  }

  /** Money from a bank can take days: such an order is looked at once an hour. */
  private due(row: Row): boolean {
    const minutes = Math.floor((this.now() - row.made) / SWEEP_MS);
    return minutes < 120 || minutes % 60 === 0;
  }

  /** What Stripe sends by itself. It only says where to look; what is so, Stripe is asked. */
  async webhook(body: string, signature: string | undefined): Promise<boolean> {
    const event = this.stripe()?.event(body, signature);
    if (!event) return false;
    const { object } = event.data;
    if (event.type.startsWith("checkout.session.") && typeof object.id === "string") {
      const row = this.row("session", object.id);
      if (row && event.type.endsWith("async_payment_failed")) this.cancelRow(row);
      else if (row) await this.settle(row);
    }
    if (event.type === "charge.refunded" && typeof object.payment_intent === "string")
      this.db()
        ?.query("UPDATE orders SET refunded = max(refunded, $amount) WHERE payment = $payment")
        .run({ payment: object.payment_intent, amount: Number(object.amount_refunded) || 0 });
    return true;
  }

  // --- For buyers -------------------------------------------------------------------------------

  /** The order behind the link its buyer has. */
  async byToken(token: string): Promise<{ order: Order; files: StoredFile[] } | undefined> {
    const row = this.row("token", token);
    if (!row) return undefined;
    // Back from the payment page before Stripe's own message: ask.
    const order =
      row.status === "open"
        ? ((await this.settle(row).catch(() => undefined)) ?? this.view(row))
        : this.view(row);
    const bought = new Set(order.items.map(({ product }) => product));
    const may = order.paid && order.status !== "cancelled" && order.refunded < order.total;
    const free = order.paid && order.total === 0;
    return {
      order,
      files: may || free ? this.files().filter(({ product }) => bought.has(product)) : [],
    };
  }

  private tell(row: Row): void {
    const order = this.view(row);
    const { site, onOrder } = this.options;
    const { notify, later } = this.settings();
    const total = formatMoney(order.total, order.currency);
    const items = order.items.map(
      ({ title, variant, quantity }) => `${quantity} × ${title}${variant ? ` (${variant})` : ""}`,
    );
    onOrder?.({
      number: order.number,
      name: order.name,
      email: order.email,
      total,
      items: items.join(", "),
    });
    const home = this.options.homeOf();
    const link = home ? [`${home}/_store/order/${row.token}`] : [];
    if (order.email)
      this.mail([order.email], `Your order ${order.number} at ${site.name}`, [
        `Thank you for your order.`,
        [...items, `Total: ${total}`].join("\n"),
        ...(order.paid ? [] : [later.text]),
        ...link,
      ]);
    if (notify.length > 0)
      this.mail(
        notify,
        `New order ${order.number}: ${total}`,
        [[...items, `Total: ${total}`].join("\n"), `${order.name} <${order.email}>`, order.note],
        order.email,
      );
  }

  private mail(to: string[], subject: string, lines: string[], replyTo?: string): void {
    const text = `${lines.filter(Boolean).join("\n\n")}\n`;
    void this.options
      .sendMail?.({
        to,
        subject: subject.replace(/\s+/g, " "),
        text,
        ...(replyTo && FORM_EMAIL.test(replyTo) ? { replyTo } : {}),
      })
      .catch((error) =>
        console.error(
          `mail about an order was not sent: ${error instanceof Error ? error.message : error}`,
        ),
      );
  }

  // --- For the people of the store -------------------------------------------------------------

  orders(options: { search?: string; before?: number } = {}): { orders: Order[]; more: boolean } {
    const { search = "", before = Number.MAX_SAFE_INTEGER } = options;
    const rows =
      this.db()
        ?.query<Row, { before: number; search: string; limit: number }>(
          // Those still at the payment page are not orders yet.
          `SELECT * FROM orders WHERE seq < $before AND status != 'open'
             AND NOT (status = 'cancelled' AND paid = 0 AND method = 'card')
             AND ($search = '' OR instr(lower(body), $search) > 0 OR CAST(seq + ${FIRST_NUMBER} AS TEXT) = $search)
           ORDER BY seq DESC LIMIT $limit`,
        )
        .all({
          before: before === Number.MAX_SAFE_INTEGER ? before : before - FIRST_NUMBER,
          search: search.trim().toLowerCase(),
          limit: ORDERS_PAGE + 1,
        }) ?? [];
    return {
      orders: rows.slice(0, ORDERS_PAGE).map((row) => this.view(row)),
      more: rows.length > ORDERS_PAGE,
    };
  }

  /** What came in lately, and what is still to do. */
  summary(days = 30) {
    const since = this.now() - days * 24 * 60 * 60_000;
    const rows =
      this.db()
        ?.query<Row, []>("SELECT * FROM orders WHERE status IN ('paid', 'sent', 'waiting')")
        .all() ?? [];
    const totals = new Map<string, number>();
    let count = 0;
    let toSend = 0;
    let toPay = 0;
    for (const row of rows) {
      const { items, total, currency } = parse<Body>(row.body);
      if (row.status === "paid" && items.some(({ digital }) => !digital)) toSend++;
      if (row.status === "waiting") toPay++;
      if (row.paid !== 1 || row.made < since) continue;
      count++;
      totals.set(currency, (totals.get(currency) ?? 0) + total - row.refunded);
    }
    return {
      days,
      count,
      toSend,
      toPay,
      totals: [...totals].map(([currency, amount]) => ({ currency, amount })),
    };
  }

  private known(id: string): Row {
    const row = this.row("id", id);
    if (!row) throw new StoreError("not_found", "there is no such order");
    return row;
  }

  markPaid(id: string): Order {
    const row = this.known(id);
    if (row.status !== "waiting")
      throw new StoreError("state", "this order is not waiting for money");
    this.db(true).query("UPDATE orders SET status = 'paid', paid = 1 WHERE id = $id").run({ id });
    const order = this.view(this.row("id", id)!);
    const home = this.options.homeOf();
    if (home && order.items.some(({ digital }) => digital))
      this.mail([order.email], `Your order ${order.number} is paid`, [
        "Thank you, we have your payment. Your files are here:",
        `${home}/_store/order/${row.token}`,
      ]);
    return order;
  }

  markSent(id: string, tracking: string): Order {
    const row = this.known(id);
    if (row.status === "open" || row.status === "cancelled")
      throw new StoreError("state", "this order cannot be sent");
    this.write(row, { tracking });
    this.db(true).query("UPDATE orders SET status = 'sent' WHERE id = $id").run({ id });
    const order = this.view(this.row("id", id)!);
    if (row.status !== "sent" && order.email)
      this.mail([order.email], `Your order ${order.number} is on its way`, [
        order.items.map(({ title, quantity }) => `${quantity} × ${title}`).join("\n"),
        tracking,
      ]);
    return order;
  }

  /** Calls off an order nobody paid. What was paid is given back with `refund`. */
  cancel(id: string): Order {
    const row = this.known(id);
    if (row.paid === 1) throw new StoreError("state", "this order is paid: give the money back");
    this.cancelRow(row);
    return this.view(this.row("id", id)!);
  }

  /**
   * Gives money back: by Stripe when it came that way, else it only notes that it was done.
   * With all of it back the order is over; `restock` puts its goods on the shelf again.
   */
  async refund(id: string, amount: number, restock: boolean): Promise<Order> {
    const row = this.known(id);
    const order = this.view(row);
    if (!order.paid) throw new StoreError("state", "this order is not paid");
    if (!Number.isInteger(amount) || amount < 1 || amount > order.total - order.refunded)
      throw new StoreError("amount", "that is more than there is to give back");
    if (this.refunding.has(id)) throw new StoreError("state", "a refund is on its way already");
    this.refunding.add(id);
    try {
      if (row.payment) {
        const stripe = this.stripe();
        if (!stripe) throw new StoreError("closed", "the key of Stripe is missing");
        // Asked twice for the same thing, Stripe does it once.
        await stripe.refund(row.payment, amount, `${id}-${order.refunded}-${amount}`);
      }
      const refunded = order.refunded + amount;
      const db = this.db(true);
      db.transaction(() => {
        db.query("UPDATE orders SET refunded = max(refunded, $refunded) WHERE id = $id").run({
          id,
          refunded,
        });
        if (refunded < order.total) return;
        db.query("UPDATE orders SET status = 'cancelled' WHERE id = $id").run({ id });
        if (restock) this.giveBack(order);
      }).immediate();
      return this.view(this.row("id", id)!);
    } finally {
      this.refunding.delete(id);
    }
  }

  // --- Files for sale ---------------------------------------------------------------------------

  files(whole = true): StoredFile[] {
    return (
      this.db()
        ?.query<StoredFile, { whole: number }>(
          "SELECT id, product, name, size FROM files WHERE whole = $whole ORDER BY name",
        )
        .all({ whole: whole ? 1 : 0 }) ?? []
    );
  }

  fileAt(id: string): string {
    return join(this.dir, "store", createHash("sha256").update(id).digest("hex"));
  }

  /** A file of any size comes in pieces, one after the other; buyers get it once it is whole. */
  async addFile(product: string, name: string, size: number): Promise<StoredFile> {
    if (!Number.isInteger(size) || size < 1 || size > MAX_STORE_FILE)
      throw new StoreError("too_large", "a file for sale has at most 2 GB");
    const file = {
      id: randomUUID(),
      product,
      // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
      name: name.replace(/[\u0000-\u001f"\\/]/g, "").slice(0, 200) || "file",
      size,
    };
    await mkdir(join(this.dir, "store"), { recursive: true });
    await writeFile(this.fileAt(file.id), "");
    this.db(true)
      .query(
        "INSERT INTO files (id, product, name, size, whole) VALUES ($id, $product, $name, $size, 0)",
      )
      .run(file);
    return file;
  }

  async addPiece(id: string, at: number, bytes: Uint8Array): Promise<{ whole: boolean }> {
    const file = this.files(false).find((each) => each.id === id);
    if (!file) throw new StoreError("not_found", "there is no such file");
    const { size } = await stat(this.fileAt(id));
    if (at !== size || size + bytes.byteLength > file.size)
      throw new StoreError("invalid", "this piece does not belong here");
    await appendFile(this.fileAt(id), bytes);
    const whole = size + bytes.byteLength === file.size;
    if (whole) this.db(true).query("UPDATE files SET whole = 1 WHERE id = $id").run({ id });
    return { whole };
  }

  async removeFile(id: string): Promise<void> {
    this.db()?.query("DELETE FROM files WHERE id = $id").run({ id });
    await rm(this.fileAt(id), { force: true });
  }
}

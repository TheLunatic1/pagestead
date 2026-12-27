import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { join } from "node:path";
import type { Mail } from "./mail.ts";
import { type OrderEvent, Store } from "./store.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

/** What Stripe does, as far as the store can tell. */
function fakeStripe() {
  const sessions = new Map<string, Record<string, unknown>>();
  const asked: { path: string; fields: URLSearchParams; once: string | null }[] = [];
  let down = false;
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname.slice("/v1/".length);
      if (request.headers.get("authorization") !== "Bearer sk_test_abc")
        return Response.json({ error: { message: "bad key sk_test_abc" } }, { status: 401 });
      if (down) return Response.json({ error: { message: "down" } }, { status: 500 });
      const fields = new URLSearchParams(await request.text());
      asked.push({ path, fields, once: request.headers.get("idempotency-key") });
      if (path === "refunds") return Response.json({ id: "re_1" });
      if (path === "checkout/sessions") {
        const id = `cs_${sessions.size + 1}`;
        const url = `https://pay.example/${id}`;
        sessions.set(id, { id, url, status: "open", payment_status: "unpaid" });
        return Response.json(sessions.get(id));
      }
      const [, , id = "", what] = path.split("/");
      if (what === "expire") sessions.set(id, { ...sessions.get(id), status: "expired" });
      return Response.json(sessions.get(id) ?? {});
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    asked,
    stop: () => server.stop(true),
    fail: (is: boolean) => {
      down = is;
    },
    pay(id: string, total: number) {
      sessions.set(id, {
        id,
        url: null,
        status: "complete",
        payment_status: "paid",
        amount_total: total,
        total_details: { amount_tax: 0, amount_shipping: 500, amount_discount: 0 },
        customer_details: { email: "bo@example.com", name: "Bo", address: null },
        collected_information: {
          shipping_details: {
            name: "Bo B.",
            address: { line1: "1 Road", postal_code: "123", city: "Town", country: "US" },
          },
        },
        payment_intent: `pi_${id}`,
      });
    },
  };
}

const SECRET = "whsec_test";

async function open(settings: object = {}) {
  const stripe = fakeStripe();
  const dir = await tempDir("store");
  const mails: Mail[] = [];
  const events: OrderEvent[] = [];
  let time = Date.now();
  const place = { name: "Shop", doc: undefined as never };
  const store = new Store(join(dir, ".cms"), {
    site: place,
    sendMail: async (mail) => {
      mails.push(mail);
    },
    homeOf: () => "https://shop.example",
    env: {
      CMS_STRIPE_KEY: "sk_test_abc",
      CMS_STRIPE_WEBHOOK_SECRET: SECRET,
      CMS_STRIPE_URL: stripe.url,
    },
    onOrder: (order) => events.push(order),
    now: () => time,
  });
  const run = await startEngine(dir, {
    engine: { store, sandboxPreview: false, siteUrl: "https://shop.example" },
  });
  Object.defineProperty(place, "doc", { get: () => run.site.doc });
  await run.command("collection.create", {
    id: "products",
    name: "Products",
    fields: [
      { name: "title", type: "text" },
      { name: "price", type: "number" },
      { name: "variants", type: "longtext" },
      { name: "digital", type: "boolean" },
    ],
  });
  const product = async (slug: string, values: object) =>
    (
      await run.command<{ id: string }>("entry.create", {
        collectionId: "products",
        slug,
        values,
        status: "published",
      })
    ).id;
  const mug = await product("mug", { title: "Mug", price: 12.5 });
  const shirt = await product("shirt", { title: "Shirt", price: 20, variants: "S\nXL | 25" });
  const book = await product("book", { title: "Book", price: 9, digital: true });
  await run.command("store.set", {
    set: {
      shipping: [{ name: "Post", price: 5, freeFrom: 50 }],
      countries: ["US"],
      notify: ["owner@shop.example"],
      ...settings,
    },
  });
  const { pageId, rootNodeId } = await run.command<{ pageId: string; rootNodeId: string }>(
    "page.create",
    { path: "/cart", title: "Cart" },
  );
  const line = {
    tag: "li",
    children: [
      { tag: "b", props: { "data-line": "title" }, text: "Name" },
      { tag: "i", props: { "data-line": "variant" }, text: "Kind" },
      { tag: "span", props: { "data-line": "total" }, text: "1" },
      {
        tag: "form",
        props: { method: "post", action: "/_store/set" },
        children: [
          { tag: "input", props: { type: "hidden", name: "product" } },
          { tag: "input", props: { type: "hidden", name: "variant" } },
          { tag: "input", props: { type: "number", name: "quantity" } },
        ],
      },
    ],
  };
  await run.command("node.insert", {
    parentId: rootNodeId,
    index: 0,
    node: {
      tag: "main",
      children: [
        { tag: "p", props: { "data-cart": "message" }, text: "x" },
        { tag: "p", props: { "data-cart": "empty" }, text: "Nothing here" },
        { tag: "ul", props: { "data-cart-lines": "" }, children: [line] },
        { tag: "strong", props: { "data-cart": "total" }, text: "0" },
      ],
    },
  });
  const made = await run.command<{ pageId: string; rootNodeId: string }>("page.create", {
    path: "/products/[slug]",
    title: "{entry.title}",
  });
  await run.command("page.setCollection", { id: made.pageId, collectionId: "products" });
  await run.command("node.insert", {
    parentId: made.rootNodeId,
    index: 0,
    node: {
      tag: "form",
      props: { method: "post", action: "/_store/add" },
      children: [
        {
          tag: "p",
          props: { "data-price": "" },
          children: [{ kind: "text", text: "{entry.price}" }],
        },
        {
          tag: "input",
          props: { type: "hidden", name: "product" },
          bindings: { value: "entry.id" },
        },
        {
          tag: "label",
          props: { "data-variants": "" },
          children: [{ tag: "select", props: { name: "variant" } }],
        },
        { tag: "button", text: "Add to cart" },
      ],
    },
  });

  const jar = new Map<string, string>();
  const visit = async (path: string, fields?: Record<string, string>) => {
    const answer = await fetch(`${run.url}${path}`, {
      redirect: "manual",
      headers: { Cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") },
      ...(fields ? { method: "POST", body: new URLSearchParams(fields) } : {}),
    });
    for (const set of answer.headers.getSetCookie()) {
      const [pair = ""] = set.split(";");
      const at = pair.indexOf("=");
      jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return {
      status: answer.status,
      to: answer.headers.get("location"),
      html: await answer.text(),
      headers: answer.headers,
    };
  };
  const api = async <T>(method: string, path: string, body?: unknown) =>
    (await (
      await run.api(path, {
        method,
        ...(body === undefined
          ? {}
          : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
      })
    ).json()) as T;
  const done = async () => {
    await store.close();
    stripe.stop();
  };
  return {
    run,
    stripe,
    store,
    mails,
    events,
    mug,
    shirt,
    book,
    pageId,
    visit,
    api,
    done,
    later: (ms: number) => {
      time += ms;
    },
  };
}

test("a cart is filled, paid by card, sent and given back", async () => {
  const { stripe, store, mails, events, mug, shirt, visit, done } = await open();
  store.setStock(mug, "", 3);

  // The page of a product knows its price, its variants and that it can be had.
  const page = await visit("/products/shirt");
  expect(page.html).toContain("<p>$20.00</p>");
  expect(page.html).toContain('<option value="XL">XL · $25.00</option>');
  expect((await visit("/products/mug")).html).not.toContain("<select");
  expect((await visit("/cart")).html).toContain("Nothing here");

  expect((await visit("/_store/add", { product: mug, quantity: "2" })).to).toBe("/cart?cart=added");
  expect((await visit("/_store/add", { product: mug, quantity: "2" })).to).toBe("/cart?cart=left");
  expect((await visit("/_store/add", { product: shirt })).to).toBe("/cart?cart=gone");
  await visit("/_store/add", { product: shirt, variant: "XL" });
  const cart = await visit("/cart?cart=added");
  expect(cart.headers.get("cache-control")).toContain("no-store");
  expect(cart.html).toContain("It is in your cart.");
  expect(cart.html).toContain("<b>Mug</b><span>$37.50</span>");
  expect(cart.html).toContain("<b>Shirt</b><i>XL</i><span>$25.00</span>");
  expect(cart.html).toContain("<strong>$62.50</strong>");
  await visit("/_store/set", { product: mug, variant: "", quantity: "1" });

  // The prices are the site's, whatever a form says, and what is ordered is taken.
  const sent = await visit("/_store/checkout", { price: "1", total: "1" });
  expect(sent.to).toBe("https://pay.example/cs_1");
  const { fields } = stripe.asked[0]!;
  expect(fields.get("line_items[0][price_data][unit_amount]")).toBe("1250");
  expect(fields.get("line_items[1][price_data][product_data][name]")).toBe("Shirt (XL)");
  expect(fields.get("shipping_options[0][shipping_rate_data][fixed_amount][amount]")).toBe("500");
  expect(fields.get("shipping_address_collection[allowed_countries][0]")).toBe("US");
  expect(fields.get("cancel_url")).toBe("https://shop.example/cart");
  expect(store.products().find(({ id }) => id === mug)!.stock).toEqual([{ variant: "", count: 2 }]);
  expect(store.orders().orders).toEqual([]);

  const back = new URL(fields.get("success_url")!).pathname;
  expect((await visit(back)).html).toContain("Waiting for your payment");
  stripe.pay("cs_1", 4250);
  expect((await visit(back)).html).toContain("Your payment has arrived");
  await visit(back);
  expect((await visit("/cart")).html).toContain("Nothing here");
  // However often it is asked, it was one order.
  expect(events).toEqual([
    {
      number: 1001,
      name: "Bo B.",
      email: "bo@example.com",
      total: "$42.50",
      items: "1 × Mug, 1 × Shirt (XL)",
    },
  ]);
  expect(mails.map(({ to }) => to)).toEqual([["bo@example.com"], ["owner@shop.example"]]);

  const [order] = store.orders().orders;
  expect(order).toMatchObject({
    status: "paid",
    total: 4250,
    shipping: 500,
    address: { city: "Town" },
  });
  expect(store.markSent(order!.id, "TRACK 1").status).toBe("sent");
  expect(mails.at(-1)!.text).toContain("TRACK 1");
  expect(store.summary()).toMatchObject({
    count: 1,
    toSend: 0,
    totals: [{ currency: "USD", amount: 4250 }],
  });

  await expect(store.refund(order!.id, 5000, false)).rejects.toThrow("more than");
  expect((await store.refund(order!.id, 1000, false)).status).toBe("sent");
  // Two people press at once: the money goes back once.
  const both = await Promise.allSettled([
    store.refund(order!.id, 3250, true),
    store.refund(order!.id, 3250, true),
  ]);
  expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(
    stripe.asked.filter(({ path }) => path === "refunds").map(({ fields }) => fields.get("amount")),
  ).toEqual(["1000", "3250"]);
  expect(store.products().find(({ id }) => id === mug)!.stock[0]!.count).toBe(3);
  expect((await visit(back)).html).toContain("Your order was refunded");
  await done();
}, 30_000);

test("what comes to nothing gives its goods back, and the last one is sold once", async () => {
  const { stripe, store, mug, visit, run, done, later } = await open();
  store.setStock(mug, "", 1);
  await visit("/_store/add", { product: mug });
  stripe.fail(true);
  expect((await visit("/_store/checkout", {})).to).toBe("/cart?cart=pay");
  stripe.fail(false);
  expect(store.products().find(({ id }) => id === mug)!.stock[0]!.count).toBe(1);

  expect((await visit("/_store/checkout", {})).to).toBe("https://pay.example/cs_1");
  // Somebody else is too late: it is held.
  const cookie = `cms_cart=${encodeURIComponent(JSON.stringify([[mug, "", 1]]))}`;
  const other = await fetch(`${run.url}/_store/checkout`, {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: cookie },
  });
  expect(other.headers.get("location")).toBe("/cart?cart=left");
  expect((await visit("/products/mug")).html).toContain('disabled="">Sold out');
  // Who went back and tries anew is not in their own way.
  expect((await visit("/_store/checkout", {})).to).toBe("https://pay.example/cs_2");

  // Never came back, but paid: Stripe says so by itself, and only Stripe can.
  stripe.pay("cs_2", 1750);
  const event = JSON.stringify({
    type: "checkout.session.completed",
    data: { object: { id: "cs_2" } },
  });
  const time = Math.floor(Date.now() / 1000);
  const sign = (text: string) =>
    createHmac("sha256", SECRET).update(`${time}.${text}`).digest("hex");
  const tell = (signature: string) =>
    fetch(`${run.url}/_store/stripe`, {
      method: "POST",
      body: event,
      headers: { "Stripe-Signature": signature },
    });
  expect((await tell(`t=${time},v1=${sign("other")}`)).status).toBe(400);
  expect((await tell(`t=${time - 4000},v1=${sign(event)}`)).status).toBe(400);
  expect(store.orders().orders).toEqual([]);
  // The real clock of the request is what counts, not that of the store.
  expect((await tell(`t=${time},v1=${sign(event)}`)).status).toBe(200);
  expect(store.orders().orders.map(({ status }) => status)).toEqual(["paid"]);

  // And without any message, the store asks by itself.
  store.setStock(mug, "", 1);
  await visit("/_store/add", { product: mug });
  await visit("/_store/checkout", {});
  stripe.pay("cs_3", 1750);
  later(60_000);
  await store.sweep();
  expect(store.orders().orders).toHaveLength(2);
  await done();
}, 30_000);

test("an order can be paid later, and files come after the money", async () => {
  const { store, mails, book, mug, visit, api, done } = await open({
    later: { on: true, text: "Pay at the door." },
  });
  const file = await store.addFile(book, 'My "book".pdf', 3);
  const text = new TextEncoder();
  expect(await store.addPiece(file.id, 0, text.encode("P"))).toEqual({ whole: false });
  expect(store.files()).toEqual([]);
  await expect(store.addPiece(file.id, 0, text.encode("P"))).rejects.toThrow("belong");
  expect(await store.addPiece(file.id, 1, text.encode("DF"))).toEqual({ whole: true });
  await visit("/_store/add", { product: book });
  await visit("/_store/add", { product: mug });
  const form = await visit("/_store/checkout", {});
  expect(form.html).toContain("Pay by card");
  expect(form.html).toContain("Post: $5.00");
  const buyer = {
    pay: "later",
    name: "Cy <b>",
    email: "cy@example.com",
    line1: "2 Lane",
    city: "X",
  };
  expect((await visit("/_store/checkout", { ...buyer, email: "no" })).status).toBe(400);
  const { to } = await visit("/_store/checkout", { ...buyer, shipping: "0" });
  const waiting = await visit(to!);
  expect(waiting.html).toContain("Pay at the door.");
  expect(waiting.html).toContain("$26.50");
  expect(waiting.html).toContain("Cy &#60;b&#62;");
  expect(waiting.html).not.toContain("Download");
  expect((await visit(`${to}/${file.id}`)).status).toBe(404);

  type Orders = { orders: { id: string; status: string }[] };
  const { orders } = await api<Orders>("GET", "/_api/store/orders?search=cy");
  expect(orders.map(({ status }) => status)).toEqual(["waiting"]);
  await api("POST", `/_api/store/orders/${orders[0]!.id}/paid`, {});
  expect(mails.at(-1)!.text).toContain(to!);
  expect((await visit(to!)).html).toContain("Download My book.pdf");
  const got = await visit(`${to}/${file.id}`);
  expect(got.html).toBe("PDF");
  expect(got.headers.get("content-disposition")).toStartWith("attachment");
  const state = await api<object>("GET", "/_api/store");
  expect(JSON.stringify(state)).not.toContain("sk_test");
  expect(state).toMatchObject({ on: true, payment: { card: true, test: true, webhook: true } });
  await done();
}, 30_000);

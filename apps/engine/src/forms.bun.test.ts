import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { build } from "./build/index.ts";
import type { FormMessage } from "./form-inbox.ts";
import type { Mail } from "./mail.ts";
import { cleanup, startEngine, tempDir } from "./testing.ts";

afterAll(cleanup);

// A form as a visitor sends it, and the inbox as the people of the site read it.

const input = (props: Record<string, unknown>) => ({ tag: "input", props });

async function site() {
  const dir = await tempDir("forms");
  const mails: Mail[] = [];
  const engine = await startEngine(dir, {
    engine: {
      sendMail: async (mail) => {
        mails.push(mail);
      },
    },
  });
  const { command, url } = engine;
  const page = await command<{ pageId: string; rootNodeId: string }>("page.create", {
    path: "/contact",
    title: "Contact",
  });
  const { id } = await command<{ id: string }>("node.insert", {
    parentId: page.rootNodeId,
    node: {
      tag: "form",
      children: [
        {
          tag: "label",
          children: [
            { kind: "text", text: "Your email" },
            input({ type: "email", name: "email", required: true }),
          ],
        },
        { tag: "textarea", props: { name: "message", "aria-label": "Message" } },
      ],
    },
  });
  const send = (values: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(`${url}/_forms/${id}`, {
      method: "POST",
      redirect: "manual",
      headers: { referer: `${url}/contact`, ...headers },
      body: new URLSearchParams(values),
    });
  const messages = async (query = "") =>
    (
      (await (await engine.api(`/_api/forms/messages${query}`)).json()) as {
        messages: FormMessage[];
      }
    ).messages;
  return Object.assign(engine, { dir, id, send, messages, mails, page });
}

test("a form nobody set up works: it is sent to the inbox, and says thank you", async () => {
  const { url, id, send, messages, dir, api } = await site();
  const html = await (await fetch(`${url}/contact`)).text();
  expect(html).toContain(`action="/_forms/${id}" method="post"`);
  expect(html).toContain('name="_website"');
  // Nothing is made on disk for a site without messages.
  expect(existsSync(join(dir, ".cms", "forms.db"))).toBe(false);

  const response = await send({ message: "Hi <b>there</b>", email: "ada@example.com", extra: "1" });
  expect(response.status).toBe(200);
  const thanks = await response.text();
  expect(thanks).toContain("Your message has been sent.");
  expect(thanks).toContain(`${url}/contact`);
  const [message] = await messages();
  expect(message).toMatchObject({ formName: "Contact", status: "unread", page: "/contact" });
  expect(message?.values).toEqual([
    { name: "email", label: "Your email", value: "ada@example.com" },
    { name: "message", label: "Message", value: "Hi <b>there</b>" },
    { name: "extra", label: "extra", value: "1" },
  ]);

  await api(`/_api/forms/messages/${message?.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "read" }),
  });
  const forms = (await (await api("/_api/forms")).json()) as { forms: unknown[] };
  expect(forms.forms).toEqual([
    { id, name: "Contact", page: "/contact", total: 1, unread: 0, spam: 0 },
  ]);
  expect((await api(`/_api/forms/messages/${message?.id}`, { method: "DELETE" })).status).toBe(200);
  expect(await messages()).toEqual([]);
});

test("what the browser would refuse is refused, and what a program sends is put aside", async () => {
  const { send, messages, url } = await site();
  const missing = await send({ message: "Hi" });
  expect(missing.status).toBe(400);
  expect(await missing.text()).toContain("“Your email” has to be filled in.");
  expect((await send({ email: "nobody" })).status).toBe(400);
  expect((await send({ email: "a@example.com", _website: "http://spam" })).status).toBe(200);
  expect(await messages()).toEqual([]);
  expect(await messages("?spam=1")).toHaveLength(1);
  expect((await send({ email: "a@example.com", message: "x".repeat(200_000) })).status).toBe(413);
  expect((await fetch(`${url}/_forms/nope`, { method: "POST" })).status).toBe(404);
});

test("one address cannot flood the inbox", async () => {
  const { send, messages } = await site();
  const seen: number[] = [];
  for (let i = 0; i < 12; i++) seen.push((await send({ email: "a@example.com" })).status);
  expect(seen.filter((status) => status === 200)).toHaveLength(10);
  expect(seen.at(-1)).toBe(429);
  expect(await messages()).toHaveLength(10);
});

test("people are told by email, and a visitor is sent on to a page of the site", async () => {
  const { command, id, send, mails, url } = await site();
  await command("form.update", {
    id,
    name: "Sales",
    notify: ["sales@example.com"],
    success: "/thanks",
  });
  const response = await send({ email: "ada@example.com", message: "Hello" });
  expect([response.status, response.headers.get("location")]).toEqual([303, `${url}/thanks`]);
  expect(mails).toHaveLength(1);
  expect(mails[0]).toMatchObject({ to: ["sales@example.com"], replyTo: "ada@example.com" });
  expect(mails[0]?.text).toContain("Your email:\nada@example.com");

  // From a copy of the site elsewhere: back to it once the site says that is its address.
  const elsewhere = { origin: "https://example.com", referer: "https://example.com/" };
  const lost = await send({ email: "ada@example.com" }, elsewhere);
  expect(lost.headers.get("location")).toBe("/thanks");
  await command("site.setUrl", { url: "https://example.com" });
  const found = await send({ email: "ada@example.com" }, elsewhere);
  expect(found.headers.get("location")).toBe("https://example.com/thanks");
});

test("a form that goes elsewhere, asks for a password or searches is left alone", async () => {
  const { command, page, url } = await site();
  const forms = [
    { tag: "form", props: { action: "https://example.org/x" } },
    { tag: "form", children: [input({ type: "password", name: "p" })] },
    { tag: "form", props: { method: "get" } },
  ];
  for (const node of forms) await command("node.insert", { parentId: page.rootNodeId, node });
  const html = await (await fetch(`${url}/contact`)).text();
  expect(html.match(/\/_forms\//g)).toHaveLength(1);
});

test("a spreadsheet gets the messages, without running what is in them", async () => {
  const { send, api } = await site();
  await send({ email: "a@example.com", message: '=1+1 "quoted", twice' });
  const csv = await (await api("/_api/forms/messages.csv")).text();
  expect(csv).toContain("Received,Page,Your email,Message\r\n");
  expect(csv).toContain(`a@example.com,"'=1+1 ""quoted"", twice"\r\n`);
  expect((await api("/_api/forms", { token: null })).status).toBe(401);
});

test("a static build says where its forms have to go", async () => {
  const { dir, site: open, command, id } = await site();
  const outDir = await tempDir("forms-out");
  const plain = await build({ dir, doc: open.doc }, { target: "static", outDir });
  expect(plain.warnings.some((text) => text.startsWith("1 form (Contact)"))).toBe(true);
  await command("site.update", { set: { formsUrl: "https://studio.example.com/" } });
  const told = await build({ dir, doc: open.doc }, { target: "static", outDir });
  expect(told.warnings.some((text) => text.includes("form"))).toBe(false);
  expect(await Bun.file(join(outDir, "contact/index.html")).text()).toContain(
    `action="https://studio.example.com/_forms/${id}"`,
  );
});

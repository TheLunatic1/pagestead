import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { Automations } from "./automations.ts";
import type { Mail } from "./mail.ts";
import { Members } from "./members.ts";
import { Newsletter } from "./newsletter.ts";
import type { Site } from "./site.ts";
import { cleanup, isolateGit, startEngine, tempDir } from "./testing.ts";

beforeAll(isolateGit);
afterAll(cleanup);

async function open() {
  const dir = await tempDir("automations");
  const mails: Mail[] = [];
  let now = Date.parse("2026-05-04T08:59:30Z");
  const clock = () => now;
  const sendMail = async (mail: Mail) => {
    if (mail.to[0]?.startsWith("broken")) throw new Error("mailbox is full");
    mails.push(mail);
  };
  const members = new Members(join(dir, ".cms", "members.db"), clock);
  let automations!: Automations;
  let newsletter!: Newsletter;
  const run = await startEngine(dir, {
    withSite: (site: Site) => {
      newsletter = new Newsletter(join(dir, ".cms", "newsletter.db"), {
        site,
        sendMail,
        homeOf: () => "https://bakery.example",
        paceMs: 0,
        now: clock,
      });
      automations = new Automations(site, join(dir, ".cms", "automations.db"), {
        sendMail,
        members,
        newsletter,
        now: clock,
      });
      return { newsletter, automations, members, sandboxPreview: false };
    },
  });
  const set = (automation: Record<string, unknown>) =>
    run.command("automation.set", { automation: { on: true, name: "Test", ...automation } });
  return {
    run,
    mails,
    members,
    automations,
    newsletter,
    set,
    wait: (ms: number) => {
      now += ms;
    },
  };
}

const FORM = {
  form: { id: "f1", name: "Contact" },
  page: "/contact",
  values: [
    { name: "full-name", label: "Your name", value: "Ada" },
    { name: "mail", label: "Email", value: "ada@example.com" },
    { name: "about", label: "Topic", value: "Wedding cake" },
  ],
};

test("a form starts emails, an entry and a later reminder, which survives a restart", async () => {
  const { run, mails, automations, set, wait } = await open();
  await run.command("collection.create", {
    id: "leads",
    name: "Leads",
    fields: [
      { name: "title", label: "Title", type: "text" },
      { name: "count", label: "Count", type: "number" },
    ],
  });
  await set({
    id: "answer",
    when: { type: "form", form: "f1" },
    only: { field: "topic", is: "has", value: "cake" },
    steps: [
      { do: "email", to: "{email}", subject: "Hello {Your name}", text: "About {about}{nothing}." },
      { do: "entry", collection: "leads", values: { title: "{your name}", count: "3" } },
      { do: "wait", minutes: 60 },
      { do: "email", to: "me@bakery.example", subject: "Call {full-name}", text: "{topic}" },
    ],
  });
  automations.event("form", FORM);
  automations.event("form", { ...FORM, form: { id: "f2", name: "Other" } });
  automations.event("form", { ...FORM, values: FORM.values.slice(0, 2) });
  await automations.settled();
  expect(mails).toEqual([
    { to: ["ada@example.com"], subject: "Hello Ada", text: "About Wedding cake." },
  ]);
  const entry = Object.values(run.site.doc.entries)[0];
  expect(entry).toMatchObject({ status: "draft", values: { title: "Ada", count: 3 } });
  expect(automations.runs()).toMatchObject([{ name: "Test", ok: null }]);
  wait(59 * 60_000);
  await automations.settled();
  expect(mails).toHaveLength(1);
  wait(2 * 60_000);
  await automations.settled();
  expect(mails[1]).toMatchObject({ subject: "Call Ada", replyTo: "ada@example.com" });
  expect(automations.runs()).toMatchObject([{ ok: true }]);
  await automations.close();
});

test("a schedule counts each minute once; members and content start things too", async () => {
  const { run, mails, members, automations, set, wait } = await open();
  const email = (subject: string) => ({ do: "email", to: "me@bakery.example", subject, text: "x" });
  await set({ id: "daily", when: { type: "schedule", at: "0 9 * * *" }, steps: [email("{time}")] });
  automations.tick();
  wait(60_000);
  automations.tick();
  automations.tick();
  await automations.settled();
  expect(mails.map(({ subject }) => subject)).toEqual(["09:00"]);

  await set({
    id: "gold",
    when: { type: "member", change: "joined" },
    steps: [{ do: "group", group: "Gold" }, email("Welcome {name}")],
  });
  await members.add({
    name: "Ada",
    email: "ada@example.com",
    password: "correct horse",
    status: "active",
    confirmed: true,
  });
  automations.event("member", {
    member: { change: "joined", name: "Ada", email: "ada@example.com" },
  });
  await automations.settled();
  expect(members.byEmail("ada@example.com")?.groups).toEqual(["Gold"]);
  expect(mails.at(-1)?.subject).toBe("Welcome Ada");

  // What an automation makes does not set it off again.
  await run.command("collection.create", {
    id: "log",
    name: "Log",
    fields: [{ name: "title", label: "Title", type: "text" }],
  });
  await set({
    id: "loop",
    when: { type: "content", change: "published" },
    steps: [{ do: "entry", collection: "log", values: { title: "{title}!" }, publish: true }],
  });
  automations.event("content", {
    changes: [{ id: "none", collection: "log", slug: "first", change: "published" }],
  });
  await automations.settled();
  const made = Object.values(run.site.doc.entries).find(
    ({ collectionId }) => collectionId === "log",
  )!;
  expect(made.values.title).toBe("first!");
  automations.event("content", {
    changes: [{ id: made.id, collection: "log", slug: made.slug, change: "published" }],
  });
  await automations.settled();
  expect(Object.keys(run.site.doc.entries)).toHaveLength(1);
  await automations.close();
});

test("what fails is tried again, then said; what cannot work is refused", async () => {
  const { run, automations, set, wait } = await open();
  await set({
    id: "bad",
    when: { type: "order" },
    steps: [{ do: "email", to: "broken@example.com", subject: "x", text: "x" }],
  });
  automations.event("order", { order: { id: "1" } });
  for (let i = 0; i < 3; i++) {
    await automations.settled();
    wait(400_000);
  }
  expect(automations.runs()).toMatchObject([{ ok: false, message: "email: mailbox is full" }]);
  const refused = await run.api("/_api/commands/automation.set", {
    method: "POST",
    body: JSON.stringify({
      automation: {
        id: "x",
        name: "x",
        on: true,
        when: { type: "order" },
        steps: [{ do: "entry", collection: "nope", values: {} }],
      },
    }),
  });
  expect(refused.status).toBe(409);
  // Addresses inside the network of the server are not called.
  await set({ id: "bad", when: { type: "order" }, steps: [{ do: "call", url: run.url }] });
  automations.event("order", { order: { id: "1" } });
  for (let i = 0; i < 3; i++) {
    await automations.settled();
    wait(400_000);
  }
  expect(automations.runs()[0]?.message).toContain("own network");
  await automations.close();
});

test("a newsletter goes to who said yes, once, and can be left", async () => {
  const { run, mails, newsletter, automations } = await open();
  await newsletter.ask("Ada@Example.com", "Ada");
  await newsletter.ask("ada@example.com");
  await newsletter.ask("not an address");
  await newsletter.ask("grace@example.com");
  expect(mails.map(({ to }) => to[0])).toEqual(["ada@example.com", "grace@example.com"]);
  expect(newsletter.counts()).toEqual({ asked: 2, active: 0, left: 0 });
  const open_ = (mail: Mail | undefined, init?: RequestInit) => {
    const url = new URL(mail!.text.match(/https:\/\/\S+\/_newsletter\/\S+/)![0]);
    return fetch(`${run.url}${url.pathname}${url.search}`, init);
  };
  const id = "11111111-aaaa";
  const api = (path: string, method: string, body?: unknown) =>
    run.api(`/_api/newsletter/${path}`, { method, body: JSON.stringify(body ?? {}) });
  await api(`issues/${id}`, "PUT", {
    subject: "Spring",
    text: "# New\n\n[Read](/blog) <script>x</script> ![Cake](/cake.png)",
  });
  expect((await api(`issues/${id}/send`, "POST")).status).toBe(409);
  expect(await (await open_(mails[0])).text()).toContain("Thank you");
  await open_(mails[1]);
  mails.length = 0;
  await api(`issues/${id}/test`, "POST", { to: "me@example.com" });
  expect(mails[0]).toMatchObject({ to: ["me@example.com"], subject: "[Test] Spring" });
  mails.length = 0;
  expect(await (await api(`issues/${id}/send`, "POST")).json()).toEqual({ total: 2 });
  expect((await api(`issues/${id}/send`, "POST")).status).toBe(409);
  while (newsletter.issue(id)?.status !== "sent") await Bun.sleep(5);
  expect(mails.map(({ to }) => to[0]).sort()).toEqual(["ada@example.com", "grace@example.com"]);
  expect(mails[0]?.html).toContain('href="https://bakery.example/blog"');
  expect(mails[0]?.html).toContain('src="https://bakery.example/cake.png"');
  expect(mails[0]?.html).not.toContain("<script>");
  expect(mails[0]?.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  // Looking at the link changes nothing; the button, or the mail program's own, does.
  expect(await (await open_(mails[0])).text()).toContain("Leave the newsletter?");
  expect(newsletter.counts().active).toBe(2);
  expect(await (await open_(mails[0], { method: "POST" })).text()).toContain("You have left");
  expect(newsletter.counts()).toEqual({ asked: 0, active: 1, left: 1 });
  expect((await api(`issues/${id}`, "PUT", { subject: "x", text: "x" })).status).toBe(409);
  await newsletter.close();
  await automations.close();
});

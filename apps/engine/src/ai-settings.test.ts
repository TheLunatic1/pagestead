import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSettings, AiSettingsInput, checkAddress } from "./ai-settings.ts";

const KEY = "sk-ant-very-secret-0123456789";
let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "cms ai "));
  file = join(dir, ".cms", "ai.json");
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

const keyOf = async (id: string) => {
  const saved = JSON.parse(await readFile(file, "utf8")) as {
    providers: Record<string, { key?: string }>;
  };
  return saved.providers[id]?.key;
};

describe("AiSettings", () => {
  it("is not ready until somebody chooses, and says nothing of the key", async () => {
    const settings = new AiSettings(file);
    expect(await settings.view(true)).toMatchObject({ ready: false, canConfigure: true });
    await expect(settings.connect()).rejects.toThrow("not set up yet");
    expect(existsSync(file)).toBe(false);

    await settings.update({ provider: "anthropic", key: KEY });
    const view = await settings.view(true);
    expect(view).toMatchObject({ ready: true, provider: "anthropic", model: "claude-opus-5-6" });
    expect(view.providers.filter((each) => each.hasKey).map((each) => each.id)).toEqual([
      "anthropic",
    ]);
    expect(JSON.stringify(view)).not.toContain(KEY);
    expect(await settings.view(false)).toMatchObject({ ready: true, canConfigure: false });
    expect(await keyOf("anthropic")).toBe(KEY);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);

    // What is on the disk is what the next start reads.
    expect(await new AiSettings(file).view(true)).toEqual(view);
    await settings.update({ provider: "anthropic", key: "" });
    expect((await settings.view(true)).ready).toBe(false);
    expect(await readFile(file, "utf8")).not.toContain(KEY);
  });

  it("keeps each provider's key, and drops one whose address changes", async () => {
    const settings = new AiSettings(file);
    await settings.update({ provider: "anthropic", key: KEY });
    await settings.update({ provider: "openai", key: "sk-other", model: "gpt-x" });
    await settings.update({ provider: "anthropic" });
    expect((await settings.view(true)).ready).toBe(true);
    expect(await keyOf("openai")).toBe("sk-other");

    await settings.update({ provider: "anthropic", baseUrl: "https://elsewhere.example.com" });
    expect(await keyOf("anthropic")).toBeUndefined();
    expect((await settings.view(true)).ready).toBe(false);
    const seen = (await settings.view(false)).providers.find((each) => each.id === "anthropic");
    expect(seen?.baseUrl).not.toContain("elsewhere");
  });

  it("does what the environment says, and cannot be changed then", async () => {
    await new AiSettings(file).update({ provider: "openai", key: "sk-saved" });
    const settings = new AiSettings(file, { CMS_AI_KEY: KEY, CMS_AI_MODEL: "claude-x" });
    const view = await settings.view(true);
    expect(view).toMatchObject({
      ready: true,
      provider: "anthropic",
      model: "claude-x",
      canConfigure: false,
    });
    expect(JSON.stringify(view)).not.toContain(KEY);
    await expect(settings.update({ provider: "openai" })).rejects.toThrow("environment");
    expect(() => new AiSettings(file, { CMS_AI_PROVIDER: "nobody" })).toThrow("CMS_AI_PROVIDER");
  });

  it("takes the first model of a server of one's own", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ data: [{ id: "qwen" }, { id: "b" }] }));
    const settings = new AiSettings(file);
    await settings.update({ provider: "ollama" });
    expect(await settings.view(true)).toMatchObject({ ready: true, model: "qwen" });
    expect((await settings.connect()).provider.local).toBe(true);
  });

  it("refuses what it cannot use", async () => {
    for (const input of [
      { provider: "nobody" },
      { provider: "openai", key: "a\r\nX-Evil: 1" },
      { provider: "openai", key: "a", other: 1 },
      { model: "x" },
    ])
      expect(AiSettingsInput.safeParse(input).success, JSON.stringify(input)).toBe(false);
    await expect(new AiSettings(file).update({ provider: "custom" })).rejects.toThrow("address");
    expect(existsSync(file)).toBe(false);
  });

  it("keeps the key out of the log when the file is damaged", async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(join(dir, ".cms"));
    await writeFile(file, `{"providers":{"anthropic":{"key":"${KEY}"`);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await new AiSettings(file).view(true)).ready).toBe(false);
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    log.mockRestore();
  });
});

describe("checkAddress", () => {
  it("takes https anywhere and http only nearby", async () => {
    expect(await checkAddress("https://ai.example.com/v1/")).toBe("https://ai.example.com/v1");
    for (const near of ["127.0.0.1:1234", "192.168.0.5", "10.1.2.3", "172.20.0.1", "[::1]:80"])
      expect(await checkAddress(`http://${near}/v1`)).toContain("http://");
    for (const wrong of [
      "http://8.8.8.8/v1",
      "http://169.254.169.254/latest",
      "http://172.32.0.1",
      "http://[::ffff:8.8.8.8]/",
      "file:///etc/passwd",
      "https://me:secret@ai.example.com",
      "https://ai.example.com/v1?key=1",
      "nonsense",
    ])
      await expect(checkAddress(wrong), wrong).rejects.toThrow();
  });
});

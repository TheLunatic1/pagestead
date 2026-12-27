import { describe, expect, it } from "vitest";
import {
  creditAgents,
  isCreditEmail,
  isCreditName,
  NO_AGENT_CREDIT,
  readAgentCredit,
} from "./agent-credit.ts";

const agents = [
  { name: "Layout Agent", email: "layout@agents.localhost" },
  { name: "copy-bot", email: "copy-bot@agents.localhost" },
];

describe("readAgentCredit", () => {
  it("is off unless the setting says exactly `enabled: true`", () => {
    expect(readAgentCredit({})).toEqual(NO_AGENT_CREDIT);
    for (const value of [null, true, "on", 1, [], { enabled: "true" }, { enabled: 1 }])
      expect(readAgentCredit({ agentCredit: value }).enabled).toBe(false);
    expect(readAgentCredit({ agentCredit: { enabled: true } })).toEqual({
      enabled: true,
      name: "",
      email: "",
    });
  });

  it("does not read a member every object has as the setting", () => {
    expect(readAgentCredit(Object.create({ agentCredit: { enabled: true } }))).toEqual(
      NO_AGENT_CREDIT,
    );
  });

  it("trims the name and address, and drops what cannot be written into a commit", () => {
    expect(
      readAgentCredit({ agentCredit: { enabled: true, name: "  Site AI ", email: " ai@x.test " } }),
    ).toEqual({ enabled: true, name: "Site AI", email: "ai@x.test" });
    expect(
      readAgentCredit({
        agentCredit: { enabled: true, name: "Eve\nSigned-off-by: x", email: "a b@x.test" },
      }),
    ).toEqual({ enabled: true, name: "", email: "" });
    expect(readAgentCredit({ agentCredit: { enabled: true, name: 5, email: {} } })).toEqual({
      enabled: true,
      name: "",
      email: "",
    });
  });
});

describe("creditAgents", () => {
  it("credits nobody when the setting is off", () => {
    expect(creditAgents(agents, NO_AGENT_CREDIT)).toEqual([]);
    expect(creditAgents(agents, { enabled: false, name: "X", email: "x@y.z" })).toEqual([]);
  });

  it("credits each agent as itself when no identity is set", () => {
    expect(creditAgents(agents, { enabled: true, name: "", email: "" })).toEqual(agents);
  });

  it("uses the configured identity, once, however many agents worked", () => {
    expect(creditAgents(agents, { enabled: true, name: "Site AI", email: "ai@x.test" })).toEqual([
      { name: "Site AI", email: "ai@x.test" },
    ]);
    expect(creditAgents([], { enabled: true, name: "Site AI", email: "ai@x.test" })).toEqual([]);
  });

  it("replaces only the part that is set", () => {
    expect(creditAgents(agents, { enabled: true, name: "", email: "ai@x.test" })).toEqual([
      { name: "Layout Agent", email: "ai@x.test" },
      { name: "copy-bot", email: "ai@x.test" },
    ]);
    expect(creditAgents(agents, { enabled: true, name: "Site AI", email: "" })).toEqual([
      { name: "Site AI", email: "layout@agents.localhost" },
      { name: "Site AI", email: "copy-bot@agents.localhost" },
    ]);
  });
});

describe("what a commit line can hold", () => {
  it("refuses angle brackets, line breaks and, in an address, spaces", () => {
    expect(isCreditName("MCP agent")).toBe(true);
    expect(isCreditName("")).toBe(true);
    expect(isCreditName("a <b>")).toBe(false);
    expect(isCreditName("a\nb")).toBe(false);
    expect(isCreditEmail("mcp@agents.localhost")).toBe(true);
    expect(isCreditEmail("a b@x")).toBe(false);
    expect(isCreditEmail("a>@x")).toBe(false);
  });
});

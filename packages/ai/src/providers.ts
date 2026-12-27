import { anthropic } from "./anthropic.ts";
import { chat } from "./chat.ts";
import type { Endpoint } from "./http.ts";
import { openai } from "./openai.ts";
import type { Adapter } from "./types.ts";

export interface ProviderInfo {
  id: string;
  name: string;
  /** Nothing works without a key. */
  needsKey: boolean;
  /** Runs on the person's own machine. */
  local: boolean;
  /** Where it is unless the settings say otherwise; "" when only the person can know. */
  baseUrl: string;
  /** "" when it depends on what is installed there. */
  defaultModel: string;
  /** Where to get a key; "" when there is none to get. */
  keyUrl: string;
}

interface Provider extends ProviderInfo {
  adapter(endpoint: Endpoint): Adapter;
}

const PROVIDER_LIST: readonly Provider[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    needsKey: true,
    local: false,
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-opus-5-6",
    keyUrl: "https://platform.claude.com/settings/keys",
    adapter: anthropic,
  },
  {
    id: "openai",
    name: "OpenAI",
    needsKey: true,
    local: false,
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-6.3-astra",
    keyUrl: "https://platform.openai.com/api-keys",
    adapter: openai,
  },
  {
    id: "gemini",
    name: "Google Gemini",
    needsKey: true,
    local: false,
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-3.8-flash",
    keyUrl: "https://aistudio.google.com/apikey",
    adapter: chat,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    needsKey: true,
    local: false,
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-opus-5.6",
    keyUrl: "https://openrouter.ai/settings/keys",
    adapter: (endpoint) => chat(endpoint, { openrouter: true }),
  },
  {
    id: "ollama",
    name: "Ollama",
    needsKey: false,
    local: true,
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "",
    keyUrl: "",
    adapter: chat,
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    needsKey: false,
    local: true,
    baseUrl: "http://localhost:1234/v1",
    defaultModel: "",
    keyUrl: "",
    adapter: chat,
  },
  {
    id: "custom",
    name: "Other (OpenAI-compatible)",
    needsKey: false,
    local: false,
    baseUrl: "",
    defaultModel: "",
    keyUrl: "",
    adapter: chat,
  },
];

export const PROVIDERS: readonly ProviderInfo[] = PROVIDER_LIST.map(
  ({ adapter: _adapter, ...info }) => info,
);

export function providerInfo(id: string): ProviderInfo | undefined {
  return PROVIDERS.find((provider) => provider.id === id);
}

export function createAdapter(id: string, endpoint: Omit<Endpoint, "name">): Adapter {
  const provider = PROVIDER_LIST.find((each) => each.id === id);
  if (!provider) throw new Error(`there is no AI provider ${id}`);
  return provider.adapter({
    ...endpoint,
    name: provider.id === "custom" ? "The AI server" : provider.name,
    baseUrl: endpoint.baseUrl.replace(/\/+$/, ""),
  });
}

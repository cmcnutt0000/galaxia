import { env } from "@/lib/env";

export type AiProvider = "anthropic" | "openai";
export type AiProfile = "primary" | "fast";

const DEFAULTS: Record<AiProvider, { baseUrl: string; primary: string; fast: string }> = {
  anthropic: {
    baseUrl: "https://api.anthropic.com/v1",
    primary: "claude-opus-5",
    fast: "claude-haiku-4-5-20251001",
  },
  openai: {
    baseUrl: "https://api.openai.com/v1",
    primary: "gpt-5.6",
    fast: "gpt-5.6-luna",
  },
};

function asProvider(value: string): AiProvider | null {
  return ["anthropic", "openai"].includes(value)
    ? (value as AiProvider)
    : null;
}

export function getAiProvider(): AiProvider {
  const requested = env.AI_PROVIDER.trim().toLowerCase();
  const explicit = asProvider(requested);
  if (explicit) return explicit;
  if (requested) {
    throw new Error('Unsupported AI provider. Choose "anthropic" or "openai".');
  }
  if (env.OPENAI_API_KEY) return "openai";
  return "anthropic";
}

export function getAiConfig(profile: AiProfile = "primary") {
  const provider = getAiProvider();
  const defaults = DEFAULTS[provider];
  const apiKey =
    env.AI_API_KEY ||
    (provider === "anthropic" ? env.ANTHROPIC_API_KEY : env.OPENAI_API_KEY);
  const model = profile === "fast" ? defaults.fast : defaults.primary;
  const baseUrl = defaults.baseUrl;

  return { provider, apiKey, model, baseUrl };
}

export function hasAiConfig(): boolean {
  return Boolean(getAiConfig().apiKey);
}

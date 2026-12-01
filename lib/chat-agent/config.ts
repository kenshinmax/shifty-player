/** Registration chat agent settings, all from environment variables. */
export type Provider = "ollama" | "anthropic";

const DEFAULT_MODELS: Record<Provider, string> = {
  anthropic: "claude-haiku-5-5",
  ollama: "llama3.1",
};
const DEFAULT_MAX_PER_HOUR = 20;

function provider(): Provider {
  return process.env.CHAT_AGENT_PROVIDER?.trim() === "ollama"
    ? "ollama"
    : "anthropic";
}

/** Off unless CHAT_AGENT_ENABLED=true and the chosen provider is usable. */
export function isChatAgentEnabled(): boolean {
  if (process.env.CHAT_AGENT_ENABLED !== "true") return false;
  if (provider() === "ollama") return true;
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

export function getChatAgentConfig(): {
  provider: Provider;
  model: string;
  ollamaBaseUrl: string;
  maxPerHour: number;
} {
  const chosen = provider();
  const max = Number(process.env.CHAT_AGENT_MAX_PER_HOUR);
  return {
    provider: chosen,
    model: process.env.CHAT_AGENT_MODEL?.trim() || DEFAULT_MODELS[chosen],
    ollamaBaseUrl:
      process.env.OLLAMA_BASE_URL?.trim() || "http://localhost:11434",
    maxPerHour:
      Number.isInteger(max) && max >= 1 ? max : DEFAULT_MAX_PER_HOUR,
  };
}

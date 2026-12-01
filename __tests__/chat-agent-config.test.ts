import { afterEach, describe, expect, it, vi } from "vitest";
import { getChatAgentConfig, isChatAgentEnabled } from "@/lib/chat-agent/config";

afterEach(() => vi.unstubAllEnvs());

function clearEnv() {
  for (const key of [
    "CHAT_AGENT_ENABLED",
    "CHAT_AGENT_PROVIDER",
    "CHAT_AGENT_MODEL",
    "OLLAMA_BASE_URL",
    "CHAT_AGENT_MAX_PER_HOUR",
    "ANTHROPIC_API_KEY",
  ]) {
    vi.stubEnv(key, "");
  }
}

describe("isChatAgentEnabled", () => {
  it("is off unless CHAT_AGENT_ENABLED is exactly true", () => {
    clearEnv();
    vi.stubEnv("ANTHROPIC_API_KEY", "key");
    expect(isChatAgentEnabled()).toBe(false);
    vi.stubEnv("CHAT_AGENT_ENABLED", "yes");
    expect(isChatAgentEnabled()).toBe(false);
  });

  it("needs an Anthropic key by default", () => {
    clearEnv();
    vi.stubEnv("CHAT_AGENT_ENABLED", "true");
    expect(isChatAgentEnabled()).toBe(false);
    vi.stubEnv("ANTHROPIC_API_KEY", "key");
    expect(isChatAgentEnabled()).toBe(true);
  });

  it("needs nothing else with the ollama provider", () => {
    clearEnv();
    vi.stubEnv("CHAT_AGENT_ENABLED", "true");
    vi.stubEnv("CHAT_AGENT_PROVIDER", "ollama");
    expect(isChatAgentEnabled()).toBe(true);
  });
});

describe("getChatAgentConfig", () => {
  it("defaults to anthropic", () => {
    clearEnv();
    expect(getChatAgentConfig()).toEqual({
      provider: "anthropic",
      model: "claude-haiku-5-5",
      ollamaBaseUrl: "http://localhost:11434",
      maxPerHour: 20,
    });
  });

  it("defaults the model to llama3.1 for ollama", () => {
    clearEnv();
    vi.stubEnv("CHAT_AGENT_PROVIDER", "ollama");
    expect(getChatAgentConfig().provider).toBe("ollama");
    expect(getChatAgentConfig().model).toBe("llama3.1");
  });

  it("honours overrides", () => {
    clearEnv();
    vi.stubEnv("CHAT_AGENT_MODEL", "my-model");
    vi.stubEnv("OLLAMA_BASE_URL", "http://host.docker.internal:11434");
    vi.stubEnv("CHAT_AGENT_MAX_PER_HOUR", "5");
    expect(getChatAgentConfig()).toMatchObject({
      model: "my-model",
      ollamaBaseUrl: "http://host.docker.internal:11434",
      maxPerHour: 5,
    });
  });

  it("falls back to 20 for a bad max", () => {
    clearEnv();
    for (const bad of ["abc", "0", "-3"]) {
      vi.stubEnv("CHAT_AGENT_MAX_PER_HOUR", bad);
      expect(getChatAgentConfig().maxPerHour).toBe(20);
    }
  });

  it("falls back to anthropic for an unknown provider", () => {
    clearEnv();
    vi.stubEnv("CHAT_AGENT_PROVIDER", "openai");
    expect(getChatAgentConfig().provider).toBe("anthropic");
  });
});

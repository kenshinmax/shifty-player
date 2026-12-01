import type { ChatMessage } from "@/lib/chat-agent/agent";

export const MAX_MESSAGES = 12;
export const MAX_MESSAGE_CHARS = 500;

/** Validates the parsed JSON body of a chat request. */
export function parseChatRequest(
  body: unknown,
): { messages: ChatMessage[] } | { error: string } {
  const raw = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: "Send at least one message." };
  }
  if (raw.length > MAX_MESSAGES) {
    return { error: `Conversations are limited to ${MAX_MESSAGES} messages.` };
  }
  const messages: ChatMessage[] = [];
  for (const entry of raw) {
    const { role, content } = (entry ?? {}) as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant") return { error: "Invalid message role." };
    if (typeof content !== "string") return { error: "Invalid message content." };
    const text = content.trim();
    if (!text) return { error: "Messages cannot be empty." };
    if (text.length > MAX_MESSAGE_CHARS) {
      return { error: `Messages are limited to ${MAX_MESSAGE_CHARS} characters.` };
    }
    messages.push({ role, content: text });
  }
  if (messages[messages.length - 1].role !== "user") {
    return { error: "The last message must be from the parent." };
  }
  return { messages };
}

/** In-memory sliding window; fine because the app runs as a single instance. */
export function createRateLimiter(opts: {
  max: number;
  windowMs: number;
  now?: () => number;
}): { take(key: string): boolean } {
  const now = opts.now ?? Date.now;
  const hits = new Map<string, number[]>();
  return {
    take(key) {
      const current = now();
      const recent = (hits.get(key) ?? []).filter((t) => current - t < opts.windowMs);
      if (recent.length >= opts.max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(current);
      hits.set(key, recent);
      return true;
    },
  };
}

import type { ChatMessage } from "@/lib/chat-agent/agent";

/**
 * Redacts emails and phone numbers before text reaches the model. Names
 * cannot be detected reliably, so they are covered only by the notice shown
 * in the chat UI.
 */
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Phone-shaped only: optional country code, 3-3-4 digits. Dates, ranges and
// counts ("July 7-11 2027", "2026-2027", "500-1000") are not matched. Local
// 7-digit numbers and non-US formats are not redacted.
const PHONE = /(?<!\d)(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;

export function scrubMessage(text: string): string {
  return text.replace(EMAIL, "[email removed]").replace(PHONE, "[phone removed]");
}

/** History comes from the client, so assistant messages are scrubbed too. */
export function scrubMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => ({ ...message, content: scrubMessage(message.content) }));
}

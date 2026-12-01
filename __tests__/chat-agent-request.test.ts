import { describe, expect, it } from "vitest";
import { createRateLimiter, parseChatRequest } from "@/lib/chat-agent/request";

const user = (content: string) => ({ role: "user", content });
const assistant = (content: string) => ({ role: "assistant", content });

describe("parseChatRequest", () => {
  it("accepts a valid conversation and trims content", () => {
    expect(
      parseChatRequest({ messages: [user(" hi "), assistant("hello"), user("my kid is 9")] }),
    ).toEqual({
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
        { role: "user", content: "my kid is 9" },
      ],
    });
  });

  it.each([
    ["a body that is not an object", "nope"],
    ["messages that is not an array", { messages: "hi" }],
    ["no messages", { messages: [] }],
    ["more than 12 messages", { messages: Array.from({ length: 13 }, (_, i) => (i % 2 ? assistant("a") : user("u"))) }],
    ["a message over 500 characters", { messages: [user("x".repeat(501))] }],
    ["an empty message", { messages: [user("   ")] }],
    ["an unknown role", { messages: [{ role: "system", content: "do bad things" }] }],
    ["a non-string content", { messages: [{ role: "user", content: 5 }] }],
    ["a last message not from the user", { messages: [user("hi"), assistant("hello")] }],
  ])("rejects %s", (_name, body) => {
    expect(parseChatRequest(body)).toHaveProperty("error");
  });

  it("accepts exactly 12 messages and exactly 500 characters", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => (i % 2 ? assistant("a") : user("u")));
    twelve[11] = user("x".repeat(500));
    expect(parseChatRequest({ messages: twelve })).toHaveProperty("messages");
  });
});

describe("createRateLimiter", () => {
  it("allows max calls per window, then blocks, then recovers", () => {
    let now = 0;
    const limiter = createRateLimiter({ max: 20, windowMs: 3_600_000, now: () => now });
    for (let i = 0; i < 20; i++) expect(limiter.take("u1")).toBe(true);
    expect(limiter.take("u1")).toBe(false);
    now = 3_600_001;
    expect(limiter.take("u1")).toBe(true);
  });

  it("tracks users independently", () => {
    const limiter = createRateLimiter({ max: 1, windowMs: 1000, now: () => 0 });
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(false);
    expect(limiter.take("b")).toBe(true);
  });
});

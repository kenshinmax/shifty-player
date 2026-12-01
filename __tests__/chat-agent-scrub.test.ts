import { describe, expect, it } from "vitest";
import { scrubMessage, scrubMessages } from "@/lib/chat-agent/scrub";

describe("scrubMessage", () => {
  it("removes email addresses", () => {
    expect(scrubMessage("mail me at a.b+c@example.co.uk please")).toBe(
      "mail me at [email removed] please",
    );
  });

  it.each(["555-123-4567", "(555) 123-4567", "+1 555 123 4567", "5551234567", "555.123.4567"])(
    "removes the phone number %s",
    (phone) => {
      expect(scrubMessage(`call ${phone} tonight`)).toBe("call [phone removed] tonight");
      expect(scrubMessage(`call me on ${phone}.`)).toBe("call me on [phone removed].");
    },
  );

  it("keeps ordinary numbers", () => {
    const text = "grade 3, summer 2027, week 2, $460, 12 spots, ages 8-10";
    expect(scrubMessage(text)).toBe(text);
  });

  it("keeps dates, ranges and counts a parent types when asking about schedules", () => {
    for (const text of [
      "Can he do July 7-11 2027?",
      "Is 2027-07-06 open?",
      "the 2026-2027 season",
      "budget 500-1000",
      "weeks 1 2 3 4 5 6 7",
    ]) {
      expect(scrubMessage(text)).toBe(text);
    }
  });

  it("returns clean text and the empty string unchanged", () => {
    expect(scrubMessage("My daughter is a beginner")).toBe("My daughter is a beginner");
    expect(scrubMessage("")).toBe("");
  });

  it("does not scrub names (the UI notice covers names)", () => {
    expect(scrubMessage("Mia Johnson is 9")).toBe("Mia Johnson is 9");
  });
});

describe("scrubMessages", () => {
  it("scrubs every message, user and assistant, keeping roles and order", () => {
    expect(
      scrubMessages([
        { role: "user", content: "me@x.com" },
        { role: "assistant", content: "call 555-123-4567" },
        { role: "user", content: "ok" },
      ]),
    ).toEqual([
      { role: "user", content: "[email removed]" },
      { role: "assistant", content: "call [phone removed]" },
      { role: "user", content: "ok" },
    ]);
  });
});

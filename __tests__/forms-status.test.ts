import { describe, expect, it } from "vitest";
import { canTransition } from "@/lib/forms/status";

describe("form status transitions", () => {
  it.each([
    ["pending", "uploaded"],
    ["rejected", "uploaded"],
    ["uploaded", "approved"],
    ["uploaded", "rejected"],
  ] as const)("allows %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  it.each([
    ["pending", "approved"],
    ["pending", "rejected"],
    ["approved", "uploaded"],
    ["approved", "rejected"],
    ["uploaded", "pending"],
  ] as const)("blocks %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });
});

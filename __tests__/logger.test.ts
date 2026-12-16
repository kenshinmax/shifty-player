import { afterEach, describe, expect, it, vi } from "vitest";
import { errorFields, logger } from "@/lib/logger";
import { SanitizingLogRecordProcessor } from "@/lib/otel";

afterEach(() => vi.restoreAllMocks());

describe("logger", () => {
  it("writes warnings and errors through console.warn / console.error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    logger.warn("careful", { path: "/api/x" });
    logger.error("broken");
    await new Promise((resolve) => setImmediate(resolve));
    expect(String(warn.mock.calls[0][0])).toContain("careful");
    expect(String(error.mock.calls[0][0])).toContain("broken");
  });

  it("errorFields never includes the error message", () => {
    const err = Object.assign(new Error("secret token abc"), {
      code: "ECONNRESET",
    });
    expect(errorFields(err)).toEqual({
      error_type: "Error",
      error_code: "ECONNRESET",
    });
    expect(JSON.stringify(errorFields(err))).not.toContain("secret");
    expect(errorFields("oops")).toEqual({ error_type: "string" });
  });
});

describe("SanitizingLogRecordProcessor", () => {
  it("redacts unreviewed attributes and truncates long bodies", () => {
    const attributes: Record<string, unknown> = {
      paymentIntentId: "pi_1",
      email: "a@b.com",
    };
    const record = {
      attributes,
      body: "x".repeat(2000),
      setAttribute: (key: string, value: unknown) => {
        attributes[key] = value;
      },
      setBody: (body: string) => {
        record.body = body;
      },
    };
    new SanitizingLogRecordProcessor().onEmit(record as never);
    expect(attributes).toEqual({
      paymentIntentId: "pi_1",
      email: "[REDACTED]",
    });
    expect(record.body).toHaveLength(1000);
  });
});

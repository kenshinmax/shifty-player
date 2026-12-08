import { afterEach, describe, expect, it, vi } from "vitest";

const { createPresignedPost } = vi.hoisted(() => ({
  createPresignedPost: vi.fn(async () => ({ url: "https://s3.test/bucket", fields: { key: "k" } })),
}));
vi.mock("@aws-sdk/s3-presigned-post", () => ({ createPresignedPost }));
vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: vi.fn(async () => "https://s3.test/signed"),
}));

import {
  buildFormKey,
  createMemoryFormStorage,
  isFormsEnabled,
} from "@/lib/forms/storage";
import { createS3FormStorage } from "@/lib/forms/s3-storage";

afterEach(() => {
  vi.unstubAllEnvs();
  createPresignedPost.mockClear();
});

describe("form storage", () => {
  it("builds opaque keys without names", () => {
    const a = buildFormKey("o1", "c1", "fs-1");
    expect(a).toMatch(/^orgs\/o1\/children\/c1\/fs-1-[0-9a-f-]{36}\.pdf$/);
    expect(a).not.toMatch(/\s/);
    expect(buildFormKey("o1", "c1", "fs-1")).not.toBe(a);
  });

  it("is disabled unless FORMS_ENABLED is true", () => {
    expect(isFormsEnabled()).toBe(false);
    vi.stubEnv("FORMS_ENABLED", "true");
    expect(isFormsEnabled()).toBe(true);
  });

  it("fake storage heads and reads stored objects", async () => {
    const s = createMemoryFormStorage();
    expect(await s.head("k")).toBeNull();
    s.putObject("k", new TextEncoder().encode("%PDF-1.7 body"), "application/pdf");
    expect(await s.head("k")).toEqual({ sizeBytes: 13, contentType: "application/pdf" });
    expect(new TextDecoder().decode((await s.readFirstBytes("k", 5))!)).toBe("%PDF-");
    expect(await s.readFirstBytes("missing", 5)).toBeNull();
    expect(await s.createDownloadUrl("k")).toContain("k");
  });

  it("S3 adapter pins type, size, expiry and KMS in the POST policy", async () => {
    vi.stubEnv("FORMS_S3_BUCKET", "bkt");
    vi.stubEnv("AWS_REGION", "us-east-1");
    vi.stubEnv("FORMS_S3_KMS_KEY_ID", "kms-1");
    const s = createS3FormStorage();
    await s.createUploadPost("orgs/o1/x.pdf");
    const args = createPresignedPost.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    const opts = args[1];
    expect(opts.Bucket).toBe("bkt");
    expect(opts.Key).toBe("orgs/o1/x.pdf");
    expect(opts.Expires).toBe(300);
    expect(opts.Conditions).toEqual(
      expect.arrayContaining([
        ["eq", "$Content-Type", "application/pdf"],
        ["content-length-range", 1, 10485760],
        ["eq", "$x-amz-server-side-encryption", "aws:kms"],
        ["eq", "$x-amz-server-side-encryption-aws-kms-key-id", "kms-1"],
      ]),
    );
    expect(opts.Fields).toMatchObject({ "Content-Type": "application/pdf" });
  });
});

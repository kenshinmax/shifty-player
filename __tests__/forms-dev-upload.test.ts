// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as devUpload } from "@/app/api/forms/dev-upload/route";
import { createMemoryFormStorage, resetFormStorage, type MemoryFormStorage } from "@/lib/forms/storage";

let storage: MemoryFormStorage;

function post(parts: { key?: string; type?: string; file?: Blob }) {
  const form = new FormData();
  if (parts.key) form.append("key", parts.key);
  if (parts.type) form.append("Content-Type", parts.type);
  if (parts.file) form.append("file", parts.file, "x.pdf");
  return devUpload(new Request("http://localhost/api/forms/dev-upload", { method: "POST", body: form }));
}

beforeEach(() => {
  storage = createMemoryFormStorage();
  resetFormStorage(storage);
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetFormStorage();
});

describe("dev upload endpoint (in-memory storage only)", () => {
  it("stores a PDF under the given key", async () => {
    const res = await post({ key: "orgs/o/k.pdf", type: "application/pdf", file: new Blob(["%PDF-1.4"]) });
    expect(res.status).toBe(204);
    expect(await storage.head("orgs/o/k.pdf")).toEqual({ sizeBytes: 8, contentType: "application/pdf" });
  });

  it("applies the same type and size rules as S3", async () => {
    expect((await post({ key: "k", type: "image/png", file: new Blob(["x"]) })).status).toBe(400);
    expect((await post({ key: "k", type: "application/pdf", file: new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]) })).status).toBe(400);
    expect((await post({ key: "k", type: "application/pdf" })).status).toBe(400);
    expect((await post({ type: "application/pdf", file: new Blob(["x"]) })).status).toBe(400);
  });

  it("is not available in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await post({ key: "k", type: "application/pdf", file: new Blob(["x"]) })).status).toBe(404);
  });

  it("is not available when real S3 storage is in use", async () => {
    resetFormStorage({ ...storage, putObject: undefined } as never);
    expect((await post({ key: "k", type: "application/pdf", file: new Blob(["x"]) })).status).toBe(404);
  });
});

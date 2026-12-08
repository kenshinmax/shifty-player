import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getChecklist } from "@/app/api/account/forms/route";
import { POST as postUploadUrl } from "@/app/api/forms/submissions/[id]/upload-url/route";
import { POST as postConfirm } from "@/app/api/forms/submissions/[id]/confirm/route";
import {
  buildSessionCookie,
  createSession,
  ensureAuthSeeded,
  registerUser,
  resetAuthStore,
} from "@/lib/db/auth-repository";
import { resetMemoryStore } from "@/lib/db/doc-store";
import { createRequirement, ensureSubmissions, listSubmissionsForOrg } from "@/lib/db/forms-repository";
import { createMemoryFormStorage, resetFormStorage, type MemoryFormStorage } from "@/lib/forms/storage";
import type { Enrollment } from "@/lib/types";

const NOW = "2026-01-01T00:00:00.000Z";
let storage: MemoryFormStorage;
let subId: string;

async function cookieFor(userId: string) {
  return { cookie: buildSessionCookie(await createSession(userId)) };
}
function req(headers: Record<string, string> = {}, body?: unknown) {
  return new Request("http://localhost/api/x", {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const ctx = () => ({ params: Promise.resolve({ id: subId }) });

beforeEach(async () => {
  vi.stubEnv("FORMS_ENABLED", "true");
  storage = createMemoryFormStorage();
  resetFormStorage(storage);
  await resetAuthStore();
  await ensureAuthSeeded();
  resetMemoryStore({
    programs: [{ id: "p1", orgId: "o1", name: "Summer" }],
    children: [{ id: "c1", parentUserId: "user-1", name: "Maya" }],
    enrollments: [
      { id: "e1", orgId: "o1", childId: "c1", programId: "p1", sessionId: "s1", status: "paid", createdAt: NOW } as Enrollment,
    ],
  });
  await createRequirement("o1", { label: "Medical form" });
  await ensureSubmissions("o1");
  subId = (await listSubmissionsForOrg("o1"))[0].id;
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetFormStorage();
});

describe("parent forms API", () => {
  it("404s when the feature flag is off", async () => {
    vi.stubEnv("FORMS_ENABLED", "false");
    expect((await getChecklist(req(await cookieFor("user-1")))).status).toBe(404);
  });

  it("401s when signed out", async () => {
    expect((await getChecklist(req())).status).toBe(401);
    expect((await postUploadUrl(req({}, {}), ctx())).status).toBe(401);
    expect((await postConfirm(req({}, {}), ctx())).status).toBe(401);
  });

  it("returns the checklist without keys", async () => {
    const res = await getChecklist(req(await cookieFor("user-1")));
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(JSON.stringify(body)).not.toMatch(/s3Key|orgs\//);
  });

  it("completes the upload flow", async () => {
    const h = await cookieFor("user-1");
    const up = await postUploadUrl(req(h, {}), ctx());
    expect(up.status).toBe(200);
    const { fields } = await up.json();
    storage.putObject(fields.key, new TextEncoder().encode("%PDF-1.4"), "application/pdf");
    const done = await postConfirm(req(h, { key: fields.key, filename: "m.pdf" }), ctx());
    expect(done.status).toBe(200);
    const body = await done.json();
    expect(body.submission.status).toBe("uploaded");
    expect(JSON.stringify(body)).not.toMatch(/s3Key|orgs\//);
  });

  it("404s for another parent's submission", async () => {
    const other = await registerUser({ name: "Other", email: "other@x.com", password: "pass1234" });
    if (!other.user) throw new Error("setup");
    const h = await cookieFor(other.user.id);
    expect((await postUploadUrl(req(h, {}), ctx())).status).toBe(404);
    expect((await postConfirm(req(h, { key: "k", filename: "f.pdf" }), ctx())).status).toBe(404);
  });

  it("400s on a malformed confirm body", async () => {
    const h = await cookieFor("user-1");
    expect((await postConfirm(req(h, { filename: "f.pdf" }), ctx())).status).toBe(400);
    const bad = new Request("http://localhost/x", { method: "POST", headers: h, body: "{nope" });
    expect((await postConfirm(bad, ctx())).status).toBe(400);
  });

  it("rate limits upload-url to 10 per minute per user", async () => {
    const limited = await registerUser({ name: "Busy", email: "busy@x.com", password: "pass1234" });
    if (!limited.user) throw new Error("setup");
    const h = await cookieFor(limited.user.id);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await postUploadUrl(req(h, {}), ctx())).status);
    expect(statuses[10]).toBe(429);
    expect(statuses.slice(0, 10)).not.toContain(429);
  });
});

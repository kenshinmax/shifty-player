import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as listForms } from "@/app/api/orgs/[orgId]/forms/route";
import { GET as getDownload } from "@/app/api/orgs/[orgId]/forms/[submissionId]/download-url/route";
import { PATCH as patchForm } from "@/app/api/orgs/[orgId]/forms/[submissionId]/route";
import { GET as listReqs, POST as postReq } from "@/app/api/orgs/[orgId]/form-requirements/route";
import { PATCH as patchReq } from "@/app/api/orgs/[orgId]/form-requirements/[requirementId]/route";
import {
  assignOwner,
  buildSessionCookie,
  createSession,
  ensureAuthSeeded,
  resetAuthStore,
} from "@/lib/db/auth-repository";
import { getDocStore, resetMemoryStore } from "@/lib/db/doc-store";
import { createRequirement, ensureSubmissions, getSubmission, listSubmissionsForOrg, saveSubmission } from "@/lib/db/forms-repository";
import { createMemoryFormStorage, resetFormStorage } from "@/lib/forms/storage";
import { defaultOrganization } from "@/lib/organizations";
import type { Enrollment } from "@/lib/types";

const NOW = "2026-01-01T00:00:00.000Z";
const org = (id: string) => ({ ...defaultOrganization(), id, slug: id, name: id });
const enr = (id: string, orgId: string, child: string): Enrollment => ({
  id, orgId, childId: child, programId: `p-${orgId}`, sessionId: `s-${id}`, status: "paid", createdAt: NOW,
});
let owner1: Record<string, string>;
let owner2: Record<string, string>;
let parent: Record<string, string>;
let sub1: string;
let sub2: string;

const cookie = async (id: string) => ({ cookie: buildSessionCookie(await createSession(id)) });
function req(h: Record<string, string>, body?: unknown, method = "GET", url = "http://localhost/x") {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json", ...h },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
function c<T extends Record<string, string> = Record<never, never>>(orgId: string, extra?: T) {
  return { params: Promise.resolve({ orgId, ...extra } as { orgId: string } & T) };
}

beforeEach(async () => {
  vi.stubEnv("FORMS_ENABLED", "true");
  const storage = createMemoryFormStorage();
  resetFormStorage(storage);
  await resetAuthStore();
  await ensureAuthSeeded();
  resetMemoryStore({
    organizations: [org("o1"), org("o2")],
    programs: [
      { id: "p-o1", orgId: "o1", name: "Summer" },
      { id: "p-o2", orgId: "o2", name: "Winter" },
    ],
    children: [
      { id: "c1", parentUserId: "user-1", name: "Maya" },
      { id: "c2", parentUserId: "user-1", name: "Jake" },
      { id: "c3", parentUserId: "user-1", name: "Zed" },
    ],
    enrollments: [enr("e1", "o1", "c1"), enr("e2", "o1", "c2"), enr("e3", "o2", "c3")],
  });
  const a = await assignOwner({ name: "Own One", email: "own1@x.com", password: "pass1234" }, { id: "o1", slug: "o1" });
  const b = await assignOwner({ name: "Own Two", email: "own2@x.com", password: "pass1234" }, { id: "o2", slug: "o2" });
  if (!a.user || !b.user) throw new Error("setup");
  owner1 = await cookie(a.user.id);
  owner2 = await cookie(b.user.id);
  parent = await cookie("user-1");
  await createRequirement("o1", { label: "Medical form" });
  await createRequirement("o2", { label: "Medical form" });
  await ensureSubmissions("o1");
  await ensureSubmissions("o2");
  sub1 = (await listSubmissionsForOrg("o1"))[0].id;
  sub2 = (await listSubmissionsForOrg("o2"))[0].id;
  const s = (await getSubmission(sub1))!;
  const key = `orgs/o1/children/${s.childId}/${sub1}-k.pdf`;
  await saveSubmission({ ...s, status: "uploaded", s3Key: key, originalFilename: "secret-name.pdf" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetFormStorage();
});

describe("staff forms API", () => {
  it("403s for parents and 401s when signed out", async () => {
    expect((await listForms(req(parent), c("o1"))).status).toBe(403);
    expect((await listForms(req({}), c("o1"))).status).toBe(401);
  });

  it("403s for another org's owner", async () => {
    expect((await listForms(req(owner2), c("o1"))).status).toBe(403);
  });

  it("404s when the flag is off", async () => {
    vi.stubEnv("FORMS_ENABLED", "false");
    expect((await listForms(req(owner1), c("o1"))).status).toBe(404);
  });

  it("lists with summary, filters by status, and exposes no storage details", async () => {
    const res = await listForms(req(owner1, undefined, "GET", "http://localhost/x?status=uploaded"), c("o1"));
    const body = await res.json();
    expect(body.submissions).toHaveLength(1);
    expect(body.submissions[0]).toMatchObject({ childName: expect.any(String), programName: "Summer", requirementLabel: "Medical form", status: "uploaded" });
    expect(body.summary).toEqual({ total: 2, pending: 1, uploaded: 1, approved: 0, rejected: 0 });
    expect(JSON.stringify(body)).not.toMatch(/orgs\/|secret-name/);
  });

  it("404s on a submission that belongs to another org", async () => {
    expect((await getDownload(req(owner1), c("o1", { submissionId: sub2 }))).status).toBe(404);
    expect((await patchForm(req(owner1, { status: "approved" }, "PATCH"), c("o1", { submissionId: sub2 }))).status).toBe(404);
  });

  it("returns a download url and writes an audit row", async () => {
    const res = await getDownload(req(owner1), c("o1", { submissionId: sub1 }));
    expect(res.status).toBe(200);
    expect((await res.json()).url).toContain("https://");
    expect(await getDocStore().find("formAudit")).toHaveLength(1);
  });

  it("approves uploaded forms and refuses pending ones", async () => {
    const ok = await patchForm(req(owner1, { status: "approved" }, "PATCH"), c("o1", { submissionId: sub1 }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).submission.status).toBe("approved");
    const other = (await listSubmissionsForOrg("o1")).find((s) => s.id !== sub1)!;
    const bad = await patchForm(req(owner1, { status: "approved" }, "PATCH"), c("o1", { submissionId: other.id }));
    expect(bad.status).toBe(409);
  });

  it("400s on a bad patch body", async () => {
    const res = await patchForm(req(owner1, { status: "pending" }, "PATCH"), c("o1", { submissionId: sub1 }));
    expect(res.status).toBe(400);
  });

  it("creating a requirement backfills paid enrollments exactly once", async () => {
    const res = await postReq(req(owner1, { label: "Waiver copy" }, "POST"), c("o1"));
    expect(res.status).toBe(200);
    expect((await res.json()).created).toBe(2);
    expect((await listSubmissionsForOrg("o1"))).toHaveLength(4);
    expect((await postReq(req(owner1, { label: " " }, "POST"), c("o1"))).status).toBe(400);
  });

  it("lists and deactivates requirements", async () => {
    const list = await (await listReqs(req(owner1), c("o1"))).json();
    expect(list.requirements).toHaveLength(1);
    const id = list.requirements[0].id;
    const res = await patchReq(req(owner1, { active: false }, "PATCH"), c("o1", { requirementId: id }));
    expect((await res.json()).requirement.active).toBe(false);
    expect((await patchReq(req(owner2, { active: false }, "PATCH"), c("o2", { requirementId: id }))).status).toBe(404);
  });
});

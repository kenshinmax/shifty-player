import { beforeEach, describe, expect, it } from "vitest";
import { getDocStore, resetMemoryStore } from "@/lib/db/doc-store";
import { createRequirement, ensureSubmissions, getSubmission, listSubmissionsForOrg } from "@/lib/db/forms-repository";
import { createMemoryFormStorage, type MemoryFormStorage } from "@/lib/forms/storage";
import {
  checklistForParent,
  confirmUpload,
  listFormsForOrg,
  requestDownload,
  requestUpload,
  reviewSubmission,
} from "@/lib/forms/service";
import type { Enrollment } from "@/lib/types";

const NOW = "2026-01-01T00:00:00.000Z";
const PDF = (extra = "") => new TextEncoder().encode(`%PDF-1.7 ${extra}`);
let storage: MemoryFormStorage;
let subId: string;

async function upload(parent = "u1", key?: string, body: Uint8Array = PDF(), type = "application/pdf") {
  const sub = await getSubmission(subId);
  const k = key ?? `orgs/o1/children/${sub!.childId}/${subId}-abc.pdf`;
  storage.putObject(k, body, type);
  return confirmUpload(parent, subId, k, "scan.pdf", storage);
}

beforeEach(async () => {
  storage = createMemoryFormStorage();
  resetMemoryStore({
    programs: [{ id: "p1", orgId: "o1", name: "Summer" }],
    children: [
      { id: "c1", parentUserId: "u1", name: "Maya" },
      { id: "c2", parentUserId: "u2", name: "Jake" },
    ],
    enrollments: [
      { id: "e1", orgId: "o1", childId: "c1", programId: "p1", sessionId: "s1", status: "paid", createdAt: NOW } as Enrollment,
    ],
  });
  await createRequirement("o1", { label: "Medical form" });
  await ensureSubmissions("o1");
  subId = (await listSubmissionsForOrg("o1"))[0].id;
});

describe("forms service", () => {
  it("issues an upload post only to the child's parent", async () => {
    expect(await requestUpload("u2", subId, storage)).toMatchObject({ status: 404 });
    const ok = await requestUpload("u1", subId, storage);
    expect("url" in ok && ok.fields.key).toMatch(/^orgs\/o1\/children\/c1\//);
  });

  it("rejects upload requests once uploaded", async () => {
    await upload();
    expect(await requestUpload("u1", subId, storage)).toMatchObject({ status: 409 });
  });

  it("confirms a valid PDF", async () => {
    const result = await upload();
    expect("submission" in result && result.submission.status).toBe("uploaded");
    expect((await getSubmission(subId))!.sizeBytes).toBeGreaterThan(0);
  });

  it.each([
    ["no object", async () => confirmUpload("u1", subId, "orgs/o1/children/c1/" + subId + "-x.pdf", "a.pdf", storage)],
    ["bad magic bytes", () => upload("u1", undefined, new TextEncoder().encode("hello"))],
    ["wrong content type", () => upload("u1", undefined, PDF(), "text/plain")],
    ["oversized object", () => upload("u1", undefined, new Uint8Array(10 * 1024 * 1024 + 1).fill(37))],
    ["foreign key prefix", () => upload("u1", "orgs/o1/children/c1/fs-other-x.pdf")],
  ])("rejects confirm with %s and leaves status pending", async (_n, run) => {
    expect(await run()).toMatchObject({ status: 400 });
    expect((await getSubmission(subId))!.status).toBe("pending");
  });

  it("blocks another parent from confirming", async () => {
    expect(await upload("u2")).toMatchObject({ status: 404 });
  });

  it("lets staff review only uploaded forms; reject needs a note", async () => {
    expect(await reviewSubmission("o1", "a1", subId, { status: "approved" })).toMatchObject({ status: 409 });
    await upload();
    expect(await reviewSubmission("o1", "a1", subId, { status: "rejected" })).toMatchObject({ status: 400 });
    const r = await reviewSubmission("o1", "a1", subId, { status: "rejected", note: "unreadable" });
    expect("submission" in r && r.submission.reviewNote).toBe("unreadable");
  });

  it("re-upload after rejection clears review fields", async () => {
    await upload();
    await reviewSubmission("o1", "a1", subId, { status: "rejected", note: "blurry" });
    const sub = await getSubmission(subId);
    const key = `orgs/o1/children/${sub!.childId}/${subId}-second.pdf`;
    storage.putObject(key, PDF("v2"), "application/pdf");
    await confirmUpload("u1", subId, key, "v2.pdf", storage);
    const after = (await getSubmission(subId))!;
    expect(after.status).toBe("uploaded");
    expect(after.reviewNote).toBeUndefined();
    expect(after.reviewedAt).toBeUndefined();
  });

  it("download is org-scoped and audited", async () => {
    await upload();
    expect(await requestDownload("o2", "a1", subId, storage)).toMatchObject({ status: 404 });
    const ok = await requestDownload("o1", "a1", subId, storage);
    expect("url" in ok).toBe(true);
    expect(await getDocStore().find("formAudit")).toHaveLength(1);
  });

  it("download 404s when nothing was uploaded", async () => {
    expect(await requestDownload("o1", "a1", subId, storage)).toMatchObject({ status: 404 });
  });

  it("builds a parent checklist without keys or filenames", async () => {
    await upload();
    const { items } = await checklistForParent("u1");
    expect(items).toEqual([
      expect.objectContaining({ orgId: "o1", childName: "Maya", programName: "Summer", requirementLabel: "Medical form", status: "uploaded" }),
    ]);
    expect(JSON.stringify(items)).not.toMatch(/orgs\/|scan\.pdf/);
    expect((await checklistForParent("u2")).items).toHaveLength(0);
  });

  it("hides forms for removed enrollments from parents and staff, and restores them on re-enroll", async () => {
    await upload();
    await getDocStore().updateMany("enrollments", { id: "e1" }, { status: "removed" });
    expect((await checklistForParent("u1")).items).toHaveLength(0);
    const staff = await listFormsForOrg("o1");
    expect(staff.submissions).toHaveLength(0);
    expect(staff.summary.total).toBe(0);
    await getDocStore().updateMany("enrollments", { id: "e1" }, { status: "paid" });
    expect((await checklistForParent("u1")).items).toHaveLength(1);
    expect((await listFormsForOrg("o1")).summary.uploaded).toBe(1);
  });
});

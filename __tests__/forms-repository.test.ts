import { beforeEach, describe, expect, it } from "vitest";
import { resetMemoryStore } from "@/lib/db/doc-store";
import {
  createRequirement,
  ensureSubmissions,
  listRequirements,
  listSubmissionsForOrg,
  recordFormAudit,
  updateRequirement,
} from "@/lib/db/forms-repository";
import { getDocStore } from "@/lib/db/doc-store";
import type { Enrollment } from "@/lib/types";

const NOW = "2026-01-01T00:00:00.000Z";

function enrollment(id: string, orgId: string, programId: string, status: Enrollment["status"]): Enrollment {
  return { id, orgId, childId: `c-${id}`, programId, sessionId: `s-${id}`, status, createdAt: NOW };
}

describe("forms repository", () => {
  beforeEach(() =>
    resetMemoryStore({
      programs: [
        { id: "p1", orgId: "o1", name: "P1" },
        { id: "p2", orgId: "o1", name: "P2" },
        { id: "px", orgId: "o2", name: "PX" },
      ],
      enrollments: [
        enrollment("e1", "o1", "p1", "paid"),
        enrollment("e2", "o1", "p2", "paid"),
        enrollment("e3", "o1", "p1", "removed"),
        enrollment("e4", "o1", "p1", "pending"),
        enrollment("e5", "o2", "px", "paid"),
      ],
    }),
  );

  it("rejects an empty label", async () => {
    expect(await createRequirement("o1", { label: "  " })).toEqual({ error: "Label is required." });
  });

  it("rejects a program from another org", async () => {
    const result = await createRequirement("o1", { label: "Medical", programId: "px" });
    expect("error" in result).toBe(true);
  });

  it("creates one pending submission per paid enrollment, idempotently", async () => {
    await createRequirement("o1", { label: "Medical form" });
    expect(await ensureSubmissions("o1")).toBe(2);
    expect(await ensureSubmissions("o1")).toBe(0);
    const subs = await listSubmissionsForOrg("o1");
    expect(subs).toHaveLength(2);
    expect(subs.every((s) => s.status === "pending")).toBe(true);
    expect(await listSubmissionsForOrg("o2")).toHaveLength(0);
  });

  it("scopes a program requirement to that program", async () => {
    await createRequirement("o1", { label: "Medical", programId: "p1" });
    expect(await ensureSubmissions("o1")).toBe(1);
  });

  it("skips inactive requirements and filters by status", async () => {
    const created = await createRequirement("o1", { label: "Medical" });
    if ("error" in created) throw new Error(created.error);
    await updateRequirement("o1", created.id, { active: false });
    expect(await ensureSubmissions("o1")).toBe(0);
    expect((await listRequirements("o1"))[0].active).toBe(false);
    expect(await listSubmissionsForOrg("o1", { status: "uploaded" })).toHaveLength(0);
  });

  it("records audit entries", async () => {
    await recordFormAudit({ orgId: "o1", submissionId: "fs-1", userId: "u1", action: "view", at: NOW });
    expect(await getDocStore().find("formAudit")).toHaveLength(1);
  });
});

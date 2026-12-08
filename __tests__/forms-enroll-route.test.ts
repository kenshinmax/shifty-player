import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postEnroll } from "@/app/api/orgs/[orgId]/registrations/enroll/route";
import { buildSessionCookie, createSession, ensureAuthSeeded } from "@/lib/db/auth-repository";
import { createRequirement, listSubmissionsForOrg } from "@/lib/db/forms-repository";
import { resetMemoryRegistrationDb } from "@/lib/db/registration-repository";
import { DEFAULT_ORG_ID } from "@/lib/organizations";
import { sampleData } from "@/lib/sample-data";

const ENROLL = {
  playerId: "player-child-1",
  programId: "program-summer-2026",
  clinicId: "clinic-summer-2026-w1",
};

async function enroll() {
  await ensureAuthSeeded();
  const cookie = buildSessionCookie(await createSession("user-1"));
  return postEnroll(
    new Request("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(ENROLL),
    }),
    { params: Promise.resolve({ orgId: DEFAULT_ORG_ID }) },
  );
}

describe("demo/admin enroll route creates the forms checklist", () => {
  beforeEach(async () => {
    resetMemoryRegistrationDb(sampleData);
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    await createRequirement(DEFAULT_ORG_ID, { label: "Medical form" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("adds a pending submission when forms are enabled", async () => {
    vi.stubEnv("FORMS_ENABLED", "true");
    expect((await enroll()).status).toBe(200);
    const subs = await listSubmissionsForOrg(DEFAULT_ORG_ID);
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ status: "pending", childId: ENROLL.playerId });
  });

  it("adds nothing when forms are disabled", async () => {
    vi.stubEnv("FORMS_ENABLED", "false");
    expect((await enroll()).status).toBe(200);
    expect(await listSubmissionsForOrg(DEFAULT_ORG_ID)).toHaveLength(0);
  });
});

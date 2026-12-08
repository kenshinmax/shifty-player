import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as getAccount } from "@/app/api/account/route";
import { buildSessionCookie, createSession, ensureAuthSeeded } from "@/lib/db/auth-repository";
import { getDocStore } from "@/lib/db/doc-store";
import { createRequirement, ensureSubmissions, getSubmission, listSubmissionsForOrg, saveSubmission } from "@/lib/db/forms-repository";
import { getRegistrationState, getStateForViewer, resetMemoryRegistrationDb } from "@/lib/db/registration-repository";
import { buildAgentContext } from "@/lib/chat-agent/catalog";
import { DEFAULT_ORG_ID } from "@/lib/organizations";
import { sampleData } from "@/lib/sample-data";
import type { Child } from "@/lib/types";

const SECRET_KEY = "orgs/org-default/children/SECRET-KEY-123.pdf";
const SECRET_NAME = "SECRET-FILENAME-456.pdf";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

beforeEach(async () => {
  resetMemoryRegistrationDb(sampleData);
  await createRequirement(DEFAULT_ORG_ID, { label: "Medical form" });
  await getDocStore().updateMany("enrollments", { orgId: DEFAULT_ORG_ID }, { status: "paid" });
  await ensureSubmissions(DEFAULT_ORG_ID);
  const sub = (await listSubmissionsForOrg(DEFAULT_ORG_ID))[0];
  await saveSubmission({
    ...(await getSubmission(sub.id))!,
    status: "uploaded",
    s3Key: SECRET_KEY,
    originalFilename: SECRET_NAME,
  });
});

describe("form data stays out of other surfaces", () => {
  it("is absent from registration state for every viewer", async () => {
    const outputs = [
      await getRegistrationState(DEFAULT_ORG_ID),
      await getStateForViewer(DEFAULT_ORG_ID, { kind: "admin" }),
      await getStateForViewer(DEFAULT_ORG_ID, { kind: "parent", userId: "user-1" }),
      await getStateForViewer(DEFAULT_ORG_ID, { kind: "public" }),
    ];
    for (const out of outputs) {
      const text = JSON.stringify(out);
      expect(text).not.toContain("SECRET-KEY-123");
      expect(text).not.toContain("SECRET-FILENAME-456");
    }
  });

  it("is absent from the chat agent context", async () => {
    const state = await getRegistrationState(DEFAULT_ORG_ID);
    const children = await getDocStore().find<Child>("children");
    const text = JSON.stringify(buildAgentContext(state, children));
    expect(text).not.toContain("SECRET-KEY-123");
    expect(text).not.toContain("SECRET-FILENAME-456");
  });

  it("is absent from the parent account response", async () => {
    await ensureAuthSeeded();
    const cookie = buildSessionCookie(await createSession("user-1"));
    const res = await getAccount(new Request("http://localhost/api/account", { headers: { cookie } }));
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain("SECRET-KEY-123");
    expect(text).not.toContain("SECRET-FILENAME-456");
  });

  it.each([
    "lib/hubspot.ts",
    "lib/hubspot-sync.ts",
    "lib/otel.ts",
    "lib/metrics.ts",
    "lib/metrics-client.ts",
    "lib/chat-agent/agent.ts",
    "lib/chat-agent/catalog.ts",
    "lib/chat-agent/scrub.ts",
    "lib/chat-agent/request.ts",
  ])("%s never imports the forms modules", (file) => {
    expect(read(file)).not.toMatch(/from\s+["']@\/lib\/(forms|db\/forms-repository)/);
  });
});

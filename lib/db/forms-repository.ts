import { getDocStore } from "@/lib/db/doc-store";
import type {
  FormAuditEntry,
  FormRequirement,
  FormStatus,
  FormSubmission,
} from "@/lib/forms/types";
import type { Enrollment, Program } from "@/lib/types";

const MAX_LABEL = 80;

export function submissionId(enrollmentId: string, requirementId: string): string {
  return `fs-${enrollmentId}-${requirementId}`;
}

export async function createRequirement(
  orgId: string,
  input: { label: string; programId?: string },
): Promise<FormRequirement | { error: string }> {
  const label = input.label.trim();
  if (!label) return { error: "Label is required." };
  if (label.length > MAX_LABEL) return { error: `Label must be ${MAX_LABEL} characters or fewer.` };
  if (input.programId) {
    const program = await getDocStore().findOne<Program>("programs", {
      id: input.programId,
      orgId,
    });
    if (!program) return { error: "Program not found." };
  }
  const requirement: FormRequirement = {
    id: `req-${crypto.randomUUID()}`,
    orgId,
    label,
    ...(input.programId ? { programId: input.programId } : {}),
    active: true,
    createdAt: new Date().toISOString(),
  };
  await getDocStore().insertOne("formRequirements", requirement);
  return requirement;
}

export function listRequirements(orgId: string): Promise<FormRequirement[]> {
  return getDocStore().find<FormRequirement>("formRequirements", { orgId });
}

export async function updateRequirement(
  orgId: string,
  id: string,
  patch: { label?: string; active?: boolean },
): Promise<FormRequirement | { error: string }> {
  const store = getDocStore();
  const existing = await store.findOne<FormRequirement>("formRequirements", { id, orgId });
  if (!existing) return { error: "Requirement not found." };
  const next = { ...existing };
  if (patch.label !== undefined) {
    const label = patch.label.trim();
    if (!label) return { error: "Label is required." };
    if (label.length > MAX_LABEL) return { error: `Label must be ${MAX_LABEL} characters or fewer.` };
    next.label = label;
  }
  if (patch.active !== undefined) next.active = patch.active;
  await store.replaceOne("formRequirements", { id, orgId }, next);
  return next;
}

/**
 * Inserts missing `pending` submissions for every paid enrollment x active
 * matching requirement in the org. Deterministic ids make it idempotent.
 */
export async function ensureSubmissions(orgId: string): Promise<number> {
  const store = getDocStore();
  const [requirements, enrollments] = await Promise.all([
    store.find<FormRequirement>("formRequirements", { orgId, active: true }),
    store.find<Enrollment>("enrollments", { orgId, status: "paid" }),
  ]);
  let created = 0;
  for (const enrollment of enrollments) {
    for (const requirement of requirements) {
      if (requirement.programId && requirement.programId !== enrollment.programId) continue;
      const submission: FormSubmission = {
        id: submissionId(enrollment.id, requirement.id),
        orgId,
        enrollmentId: enrollment.id,
        childId: enrollment.childId,
        requirementId: requirement.id,
        status: "pending",
        createdAt: new Date().toISOString(),
      };
      if (await store.insertOne("formSubmissions", submission)) created += 1;
    }
  }
  return created;
}

export function getSubmission(id: string): Promise<FormSubmission | null> {
  return getDocStore().findOne<FormSubmission>("formSubmissions", { id });
}

export async function saveSubmission(submission: FormSubmission): Promise<void> {
  await getDocStore().replaceOne("formSubmissions", { id: submission.id }, submission);
}

export function listSubmissionsForOrg(
  orgId: string,
  filter: { status?: FormStatus } = {},
): Promise<FormSubmission[]> {
  return getDocStore().find<FormSubmission>("formSubmissions", {
    orgId,
    ...(filter.status ? { status: filter.status } : {}),
  });
}

export async function listSubmissionsForChildren(childIds: string[]): Promise<FormSubmission[]> {
  if (childIds.length === 0) return [];
  return getDocStore().find<FormSubmission>("formSubmissions", { childId: { $in: childIds } });
}

export async function recordFormAudit(
  entry: Omit<FormAuditEntry, "id">,
): Promise<void> {
  await getDocStore().insertOne("formAudit", {
    ...entry,
    id: `fa-${crypto.randomUUID()}`,
  });
}

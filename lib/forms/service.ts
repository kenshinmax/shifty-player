import { getDocStore } from "@/lib/db/doc-store";
import { childrenForParent } from "@/lib/db/family-repository";
import {
  getSubmission,
  listRequirements,
  listSubmissionsForChildren,
  listSubmissionsForOrg,
  recordFormAudit,
  saveSubmission,
} from "@/lib/db/forms-repository";
import { canTransition } from "@/lib/forms/status";
import { buildFormKey, getFormStorage, type FormStorage } from "@/lib/forms/storage";
import { FORM_CONTENT_TYPE, FORM_MAX_BYTES, type FormStatus, type FormSubmission } from "@/lib/forms/types";
import type { Enrollment, Program } from "@/lib/types";

type Fail = { error: string; status: 400 | 404 | 409 };
const notFound = (): Fail => ({ error: "Form not found.", status: 404 });
const MAX_NOTE = 500;
const MAX_FILENAME = 200;
const PDF_MAGIC = "%PDF-";

async function submissionForParent(
  parentUserId: string,
  submissionId: string,
): Promise<FormSubmission | null> {
  const submission = await getSubmission(submissionId);
  if (!submission) return null;
  const children = await childrenForParent(parentUserId);
  return children.some((c) => c.id === submission.childId) ? submission : null;
}

export async function requestUpload(
  parentUserId: string,
  submissionId: string,
  storage: FormStorage = getFormStorage(),
): Promise<{ url: string; fields: Record<string, string> } | Fail> {
  const submission = await submissionForParent(parentUserId, submissionId);
  if (!submission) return notFound();
  if (!canTransition(submission.status, "uploaded")) {
    return { error: "This form cannot be uploaded right now.", status: 409 };
  }
  const key = buildFormKey(submission.orgId, submission.childId, submission.id);
  const post = await storage.createUploadPost(key);
  return { url: post.url, fields: { ...post.fields, key } };
}

export async function confirmUpload(
  parentUserId: string,
  submissionId: string,
  key: string,
  originalFilename: string,
  storage: FormStorage = getFormStorage(),
): Promise<{ submission: FormSubmission } | Fail> {
  const submission = await submissionForParent(parentUserId, submissionId);
  if (!submission) return notFound();
  if (!canTransition(submission.status, "uploaded")) {
    return { error: "This form cannot be uploaded right now.", status: 409 };
  }
  const prefix = `orgs/${submission.orgId}/children/${submission.childId}/${submission.id}-`;
  if (typeof key !== "string" || !key.startsWith(prefix)) {
    return { error: "Upload not found.", status: 400 };
  }
  const head = await storage.head(key);
  if (!head) return { error: "Upload not found.", status: 400 };
  if (head.sizeBytes < 1 || head.sizeBytes > FORM_MAX_BYTES) {
    return { error: "File size is not allowed.", status: 400 };
  }
  if (head.contentType !== FORM_CONTENT_TYPE) {
    return { error: "Only PDF files are allowed.", status: 400 };
  }
  const first = await storage.readFirstBytes(key, PDF_MAGIC.length);
  if (!first || new TextDecoder().decode(first) !== PDF_MAGIC) {
    return { error: "Only PDF files are allowed.", status: 400 };
  }

  const next: FormSubmission = {
    ...submission,
    status: "uploaded",
    s3Key: key,
    originalFilename: String(originalFilename ?? "").trim().slice(0, MAX_FILENAME),
    sizeBytes: head.sizeBytes,
    uploadedAt: new Date().toISOString(),
  };
  delete next.reviewedByUserId;
  delete next.reviewedAt;
  delete next.reviewNote;
  await saveSubmission(next);
  return { submission: next };
}

export async function requestDownload(
  orgId: string,
  staffUserId: string,
  submissionId: string,
  storage: FormStorage = getFormStorage(),
): Promise<{ url: string } | Fail> {
  const submission = await getSubmission(submissionId);
  if (!submission || submission.orgId !== orgId || !submission.s3Key) return notFound();
  const url = await storage.createDownloadUrl(submission.s3Key);
  await recordFormAudit({
    orgId,
    submissionId,
    userId: staffUserId,
    action: "view",
    at: new Date().toISOString(),
  });
  return { url };
}

export async function reviewSubmission(
  orgId: string,
  staffUserId: string,
  submissionId: string,
  input: { status: "approved" | "rejected"; note?: string },
): Promise<{ submission: FormSubmission } | Fail> {
  const submission = await getSubmission(submissionId);
  if (!submission || submission.orgId !== orgId) return notFound();
  if (input.status !== "approved" && input.status !== "rejected") {
    return { error: "Invalid status.", status: 400 };
  }
  const note = input.note?.trim() ?? "";
  if (input.status === "rejected" && !note) {
    return { error: "A note is required when rejecting a form.", status: 400 };
  }
  if (note.length > MAX_NOTE) {
    return { error: `Note must be ${MAX_NOTE} characters or fewer.`, status: 400 };
  }
  if (!canTransition(submission.status, input.status)) {
    return { error: "Only uploaded forms can be reviewed.", status: 409 };
  }
  const now = new Date().toISOString();
  const next: FormSubmission = {
    ...submission,
    status: input.status,
    reviewedByUserId: staffUserId,
    reviewedAt: now,
    ...(note ? { reviewNote: note } : {}),
  };
  await saveSubmission(next);
  await recordFormAudit({
    orgId,
    submissionId,
    userId: staffUserId,
    action: input.status === "approved" ? "approve" : "reject",
    at: now,
  });
  return { submission: next };
}

export type ChecklistItem = {
  submissionId: string;
  orgId: string;
  childId: string;
  childName: string;
  programName: string;
  requirementLabel: string;
  status: FormStatus;
  reviewNote?: string;
};

export async function checklistForParent(
  parentUserId: string,
): Promise<{ items: ChecklistItem[] }> {
  const children = await childrenForParent(parentUserId);
  const submissions = await listSubmissionsForChildren(children.map((c) => c.id));
  if (submissions.length === 0) return { items: [] };
  const store = getDocStore();
  const orgIds = [...new Set(submissions.map((s) => s.orgId))];
  const [enrollments, programs, requirements] = await Promise.all([
    store.find<Enrollment>("enrollments", { childId: { $in: children.map((c) => c.id) } }),
    store.find<Program>("programs", { orgId: { $in: orgIds } }),
    Promise.all(orgIds.map((id) => listRequirements(id))).then((r) => r.flat()),
  ]);
  const active = submissions.filter(
    (s) => enrollments.find((e) => e.id === s.enrollmentId)?.status !== "removed",
  );
  const items = active.map((s): ChecklistItem => {
    const enrollment = enrollments.find((e) => e.id === s.enrollmentId);
    return {
      submissionId: s.id,
      orgId: s.orgId,
      childId: s.childId,
      childName: children.find((c) => c.id === s.childId)?.name ?? "",
      programName: programs.find((p) => p.id === enrollment?.programId)?.name ?? "",
      requirementLabel: requirements.find((r) => r.id === s.requirementId)?.label ?? "Form",
      status: s.status,
      ...(s.reviewNote ? { reviewNote: s.reviewNote } : {}),
    };
  });
  return { items };
}

export type StaffFormRow = {
  id: string;
  childId: string;
  childName: string;
  programName: string;
  requirementLabel: string;
  status: FormStatus;
  uploadedAt?: string;
  reviewNote?: string;
};

export type StaffFormList = {
  submissions: StaffFormRow[];
  summary: Record<FormStatus | "total", number>;
};

/** Org-staff view: no storage keys or filenames. Summary ignores the filter. */
export async function listFormsForOrg(
  orgId: string,
  status?: FormStatus,
): Promise<StaffFormList> {
  const store = getDocStore();
  const [all, requirements, enrollments, programs, children] = await Promise.all([
    listSubmissionsForOrg(orgId),
    listRequirements(orgId),
    store.find<Enrollment>("enrollments", { orgId }),
    store.find<Program>("programs", { orgId }),
    store.find<{ id: string; name: string }>("children"),
  ]);
  // Forms for players removed from a program are no longer owed.
  const live = all.filter(
    (s) => enrollments.find((e) => e.id === s.enrollmentId)?.status !== "removed",
  );
  const summary = { total: live.length, pending: 0, uploaded: 0, approved: 0, rejected: 0 };
  for (const s of live) summary[s.status] += 1;
  const submissions = live
    .filter((s) => !status || s.status === status)
    .map((s): StaffFormRow => {
      const enrollment = enrollments.find((e) => e.id === s.enrollmentId);
      return {
        id: s.id,
        childId: s.childId,
        childName: children.find((c) => c.id === s.childId)?.name ?? "",
        programName: programs.find((p) => p.id === enrollment?.programId)?.name ?? "",
        requirementLabel: requirements.find((r) => r.id === s.requirementId)?.label ?? "Form",
        status: s.status,
        ...(s.uploadedAt ? { uploadedAt: s.uploadedAt } : {}),
        ...(s.reviewNote ? { reviewNote: s.reviewNote } : {}),
      };
    });
  return { submissions, summary };
}

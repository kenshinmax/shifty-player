export type FormStatus = "pending" | "uploaded" | "approved" | "rejected";

export type FormRequirement = {
  id: string;
  orgId: string;
  label: string;
  /** Omitted = applies to every program in the org. */
  programId?: string;
  active: boolean;
  createdAt: string;
};

export type FormSubmission = {
  id: string;
  orgId: string;
  enrollmentId: string;
  childId: string;
  requirementId: string;
  status: FormStatus;
  s3Key?: string;
  originalFilename?: string;
  sizeBytes?: number;
  uploadedAt?: string;
  reviewedByUserId?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
};

export type FormAuditAction = "view" | "approve" | "reject";

export type FormAuditEntry = {
  id: string;
  orgId: string;
  submissionId: string;
  userId: string;
  action: FormAuditAction;
  at: string;
};

export const FORM_MAX_BYTES = 10 * 1024 * 1024;
export const FORM_UPLOAD_EXPIRY_SECONDS = 300;
export const FORM_DOWNLOAD_EXPIRY_SECONDS = 60;
export const FORM_CONTENT_TYPE = "application/pdf";

import { logger } from "@/lib/logger";
import { ensureSubmissions } from "@/lib/db/forms-repository";
import { isFormsEnabled } from "@/lib/forms/storage";

/**
 * Best-effort: create checklist items for an org's paid enrollments. Never
 * throws — forms must not fail or block enrollment. Logs no names or ids.
 */
export async function ensureFormsChecklist(orgId: string): Promise<void> {
  if (!isFormsEnabled()) return;
  try {
    await ensureSubmissions(orgId);
  } catch {
    logger.warn("Payment verification: forms checklist creation failed.");
  }
}

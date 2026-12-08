import type { FormStatus } from "@/lib/forms/types";

const ALLOWED: Record<FormStatus, readonly FormStatus[]> = {
  pending: ["uploaded"],
  uploaded: ["approved", "rejected"],
  rejected: ["uploaded"],
  approved: [],
};

export function canTransition(from: FormStatus, to: FormStatus): boolean {
  return ALLOWED[from].includes(to);
}

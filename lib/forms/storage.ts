import { createS3FormStorage } from "@/lib/forms/s3-storage";
import { FORM_CONTENT_TYPE } from "@/lib/forms/types";

export interface FormStorage {
  createUploadPost(key: string): Promise<{ url: string; fields: Record<string, string> }>;
  head(key: string): Promise<{ sizeBytes: number; contentType: string } | null>;
  readFirstBytes(key: string, n: number): Promise<Uint8Array | null>;
  createDownloadUrl(key: string): Promise<string>;
}

export function isFormsEnabled(): boolean {
  return process.env.FORMS_ENABLED === "true";
}

/** Opaque key: org/child ids + random suffix only; never names or filenames. */
export function buildFormKey(orgId: string, childId: string, submissionId: string): string {
  return `orgs/${orgId}/children/${childId}/${submissionId}-${crypto.randomUUID()}.pdf`;
}

export type MemoryFormStorage = FormStorage & {
  putObject(key: string, bytes: Uint8Array, contentType: string): void;
};

export function createMemoryFormStorage(): MemoryFormStorage {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    async createUploadPost(key) {
      return {
        url: "/api/forms/dev-upload",
        fields: { key, "Content-Type": FORM_CONTENT_TYPE },
      };
    },
    async head(key) {
      const o = objects.get(key);
      return o ? { sizeBytes: o.bytes.length, contentType: o.contentType } : null;
    },
    async readFirstBytes(key, n) {
      const o = objects.get(key);
      return o ? o.bytes.slice(0, n) : null;
    },
    async createDownloadUrl(key) {
      return `https://forms.memory.local/download/${encodeURIComponent(key)}`;
    },
    putObject(key, bytes, contentType) {
      objects.set(key, { bytes, contentType });
    },
  };
}

// Kept on globalThis so every route bundle shares one in-memory instance in dev.
type StorageGlobal = typeof globalThis & { __shiftyFormStorage?: FormStorage };
const holder = globalThis as StorageGlobal;

export function getFormStorage(): FormStorage {
  if (!holder.__shiftyFormStorage) {
    holder.__shiftyFormStorage =
      process.env.FORMS_S3_BUCKET?.trim() && process.env.AWS_REGION?.trim()
        ? createS3FormStorage()
        : createMemoryFormStorage();
  }
  return holder.__shiftyFormStorage;
}

/** The in-memory fake when it is the active storage (dev/CI), else null. */
export function getMemoryFormStorage(): MemoryFormStorage | null {
  const active = getFormStorage() as Partial<MemoryFormStorage>;
  return typeof active.putObject === "function" ? (active as MemoryFormStorage) : null;
}

/** Test helper: replace or drop the cached storage so env changes take effect. */
export function resetFormStorage(next?: FormStorage): void {
  holder.__shiftyFormStorage = next;
}

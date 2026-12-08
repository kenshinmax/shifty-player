"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ChecklistItem } from "@/lib/forms/service";
import { FORM_CONTENT_TYPE, FORM_MAX_BYTES } from "@/lib/forms/types";

export type { ChecklistItem };

type FormsState = {
  items: ChecklistItem[];
  loading: boolean;
  error: string | null;
  reload: () => void;
};

/** Loads the signed-in parent's checklist once for the whole page. */
export function useParentForms(): FormsState {
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/account/forms")
      .then(async (res) => {
        if (cancelled) return;
        // 404 means the feature is switched off: show nothing, not an error.
        if (res.status === 404) {
          setItems([]);
          setError(null);
        } else if (!res.ok) {
          setError("Could not load your forms.");
        } else {
          const body = (await res.json()) as { items: ChecklistItem[] };
          setItems(body.items);
          setError(null);
        }
      })
      .catch(() => {
        if (!cancelled) setError("Could not load your forms.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { items, loading, error, reload };
}

const outstanding = (item: ChecklistItem) =>
  item.status === "pending" || item.status === "rejected";

export function FormsBanner({ items }: { items: ChecklistItem[] }) {
  const count = items.filter(outstanding).length;
  if (count === 0) return null;
  return (
    <div
      role="status"
      data-testid="forms-banner"
      className="rounded-lg border border-brand-border bg-brand-soft px-4 py-3 text-sm text-brand-ink"
    >
      Action needed: {count} {count === 1 ? "form" : "forms"} still to upload.
    </div>
  );
}

async function uploadForm(submissionId: string, file: File): Promise<void> {
  const base = `/api/forms/submissions/${encodeURIComponent(submissionId)}`;
  const presign = await fetch(`${base}/upload-url`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (!presign.ok) throw new Error("Could not start the upload.");
  const { url, fields } = (await presign.json()) as {
    url: string;
    fields: Record<string, string>;
  };

  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append("file", file); // S3 requires the file to be the last field
  const stored = await fetch(url, { method: "POST", body: form });
  if (!stored.ok) throw new Error("Upload failed. Please try again.");

  const confirm = await fetch(`${base}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: fields.key, filename: file.name }),
  });
  if (!confirm.ok) throw new Error("Upload failed. Please try again.");
}

function FormRow({
  item,
  onChanged,
}: {
  item: ChecklistItem;
  onChanged: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.type !== FORM_CONTENT_TYPE) {
      setError("Please choose a PDF file.");
      return;
    }
    if (file.size > FORM_MAX_BYTES) {
      setError("That file is larger than 10 MB.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await uploadForm(item.submissionId, file);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const canUpload = item.status === "pending" || item.status === "rejected";
  const actionLabel = item.status === "rejected" ? "Re-upload" : "Upload PDF";

  return (
    <li className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{item.requirementLabel}</span>
        <div className="flex items-center gap-2">
          {item.status === "approved" ? (
            <Badge variant="outline">Approved</Badge>
          ) : item.status === "uploaded" ? (
            <Badge variant="outline">Awaiting review</Badge>
          ) : null}
          {canUpload ? (
            <>
              <input
                ref={inputRef}
                type="file"
                accept={FORM_CONTENT_TYPE}
                className="sr-only"
                aria-label={`Upload ${item.requirementLabel} for ${item.childName}`}
                onChange={(e) => {
                  void onFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
              >
                {busy ? "Uploading…" : actionLabel}
              </Button>
            </>
          ) : null}
        </div>
      </div>
      {item.status === "rejected" && item.reviewNote ? (
        <p className="text-xs text-destructive">Rejected: {item.reviewNote}</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export function ParentFormsChecklist({
  items,
  onChanged,
}: {
  items: ChecklistItem[];
  onChanged: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4 space-y-2 border-t pt-3" data-testid="parent-forms-checklist">
      <h3 className="text-sm font-medium">Forms</h3>
      <ul className="space-y-3">
        {items.map((item) => (
          <FormRow key={item.submissionId} item={item} onChanged={onChanged} />
        ))}
      </ul>
    </div>
  );
}

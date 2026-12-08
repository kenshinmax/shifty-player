"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { StaffFormList, StaffFormRow } from "@/lib/forms/service";
import type { FormRequirement, FormStatus } from "@/lib/forms/types";

type Filter = FormStatus | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "uploaded", label: "Needs review" },
  { value: "pending", label: "Not uploaded" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
];

const STATUS_LABEL: Record<FormStatus, string> = {
  pending: "Not uploaded",
  uploaded: "Needs review",
  approved: "Approved",
  rejected: "Rejected",
};

type Load = "loading" | "ready" | "error" | "disabled";

export function AdminFormsReview({
  orgId,
  programs,
}: {
  orgId: string;
  programs: { id: string; name: string }[];
}) {
  const base = `/api/orgs/${encodeURIComponent(orgId)}`;
  const [load, setLoad] = useState<Load>("loading");
  const [data, setData] = useState<StaffFormList | null>(null);
  const [requirements, setRequirements] = useState<FormRequirement[]>([]);
  const [filter, setFilter] = useState<Filter>("uploaded");
  const [actionError, setActionError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<StaffFormRow | null>(null);
  const [note, setNote] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newProgramId, setNewProgramId] = useState("");
  const [addMessage, setAddMessage] = useState<string | null>(null);

  type Loaded =
    | { kind: "ready"; data: StaffFormList; requirements: FormRequirement[] }
    | { kind: "error" | "disabled" };

  const fetchAll = useCallback(async (): Promise<Loaded> => {
    try {
      const [formsRes, reqRes] = await Promise.all([
        fetch(`${base}/forms`),
        fetch(`${base}/form-requirements`),
      ]);
      if (formsRes.status === 404) return { kind: "disabled" };
      if (!formsRes.ok || !reqRes.ok) return { kind: "error" };
      return {
        kind: "ready",
        data: (await formsRes.json()) as StaffFormList,
        requirements: ((await reqRes.json()) as { requirements: FormRequirement[] }).requirements,
      };
    } catch {
      return { kind: "error" };
    }
  }, [base]);

  const apply = useCallback((result: Loaded) => {
    if (result.kind === "ready") {
      setData(result.data);
      setRequirements(result.requirements);
    }
    setLoad(result.kind);
  }, []);

  const reload = useCallback(async () => apply(await fetchAll()), [apply, fetchAll]);

  useEffect(() => {
    let cancelled = false;
    void fetchAll().then((result) => {
      if (!cancelled) apply(result);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchAll, apply]);

  async function patch(id: string, body: { status: "approved" | "rejected"; note?: string }) {
    setActionError(null);
    const res = await fetch(`${base}/forms/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      setActionError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not save the review.");
      return;
    }
    await reload();
  }

  async function view(id: string) {
    setActionError(null);
    const res = await fetch(`${base}/forms/${encodeURIComponent(id)}/download-url`);
    if (!res.ok) {
      setActionError("Could not open the form.");
      return;
    }
    const { url } = (await res.json()) as { url: string };
    window.open(url, "_blank", "noopener");
  }

  async function addRequirement() {
    setAddMessage(null);
    setActionError(null);
    const res = await fetch(`${base}/form-requirements`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(newProgramId ? { label: newLabel, programId: newProgramId } : { label: newLabel }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string; created?: number };
    if (!res.ok) {
      setActionError(body.error ?? "Could not add the form.");
      return;
    }
    setNewLabel("");
    setAddMessage(`Added. ${body.created ?? 0} checklist items created for existing registrations.`);
    await reload();
  }

  async function toggleRequirement(r: FormRequirement) {
    await fetch(`${base}/form-requirements/${encodeURIComponent(r.id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: !r.active }),
    });
    await reload();
  }

  if (load === "loading") return <p className="text-muted-foreground">Loading forms…</p>;
  if (load === "disabled") {
    return <p className="text-muted-foreground">Forms are not enabled.</p>;
  }
  if (load === "error" || !data) {
    return (
      <p role="alert" className="text-destructive">
        Could not load forms.
      </p>
    );
  }

  const visible = data.submissions.filter((s) => filter === "all" || s.status === filter);
  const { summary } = data;

  return (
    <section className="space-y-6" data-testid="dashboard-forms">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {summary.uploaded} to review · {summary.approved} approved · {summary.pending} not uploaded
          {summary.rejected ? ` · ${summary.rejected} rejected` : ""}
        </p>
        <div className="flex items-center gap-2">
          <Label htmlFor="forms-filter">Filter</Label>
          <select
            id="forms-filter"
            className="h-8 rounded-lg border bg-background px-2 text-sm"
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
          >
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {actionError ? (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {filter === "uploaded" ? "No forms need review." : "No forms match this filter."}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Player</TableHead>
              <TableHead>Program</TableHead>
              <TableHead>Form</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((s) => (
              <TableRow key={s.id}>
                <TableCell>{s.childName}</TableCell>
                <TableCell>{s.programName}</TableCell>
                <TableCell>{s.requirementLabel}</TableCell>
                <TableCell>
                  <Badge variant="outline">{STATUS_LABEL[s.status]}</Badge>
                  {s.status === "rejected" && s.reviewNote ? (
                    <span className="ml-2 text-xs text-muted-foreground">{s.reviewNote}</span>
                  ) : null}
                </TableCell>
                <TableCell className="space-x-2 text-right">
                  {s.status !== "pending" ? (
                    <Button size="sm" variant="outline" onClick={() => void view(s.id)}>
                      View
                    </Button>
                  ) : null}
                  {s.status === "uploaded" ? (
                    <>
                      <Button size="sm" onClick={() => void patch(s.id, { status: "approved" })}>
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setNote("");
                          setRejecting(s);
                        }}
                      >
                        Reject
                      </Button>
                    </>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <div className="space-y-3 border-t pt-4">
        <h3 className="font-heading text-lg font-medium">Required forms</h3>
        <ul className="space-y-1 text-sm">
          {requirements.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2">
              <span className={r.active ? "" : "text-muted-foreground line-through"}>
                {r.label}
                {r.programId ? ` (${programs.find((p) => p.id === r.programId)?.name ?? "program"})` : ""}
              </span>
              <Button size="sm" variant="outline" onClick={() => void toggleRequirement(r)}>
                {r.active ? "Deactivate" : "Activate"}
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="new-form-name">New form name</Label>
            <Input
              id="new-form-name"
              value={newLabel}
              maxLength={80}
              onChange={(e) => setNewLabel(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="new-form-program">Applies to</Label>
            <select
              id="new-form-program"
              className="h-8 rounded-lg border bg-background px-2 text-sm"
              value={newProgramId}
              onChange={(e) => setNewProgramId(e.target.value)}
            >
              <option value="">All programs</option>
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <Button disabled={!newLabel.trim()} onClick={() => void addRequirement()}>
            Add form
          </Button>
        </div>
        {addMessage ? <p className="text-sm text-muted-foreground">{addMessage}</p> : null}
      </div>

      <Dialog open={rejecting !== null} onOpenChange={(open) => !open && setRejecting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject form</DialogTitle>
            <DialogDescription>
              The parent will see your reason and can upload a new file.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="reject-reason">Reason</Label>
            <Input
              id="reject-reason"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={!note.trim()}
              onClick={() => {
                const target = rejecting;
                setRejecting(null);
                if (target) void patch(target.id, { status: "rejected", note });
              }}
            >
              Reject form
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

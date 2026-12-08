import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FormsBanner,
  ParentFormsChecklist,
  useParentForms,
  type ChecklistItem,
} from "@/components/parent-forms-checklist";

const item = (over: Partial<ChecklistItem> = {}): ChecklistItem => ({
  submissionId: "fs-1",
  orgId: "o1",
  childId: "c1",
  childName: "Maya",
  programName: "Summer",
  requirementLabel: "Medical form",
  status: "pending",
  ...over,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function pdf(name = "m.pdf", type = "application/pdf", size = 10) {
  return new File([new Uint8Array(size)], name, { type });
}

describe("ParentFormsChecklist", () => {
  it("renders nothing without items", () => {
    const { container } = render(<ParentFormsChecklist items={[]} onChanged={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["pending", /upload pdf/i],
    ["uploaded", /awaiting review/i],
    ["approved", /approved/i],
    ["rejected", /unreadable/i],
  ] as const)("shows the %s state", (status, text) => {
    render(
      <ParentFormsChecklist
        items={[item({ status, reviewNote: status === "rejected" ? "unreadable" : undefined })]}
        onChanged={() => {}}
      />,
    );
    expect(screen.getByText("Medical form")).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("offers re-upload when rejected and none when approved", () => {
    const { rerender } = render(
      <ParentFormsChecklist items={[item({ status: "rejected", reviewNote: "blurry" })]} onChanged={() => {}} />,
    );
    expect(screen.getByRole("button", { name: /re-upload/i })).toBeInTheDocument();
    rerender(<ParentFormsChecklist items={[item({ status: "approved" })]} onChanged={() => {}} />);
    expect(screen.queryByRole("button", { name: /upload/i })).toBeNull();
  });

  it("rejects non-PDF and oversized files without any network call", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<ParentFormsChecklist items={[item()]} onChanged={() => {}} />);
    const input = screen.getByLabelText(/upload medical form/i);
    fireEvent.change(input, { target: { files: [pdf("x.png", "image/png")] } });
    expect(screen.getByRole("alert")).toHaveTextContent(/pdf/i);
    fireEvent.change(input, { target: { files: [pdf("big.pdf", "application/pdf", 10 * 1024 * 1024 + 1)] } });
    expect(screen.getByRole("alert")).toHaveTextContent(/10 MB/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uploads via presigned post then confirms, then notifies", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if (url.endsWith("/upload-url")) {
          return new Response(JSON.stringify({ url: "https://s3.test/b", fields: { key: "orgs/o/k.pdf", "Content-Type": "application/pdf" } }), { status: 200 });
        }
        if (url === "https://s3.test/b") return new Response(null, { status: 204 });
        return new Response(JSON.stringify({ submission: { status: "uploaded" } }), { status: 200 });
      }),
    );
    const onChanged = vi.fn();
    render(<ParentFormsChecklist items={[item()]} onChanged={onChanged} />);
    fireEvent.change(screen.getByLabelText(/upload medical form/i), { target: { files: [pdf()] } });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());

    expect(calls.map((c) => c.url)).toEqual([
      "/api/forms/submissions/fs-1/upload-url",
      "https://s3.test/b",
      "/api/forms/submissions/fs-1/confirm",
    ]);
    const form = calls[1].init!.body as FormData;
    expect([...form.keys()]).toEqual(["key", "Content-Type", "file"]);
    expect(JSON.parse(calls[2].init!.body as string)).toEqual({ key: "orgs/o/k.pdf", filename: "m.pdf" });
  });

  it("shows an error when the storage upload fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/upload-url")
          ? new Response(JSON.stringify({ url: "https://s3.test/b", fields: { key: "k" } }), { status: 200 })
          : new Response("denied", { status: 403 }),
      ),
    );
    const onChanged = vi.fn();
    render(<ParentFormsChecklist items={[item()]} onChanged={onChanged} />);
    fireEvent.change(screen.getByLabelText(/upload medical form/i), { target: { files: [pdf()] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/upload failed/i);
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe("FormsBanner", () => {
  it("counts pending and rejected forms only", () => {
    render(
      <FormsBanner
        items={[item(), item({ submissionId: "2", status: "rejected" }), item({ submissionId: "3", status: "uploaded" }), item({ submissionId: "4", status: "approved" })]}
      />,
    );
    expect(screen.getByText(/2 forms still to upload/i)).toBeInTheDocument();
  });
  it("renders nothing when nothing is outstanding", () => {
    const { container } = render(<FormsBanner items={[item({ status: "approved" })]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("useParentForms", () => {
  it("loads items", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ items: [item()] }), { status: 200 })));
    const { result } = renderHook(() => useParentForms());
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toHaveLength(1);
  });
  it("treats a disabled feature (404) as no items, not an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const { result } = renderHook(() => useParentForms());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toEqual([]);
    expect(result.current.error).toBeNull();
  });
  it("reports other failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const { result } = renderHook(() => useParentForms());
    await waitFor(() => expect(result.current.error).toMatch(/forms/i));
  });
});

describe("ParentChildrenOverview forms", () => {
  it("shows each child's own forms inside their card", async () => {
    const { ParentChildrenOverview } = await import("@/components/parent-children-overview");
    render(
      <ParentChildrenOverview
        childrenPlayers={[
          { id: "c1", name: "Maya", grade: "5", level: "beginner", sessionIds: [] },
          { id: "c2", name: "Jake", grade: "6", level: "beginner", sessionIds: [] },
        ] as never}
        programs={[]}
        sessions={[]}
        formItems={[item(), item({ submissionId: "fs-2", childId: "c2", childName: "Jake", requirementLabel: "Waiver" })]}
        onFormsChanged={() => {}}
      />,
    );
    const lists = screen.getAllByTestId("parent-forms-checklist");
    expect(lists).toHaveLength(2);
    expect(lists[0]).toHaveTextContent("Medical form");
    expect(lists[0]).not.toHaveTextContent("Waiver");
    expect(lists[1]).toHaveTextContent("Waiver");
  });
});

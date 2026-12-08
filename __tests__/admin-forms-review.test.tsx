import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminFormsReview } from "@/components/admin-forms-review";

type Row = { id: string; childId: string; childName: string; programName: string; requirementLabel: string; status: string; uploadedAt?: string; reviewNote?: string };
const row = (over: Partial<Row> = {}): Row => ({
  id: "fs-1", childId: "c1", childName: "Maya", programName: "Summer",
  requirementLabel: "Medical form", status: "uploaded", uploadedAt: "2026-01-02T00:00:00.000Z", ...over,
});

let rows: Row[];
let requirements: { id: string; label: string; active: boolean }[];
let calls: { url: string; method: string; body?: unknown }[];

beforeEach(() => {
  rows = [row(), row({ id: "fs-2", childName: "Jake", status: "pending", uploadedAt: undefined })];
  requirements = [{ id: "r1", label: "Medical form", active: true }];
  calls = [];
  vi.stubGlobal("open", vi.fn());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ url, method, body });
      if (url.endsWith("/forms") && method === "GET") {
        const summary = { total: rows.length, pending: 1, uploaded: 1, approved: 0, rejected: 0 };
        return new Response(JSON.stringify({ submissions: rows, summary }), { status: 200 });
      }
      if (url.endsWith("/download-url")) return new Response(JSON.stringify({ url: "https://s3.test/signed" }), { status: 200 });
      if (url.endsWith("/form-requirements") && method === "GET") return new Response(JSON.stringify({ requirements }), { status: 200 });
      if (url.endsWith("/form-requirements") && method === "POST") {
        requirements.push({ id: "r2", label: body.label, active: true });
        return new Response(JSON.stringify({ requirement: requirements[1], created: 2 }), { status: 200 });
      }
      if (method === "PATCH" && url.includes("/forms/")) {
        const target = rows.find((r) => url.includes(r.id))!;
        target.status = body.status;
        if (body.note) target.reviewNote = body.note;
        return new Response(JSON.stringify({ submission: target }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const programs = [{ id: "p1", name: "Summer" }];

describe("AdminFormsReview", () => {
  it("defaults to the Needs review filter and shows the summary", async () => {
    render(<AdminFormsReview orgId="o1" programs={programs} />);
    expect(await screen.findByText("Maya")).toBeInTheDocument();
    expect(screen.queryByText("Jake")).toBeNull();
    expect(screen.getByText(/1 to review/i)).toBeInTheDocument();
    expect(calls[0].url).toBe("/api/orgs/o1/forms");
  });

  it("shows every form under the All filter", async () => {
    render(<AdminFormsReview orgId="o1" programs={programs} />);
    await screen.findByText("Maya");
    fireEvent.change(screen.getByLabelText(/filter/i), { target: { value: "all" } });
    expect(screen.getByText("Jake")).toBeInTheDocument();
  });

  it("approves a form", async () => {
    render(<AdminFormsReview orgId="o1" programs={programs} />);
    fireEvent.click(await screen.findByRole("button", { name: /approve/i }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "PATCH" && c.url === "/api/orgs/o1/forms/fs-1" && c.body && (c.body as { status: string }).status === "approved")).toBe(true),
    );
    await waitFor(() => expect(screen.queryByText("Maya")).toBeNull());
  });

  it("requires a note before rejecting", async () => {
    render(<AdminFormsReview orgId="o1" programs={programs} />);
    fireEvent.click(await screen.findByRole("button", { name: /reject/i }));
    const confirm = await screen.findByRole("button", { name: /reject form/i });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: "unreadable" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(calls.some((c) => c.method === "PATCH" && (c.body as { note?: string })?.note === "unreadable")).toBe(true),
    );
  });

  it("opens the signed url without putting it in the page", async () => {
    render(<AdminFormsReview orgId="o1" programs={programs} />);
    fireEvent.click(await screen.findByRole("button", { name: /view/i }));
    await waitFor(() => expect(window.open).toHaveBeenCalledWith("https://s3.test/signed", "_blank", "noopener"));
    expect(document.body.textContent).not.toContain("s3.test");
  });

  it("adds a requirement and reports how many items were created", async () => {
    render(<AdminFormsReview orgId="o1" programs={programs} />);
    await screen.findByText("Maya");
    fireEvent.change(screen.getByLabelText(/new form name/i), { target: { value: "Waiver copy" } });
    fireEvent.click(screen.getByRole("button", { name: /add form/i }));
    expect(await screen.findByText(/2 checklist items created/i)).toBeInTheDocument();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toEqual({ label: "Waiver copy" });
  });

  it("shows empty, error and disabled states", async () => {
    rows = [];
    const { unmount } = render(<AdminFormsReview orgId="o1" programs={programs} />);
    expect(await screen.findByText(/no forms need review/i)).toBeInTheDocument();
    unmount();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const second = render(<AdminFormsReview orgId="o1" programs={programs} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
    second.unmount();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    render(<AdminFormsReview orgId="o1" programs={programs} />);
    expect(await screen.findByText(/not enabled/i)).toBeInTheDocument();
    void within;
  });
});

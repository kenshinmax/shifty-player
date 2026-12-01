import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RegistrationAssistant } from "@/components/registration-assistant";

vi.mock("@/components/org-provider", () => ({
  useOrg: () => ({ id: "org-1", slug: "shifty-player", name: "Shifty Player" }),
  useOrgHref: () => (path: string) => `/o/shifty-player${path}`,
}));

const NOTICE =
  "Don't enter names, email addresses or phone numbers. Use your child's grade and skill level instead.";

const proposal = {
  childId: "kid-1",
  childRef: "child_1",
  programId: "prog-1",
  programName: "Summer Camp 2027",
  clinics: [
    { clinicId: "clinic-1", label: "Week 1", priceUsd: 300 },
    { clinicId: "clinic-2", label: "Week 2", priceUsd: 300 },
  ],
  addons: [{ skuId: "tshirt", size: "YM", quantity: 1 }],
  totalUsd: 625,
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

function mockFetch(post: () => Promise<Response>, enabled = true) {
  const fetchMock = vi.fn((_url: string, init?: RequestInit) =>
    init?.method === "POST" ? post() : json({ enabled }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RegistrationAssistant", () => {
  it("renders nothing when the agent is disabled", async () => {
    const fetchMock = mockFetch(() => json({}), false);
    const { container } = render(<RegistrationAssistant />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the privacy notice and the parent's message and the reply", async () => {
    const fetchMock = mockFetch(() => json({ reply: "Week 1 fits well.", proposal: null }));
    render(<RegistrationAssistant />);
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();

    await userEvent.type(screen.getByRole("textbox"), "My 4th grader is a beginner");
    await userEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(await screen.findByText("Week 1 fits well.")).toBeInTheDocument();
    expect(screen.getByText("My 4th grader is a beginner")).toBeInTheDocument();
    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(postCall[0]).toBe("/api/orgs/org-1/assistant");
    expect(JSON.parse(String(postCall[1]!.body))).toEqual({
      messages: [{ role: "user", content: "My 4th grader is a beginner" }],
    });
  });

  it("links each proposed clinic to checkout, with gear prefilled on the first", async () => {
    mockFetch(() => json({ reply: "Here you go.", proposal }));
    render(<RegistrationAssistant />);
    await userEvent.type(await screen.findByRole("textbox"), "help");
    await userEvent.click(screen.getByRole("button", { name: /send/i }));

    const first = await screen.findByRole("link", { name: /Week 1/ });
    const second = screen.getByRole("link", { name: /Week 2/ });
    expect(first.getAttribute("href")).toBe(
      `/o/shifty-player/register/kid-1/clinic-1?cart=${encodeURIComponent(JSON.stringify(proposal.addons))}`,
    );
    expect(second.getAttribute("href")).toBe("/o/shifty-player/register/kid-1/clinic-2");
    expect(screen.getByText(/\$625/)).toBeInTheDocument();
  });

  it("shows a friendly error on failure and keeps the input usable", async () => {
    mockFetch(() =>
      json({ error: "The assistant is unavailable right now. You can register manually below." }, 502),
    );
    render(<RegistrationAssistant />);
    await userEvent.type(await screen.findByRole("textbox"), "help");
    await userEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(await screen.findByText(/unavailable right now/i)).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeEnabled();
  });

  it("keeps working past 12 messages by sending only recent history", async () => {
    const fetchMock = mockFetch(() => json({ reply: "ok", proposal: null }));
    render(<RegistrationAssistant />);
    const box = await screen.findByRole("textbox");
    for (let i = 1; i <= 8; i++) {
      await userEvent.type(box, `message ${i}`);
      await userEvent.click(screen.getByRole("button", { name: /send/i }));
      await waitFor(() => expect(screen.getAllByText("ok")).toHaveLength(i));
    }
    const bodies = fetchMock.mock.calls
      .filter(([, init]) => init?.method === "POST")
      .map(([, init]) => JSON.parse(String(init!.body)).messages as { role: string }[]);
    expect(bodies).toHaveLength(8);
    for (const messages of bodies) {
      expect(messages.length).toBeLessThanOrEqual(12);
      expect(messages[0].role).toBe("user");
      expect(messages[messages.length - 1].role).toBe("user");
    }
  });

  it("disables sending while a reply is loading", async () => {
    let release: (value: Response) => void = () => {};
    mockFetch(() => new Promise<Response>((resolve) => (release = resolve)));
    render(<RegistrationAssistant />);
    await userEvent.type(await screen.findByRole("textbox"), "help");
    await userEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(screen.getByRole("button", { name: /send|thinking/i })).toBeDisabled();
    release(new Response(JSON.stringify({ reply: "done", proposal: null }), { status: 200 }));
    expect(await screen.findByText("done")).toBeInTheDocument();
  });
});

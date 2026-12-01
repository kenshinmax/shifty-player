import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/orgs/[orgId]/assistant/route";
import { runRegistrationAgent } from "@/lib/chat-agent/agent";
import {
  buildSessionCookie,
  createSession,
  ensureAuthSeeded,
} from "@/lib/db/auth-repository";
import { resetMemoryRegistrationDb } from "@/lib/db/registration-repository";
import { DEFAULT_ORG_ID } from "@/lib/organizations";
import { sampleData } from "@/lib/sample-data";

vi.mock("@/lib/chat-agent/agent", () => ({ runRegistrationAgent: vi.fn() }));
const agent = vi.mocked(runRegistrationAgent);

async function cookieFor(userId: string) {
  await ensureAuthSeeded();
  return { cookie: buildSessionCookie(await createSession(userId)) };
}

const ctx = (orgId = DEFAULT_ORG_ID) => ({ params: Promise.resolve({ orgId }) });

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/orgs/x/assistant", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const hello = { messages: [{ role: "user", content: "My 4th grader is a beginner" }] };

beforeEach(() => {
  resetMemoryRegistrationDb(sampleData);
  agent.mockReset();
  vi.stubEnv("CHAT_AGENT_ENABLED", "true");
  vi.stubEnv("CHAT_AGENT_PROVIDER", "ollama");
  vi.stubEnv("CHAT_AGENT_MAX_PER_HOUR", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("assistant route", () => {
  it("GET reports whether the agent is enabled", async () => {
    const on = await GET(new Request("http://localhost/x"), ctx());
    expect(await on.json()).toEqual({ enabled: true });
    vi.stubEnv("CHAT_AGENT_ENABLED", "false");
    const off = await GET(new Request("http://localhost/x"), ctx());
    expect(await off.json()).toEqual({ enabled: false });
  });

  it("POST is 404 when the flag is off", async () => {
    vi.stubEnv("CHAT_AGENT_ENABLED", "false");
    const res = await POST(post(hello, await cookieFor("user-1")), ctx());
    expect(res.status).toBe(404);
    expect(agent).not.toHaveBeenCalled();
  });

  it("requires sign-in (401) and rejects admins (403)", async () => {
    expect((await POST(post(hello), ctx())).status).toBe(401);
    expect((await POST(post(hello, await cookieFor("admin-1")), ctx())).status).toBe(403);
    expect(agent).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown org", async () => {
    const res = await POST(post(hello, await cookieFor("user-1")), ctx("nope"));
    expect(res.status).toBe(404);
  });

  it("returns 400 for bad JSON or an invalid conversation", async () => {
    const headers = await cookieFor("user-1");
    expect((await POST(post("{nope", headers), ctx())).status).toBe(400);
    expect((await POST(post({ messages: [] }, headers), ctx())).status).toBe(400);
    expect(agent).not.toHaveBeenCalled();
  });

  it("returns 429 once a parent exceeds the hourly limit", async () => {
    vi.stubEnv("CHAT_AGENT_MAX_PER_HOUR", "2");
    agent.mockResolvedValue({ reply: "ok", proposal: null });
    const headers = await cookieFor("user-1");
    expect((await POST(post(hello, headers), ctx())).status).toBe(200);
    expect((await POST(post(hello, headers), ctx())).status).toBe(200);
    expect((await POST(post(hello, headers), ctx())).status).toBe(429);
  });

  it("does not use up the hourly quota on invalid requests", async () => {
    vi.stubEnv("CHAT_AGENT_MAX_PER_HOUR", "3");
    agent.mockResolvedValue({ reply: "ok", proposal: null });
    const headers = await cookieFor("user-1");
    for (let i = 0; i < 5; i++) {
      expect((await POST(post({ messages: [] }, headers), ctx())).status).toBe(400);
    }
    expect((await POST(post(hello, headers), ctx())).status).toBe(200);
  });

  it("returns a friendly 502 that leaks nothing when the agent fails", async () => {
    agent.mockRejectedValue(new Error("secret provider detail sk-123"));
    const res = await POST(post(hello, await cookieFor("user-1")), ctx());
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({
      error: "The assistant is unavailable right now. You can register manually below.",
    });
    expect(JSON.stringify(body)).not.toContain("sk-123");
  });

  it("scrubs emails and phones (user and assistant messages) before the agent sees them", async () => {
    agent.mockResolvedValue({ reply: "ok", proposal: null });
    const res = await POST(
      post(
        {
          messages: [
            { role: "user", content: "email me at mom@example.com" },
            { role: "assistant", content: "call 555-123-4567?" },
            { role: "user", content: "no, grade 4" },
          ],
        },
        await cookieFor("user-1"),
      ),
      ctx(),
    );
    expect(res.status).toBe(200);
    const sent = agent.mock.calls[0][0].messages;
    expect(sent.map((m) => m.content)).toEqual([
      "email me at [email removed]",
      "call [phone removed]?",
      "no, grade 4",
    ]);
  });

  it("gives the agent only the parent's own children and returns its result", async () => {
    const proposal = {
      childId: "c",
      childRef: "child_1",
      programId: "p",
      programName: "P",
      clinics: [],
      addons: [],
      totalUsd: 0,
    };
    agent.mockResolvedValue({ reply: "Try week 1", proposal });
    const res = await POST(post(hello, await cookieFor("user-1")), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: "Try week 1", proposal });
    const { context } = agent.mock.calls[0][0];
    expect(context.children.length).toBeGreaterThan(0);
    expect(context.state.players.every((p) => p.parentUserId === "user-1")).toBe(true);
  });
});

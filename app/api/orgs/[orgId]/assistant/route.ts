import { NextResponse } from "next/server";
import { requireOrg, resolveViewer, signInRequired } from "@/lib/api-viewer";
import { runRegistrationAgent } from "@/lib/chat-agent/agent";
import { errorFields, logger } from "@/lib/logger";
import { buildAgentContext } from "@/lib/chat-agent/catalog";
import { getChatAgentConfig, isChatAgentEnabled } from "@/lib/chat-agent/config";
import { createRateLimiter, parseChatRequest } from "@/lib/chat-agent/request";
import { scrubMessages } from "@/lib/chat-agent/scrub";
import { getStateForViewer } from "@/lib/db/registration-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HOUR_MS = 60 * 60 * 1000;
const limiters = new Map<number, ReturnType<typeof createRateLimiter>>();

function limiter() {
  const max = getChatAgentConfig().maxPerHour;
  let existing = limiters.get(max);
  if (!existing) {
    existing = createRateLimiter({ max, windowMs: HOUR_MS });
    limiters.set(max, existing);
  }
  return existing;
}

/** Lets the UI decide whether to show the chat without a public env var. */
export async function GET(
  request: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  const { orgId } = await context.params;
  const found = await requireOrg(orgId, request);
  if (found.error) return found.error;
  return NextResponse.json({ enabled: isChatAgentEnabled() });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  if (!isChatAgentEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  const { orgId } = await context.params;
  const found = await requireOrg(orgId, request);
  if (found.error) return found.error;

  const { user, viewer } = await resolveViewer(request, found.org.id);
  if (!user) return signInRequired();
  if (viewer.kind !== "parent") {
    return NextResponse.json(
      { error: "The registration assistant is for parents." },
      { status: 403 },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = parseChatRequest(body);
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  if (!limiter().take(user.id)) {
    return NextResponse.json(
      { error: "You have reached the hourly message limit. Please try again later." },
      { status: 429 },
    );
  }

  try {
    const state = await getStateForViewer(found.org.id, viewer);
    // Parent-view players are the parent's own children, as on the register page.
    const result = await runRegistrationAgent({
      messages: scrubMessages(parsed.messages),
      context: buildAgentContext(state, state.players),
    });
    return NextResponse.json(result);
  } catch (error) {
    // Server log only: error name and code, never the message (it can carry
    // keys, URLs or chat text). The response never echoes provider errors.
    const cause = (error as { cause?: { code?: unknown } })?.cause;
    logger.error("assistant: agent failed", {
      provider: getChatAgentConfig().provider,
      ...errorFields(error),
      error_code: typeof cause?.code === "string" ? cause.code : undefined,
    });
    // Never echo provider errors: they can carry keys or internal detail.
    return NextResponse.json(
      { error: "The assistant is unavailable right now. You can register manually below." },
      { status: 502 },
    );
  }
}

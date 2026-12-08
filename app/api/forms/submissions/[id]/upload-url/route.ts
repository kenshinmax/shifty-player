import { NextResponse } from "next/server";
import { resolveUser } from "@/lib/api-viewer";
import { createRateLimiter } from "@/lib/chat-agent/request";
import { formsDisabledResponse } from "@/lib/forms/http";
import { requestUpload } from "@/lib/forms/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = createRateLimiter({ max: 10, windowMs: 60_000 });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const disabled = formsDisabledResponse();
  if (disabled) return disabled;
  const user = await resolveUser(request);
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  if (!limiter.take(user.id)) {
    return NextResponse.json({ error: "Too many requests. Try again shortly." }, { status: 429 });
  }
  const { id } = await context.params;
  const result = await requestUpload(user.id, id);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(result);
}

import { NextResponse } from "next/server";
import { resolveUser } from "@/lib/api-viewer";
import { formsDisabledResponse, publicSubmission } from "@/lib/forms/http";
import { confirmUpload } from "@/lib/forms/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  let body: { key?: unknown; filename?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { id } = await context.params;
  const key = typeof body.key === "string" ? body.key : "";
  const filename = typeof body.filename === "string" ? body.filename : "";
  const result = await confirmUpload(user.id, id, key, filename);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ submission: publicSubmission(result.submission) });
}

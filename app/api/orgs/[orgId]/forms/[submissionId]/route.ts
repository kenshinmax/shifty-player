import { NextResponse } from "next/server";
import { requireOrgAdmin } from "@/lib/api-auth";
import { requireOrg } from "@/lib/api-viewer";
import { formsDisabledResponse, publicSubmission } from "@/lib/forms/http";
import { reviewSubmission } from "@/lib/forms/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ orgId: string; submissionId: string }> },
) {
  const { orgId, submissionId } = await context.params;
  const disabled = formsDisabledResponse();
  if (disabled) return disabled;
  const found = await requireOrg(orgId, request);
  if (found.error) return found.error;
  const auth = await requireOrgAdmin(request, orgId);
  if (auth.error) return auth.error;
  let body: { status?: unknown; note?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (body.status !== "approved" && body.status !== "rejected") {
    return NextResponse.json({ error: "Status must be approved or rejected." }, { status: 400 });
  }
  const result = await reviewSubmission(orgId, auth.user.id, submissionId, {
    status: body.status,
    note: typeof body.note === "string" ? body.note : undefined,
  });
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ submission: publicSubmission(result.submission) });
}

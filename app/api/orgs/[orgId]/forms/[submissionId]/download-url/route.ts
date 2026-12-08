import { NextResponse } from "next/server";
import { requireOrgAdmin } from "@/lib/api-auth";
import { requireOrg } from "@/lib/api-viewer";
import { formsDisabledResponse } from "@/lib/forms/http";
import { requestDownload } from "@/lib/forms/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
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
  const result = await requestDownload(orgId, auth.user.id, submissionId);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(result);
}

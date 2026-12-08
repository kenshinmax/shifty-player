import { NextResponse } from "next/server";
import { requireOrgAdmin } from "@/lib/api-auth";
import { requireOrg } from "@/lib/api-viewer";
import { formsDisabledResponse } from "@/lib/forms/http";
import { updateRequirement } from "@/lib/db/forms-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ orgId: string; requirementId: string }> },
) {
  const { orgId, requirementId } = await context.params;
  const disabled = formsDisabledResponse();
  if (disabled) return disabled;
  const found = await requireOrg(orgId, request);
  if (found.error) return found.error;
  const auth = await requireOrgAdmin(request, orgId);
  if (auth.error) return auth.error;
  let body: { label?: unknown; active?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const result = await updateRequirement(orgId, requirementId, {
    label: typeof body.label === "string" ? body.label : undefined,
    active: typeof body.active === "boolean" ? body.active : undefined,
  });
  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: result.error === "Requirement not found." ? 404 : 400 },
    );
  }
  return NextResponse.json({ requirement: result });
}

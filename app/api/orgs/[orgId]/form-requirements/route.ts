import { NextResponse } from "next/server";
import { requireOrgAdmin } from "@/lib/api-auth";
import { requireOrg } from "@/lib/api-viewer";
import { formsDisabledResponse } from "@/lib/forms/http";
import {
  createRequirement,
  ensureSubmissions,
  listRequirements,
} from "@/lib/db/forms-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  const { orgId } = await context.params;
  const disabled = formsDisabledResponse();
  if (disabled) return disabled;
  const found = await requireOrg(orgId, request);
  if (found.error) return found.error;
  const auth = await requireOrgAdmin(request, orgId);
  if (auth.error) return auth.error;
  return NextResponse.json({ requirements: await listRequirements(orgId) });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  const { orgId } = await context.params;
  const disabled = formsDisabledResponse();
  if (disabled) return disabled;
  const found = await requireOrg(orgId, request);
  if (found.error) return found.error;
  const auth = await requireOrgAdmin(request, orgId);
  if (auth.error) return auth.error;
  let body: { label?: unknown; programId?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const result = await createRequirement(orgId, {
    label: typeof body.label === "string" ? body.label : "",
    programId: typeof body.programId === "string" && body.programId ? body.programId : undefined,
  });
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  // Backfill checklist items for enrollments that were already paid.
  const created = await ensureSubmissions(orgId);
  return NextResponse.json({ requirement: result, created });
}

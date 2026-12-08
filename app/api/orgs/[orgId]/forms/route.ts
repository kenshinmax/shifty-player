import { NextResponse } from "next/server";
import { requireOrgAdmin } from "@/lib/api-auth";
import { requireOrg } from "@/lib/api-viewer";
import { formsDisabledResponse } from "@/lib/forms/http";
import { listFormsForOrg } from "@/lib/forms/service";
import type { FormStatus } from "@/lib/forms/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES: FormStatus[] = ["pending", "uploaded", "approved", "rejected"];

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
  const raw = new URL(request.url).searchParams.get("status");
  if (raw && !STATUSES.includes(raw as FormStatus)) {
    return NextResponse.json({ error: "Invalid status." }, { status: 400 });
  }
  return NextResponse.json(await listFormsForOrg(orgId, (raw as FormStatus | null) ?? undefined));
}

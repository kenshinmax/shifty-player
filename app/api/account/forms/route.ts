import { NextResponse } from "next/server";
import { resolveUser } from "@/lib/api-viewer";
import { formsDisabledResponse } from "@/lib/forms/http";
import { checklistForParent } from "@/lib/forms/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const disabled = formsDisabledResponse();
  if (disabled) return disabled;
  const user = await resolveUser(request);
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  // Parent identity comes from the session only.
  return NextResponse.json(await checklistForParent(user.id));
}

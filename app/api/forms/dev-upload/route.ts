import { NextResponse } from "next/server";
import { getMemoryFormStorage } from "@/lib/forms/storage";
import { FORM_CONTENT_TYPE, FORM_MAX_BYTES } from "@/lib/forms/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notFound = () => NextResponse.json({ error: "Not found." }, { status: 404 });

/**
 * Stand-in for the S3 presigned POST target when the in-memory fake storage is
 * active (local dev and CI only). Applies the same type and size rules S3 does.
 * Never available in production or when real S3 is configured.
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") return notFound();
  const storage = getMemoryFormStorage();
  if (!storage) return notFound();

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data." }, { status: 400 });
  }
  const key = form.get("key");
  const type = form.get("Content-Type");
  const file = form.get("file");
  if (typeof key !== "string" || !key || type !== FORM_CONTENT_TYPE || !(file instanceof Blob)) {
    return NextResponse.json({ error: "Invalid upload." }, { status: 400 });
  }
  if (file.size < 1 || file.size > FORM_MAX_BYTES) {
    return NextResponse.json({ error: "File size is not allowed." }, { status: 400 });
  }
  storage.putObject(key, new Uint8Array(await file.arrayBuffer()), FORM_CONTENT_TYPE);
  return new NextResponse(null, { status: 204 });
}

import { NextResponse } from "next/server";
import { isFormsEnabled } from "@/lib/forms/storage";

/** 404 response when the forms feature flag is off; otherwise null. */
export function formsDisabledResponse(): NextResponse | null {
  return isFormsEnabled()
    ? null
    : NextResponse.json({ error: "Not found." }, { status: 404 });
}

/** Strips storage details before a submission is sent to a client. */
export function publicSubmission<T extends { s3Key?: string; originalFilename?: string }>(
  submission: T,
): Omit<T, "s3Key" | "originalFilename"> {
  const rest = { ...submission };
  delete rest.s3Key;
  delete rest.originalFilename;
  return rest;
}

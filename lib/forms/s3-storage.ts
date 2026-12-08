import {
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { FormStorage } from "@/lib/forms/storage";
import {
  FORM_CONTENT_TYPE,
  FORM_DOWNLOAD_EXPIRY_SECONDS,
  FORM_MAX_BYTES,
  FORM_UPLOAD_EXPIRY_SECONDS,
} from "@/lib/forms/types";

function isNotFound(error: unknown): boolean {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;
}

/** AWS-backed storage. Credentials come from the standard AWS env vars only. */
export function createS3FormStorage(): FormStorage {
  const bucket = process.env.FORMS_S3_BUCKET!.trim();
  const kmsKeyId = process.env.FORMS_S3_KMS_KEY_ID?.trim();
  const client = new S3Client({ region: process.env.AWS_REGION });

  return {
    async createUploadPost(key) {
      const fields: Record<string, string> = { "Content-Type": FORM_CONTENT_TYPE };
      const conditions: unknown[] = [
        ["eq", "$Content-Type", FORM_CONTENT_TYPE],
        ["content-length-range", 1, FORM_MAX_BYTES],
      ];
      if (kmsKeyId) {
        fields["x-amz-server-side-encryption"] = "aws:kms";
        fields["x-amz-server-side-encryption-aws-kms-key-id"] = kmsKeyId;
        conditions.push(
          ["eq", "$x-amz-server-side-encryption", "aws:kms"],
          ["eq", "$x-amz-server-side-encryption-aws-kms-key-id", kmsKeyId],
        );
      }
      return createPresignedPost(client, {
        Bucket: bucket,
        Key: key,
        Expires: FORM_UPLOAD_EXPIRY_SECONDS,
        Fields: fields,
        Conditions: conditions as never,
      });
    },
    async head(key) {
      try {
        const out = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { sizeBytes: out.ContentLength ?? 0, contentType: out.ContentType ?? "" };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },
    async readFirstBytes(key, n) {
      try {
        const out = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${n - 1}` }),
        );
        return out.Body ? await out.Body.transformToByteArray() : null;
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },
    createDownloadUrl(key) {
      return getSignedUrl(client, new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: "attachment",
      }), { expiresIn: FORM_DOWNLOAD_EXPIRY_SECONDS });
    },
  };
}

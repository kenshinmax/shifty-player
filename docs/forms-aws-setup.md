# Forms checklist — AWS setup

Parents upload PDF forms (medical forms etc.) straight from their browser to a
private S3 bucket; org staff open them through 60-second signed links. The
files can contain PII about children, so the bucket is locked down. Design:
[docs/superpowers/specs/2026-12-07-post-registration-forms-design.md](superpowers/specs/2026-12-07-post-registration-forms-design.md).

Replace `BUCKET`, `REGION`, `ACCOUNT_ID`, `KMS_KEY_ID`, `APP_ORIGIN` below.
Use separate buckets, keys and IAM users for staging and production.

## 1. Bucket

- Name: e.g. `shifty-player-forms-<env>`; region `REGION`.
- **Block Public Access**: all four settings ON.
- **Object Ownership**: *Bucket owner enforced* (ACLs disabled).
- **Versioning**: ON (a re-upload keeps the previous file as a version).
- **Default encryption**: SSE-KMS with the key from step 2, bucket key enabled.
- **Server access logging**: ON, to a separate private logging bucket.
- Lifecycle / retention: not set by the app. Decide how long forms are kept after
  a program ends and add a lifecycle rule (expire current versions, expire
  noncurrent versions) once that policy exists.

## 2. KMS key

Create a symmetric customer-managed key (`KMS_KEY_ID`). Key policy must allow the
app's IAM user (step 4) `kms:GenerateDataKey` and `kms:Decrypt`.

## 3. Bucket policy

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyInsecureTransport",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": ["arn:aws:s3:::BUCKET", "arn:aws:s3:::BUCKET/*"],
      "Condition": { "Bool": { "aws:SecureTransport": "false" } }
    },
    {
      "Sid": "DenyNonKmsUploads",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::BUCKET/*",
      "Condition": {
        "StringNotEquals": { "s3:x-amz-server-side-encryption": "aws:kms" }
      }
    },
    {
      "Sid": "DenyWrongKmsKey",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::BUCKET/*",
      "Condition": {
        "StringNotEquals": {
          "s3:x-amz-server-side-encryption-aws-kms-key-id": "arn:aws:kms:REGION:ACCOUNT_ID:key/KMS_KEY_ID"
        }
      }
    }
  ]
}
```

Troubleshooting:

- **"Policy has invalid resource"**: every `BUCKET` must be the exact name of the
  bucket the policy is attached to (no `s3://`, no trailing `/`, no
  placeholder text left). Both the bucket ARN and the `/*` ARN must use that name.
- The two encryption rules are separate statements on purpose: conditions with
  several keys in one `StringNotEquals` are ANDed, so a single combined
  statement would only deny uploads that fail *both* checks.
- `KMS_KEY_ID` is the key's UUID, not an alias; the ARN must be the full key ARN
  (same region/account as the bucket).
- Both deny rules require uploads to name the KMS key, so set
  `FORMS_S3_KMS_KEY_ID` in the app to the **full key ARN** (the app sends the
  value as-is, and the policy compares it to the ARN). With it unset, or set to
  the bare key UUID, uploads are denied.

## 4. IAM user for the app

DigitalOcean App Platform has no AWS instance role, so the app uses an IAM
user's access keys, stored as DO secrets (`AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`). Least privilege — no list, no delete:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::BUCKET/orgs/*"
    },
    {
      "Effect": "Allow",
      "Action": ["kms:GenerateDataKey", "kms:Decrypt"],
      "Resource": "arn:aws:kms:REGION:ACCOUNT_ID:key/KMS_KEY_ID"
    }
  ]
}
```

Rotate the keys on a schedule and never put them in the repo or `.env.example`.

## 5. CORS (bucket)

Only the browser upload (presigned POST) needs CORS. No wildcard origins.

```json
[
  {
    "AllowedOrigins": ["APP_ORIGIN"],
    "AllowedMethods": ["POST"],
    "AllowedHeaders": ["*"],
    "MaxAgeSeconds": 300
  }
]
```

## 6. App configuration

Set in the DO dashboard (see `.do/app.yaml`): `FORMS_S3_BUCKET`,
`FORMS_S3_KMS_KEY_ID`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, then `FORMS_ENABLED=true`. Without the bucket vars the
app falls back to an in-memory fake that is for local dev and CI only (it is
refused in production builds by the dev upload route, and loses data on restart).
Keep one instance, as for the rest of the app.

## 7. Manual staging checklist (not covered by automated tests)

Automated tests use a fake S3. Verify these against the real bucket before
enabling production:

- [ ] Admin adds a required form; a paid parent sees it on their dashboard.
- [ ] A real PDF upload succeeds and the object appears under `orgs/<orgId>/children/<childId>/` encrypted with the KMS key.
- [ ] Uploading a non-PDF (e.g. rename a PNG to `.pdf`): the browser/API rejects it; a hand-crafted POST with `Content-Type: image/png` is rejected by S3 (policy condition).
- [ ] A file over 10 MB is rejected by S3 (content-length-range).
- [ ] A text file sent with `Content-Type: application/pdf` is rejected by the confirm step (`%PDF-` check).
- [ ] An anonymous request to the object URL returns 403.
- [ ] A staff signed link works, and stops working after ~60 seconds.
- [ ] A staff download from another org's account is refused (404).
- [ ] Each staff view/approve/reject appears in the `formAudit` collection.
- [ ] Browser CORS: the upload works from the real app origin and fails from any other.
- [ ] No S3 keys, filenames, or signed URLs appear in app logs.

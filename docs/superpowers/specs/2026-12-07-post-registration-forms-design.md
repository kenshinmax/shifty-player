# Post-Registration Forms Checklist — Design

Status: **Draft for approval** (2026-12-07). No code written.

## Intent

After a parent's payment succeeds, they see a checklist of forms each org requires for that child (e.g. a medical form, PDF). They upload a PDF per item; it is stored privately in AWS S3. Org admins can see which forms are in, open them, and mark them reviewed. Parents see what is still outstanding on their dashboard until it is done.

Why: orgs need medical forms (PII) on file for every enrolled child, collected *after* payment so it never blocks registration.

## Goals

- Parent can upload a PDF per required form, per child, from the parent dashboard.
- Parent sees outstanding forms (banner + per-child checklist).
- Admin/owner can confirm uploaded status, view the PDF, and Approve or Reject (with note) — "flag for review".
- Files stored in a private, locked-down S3 bucket; PII never touches our app server, logs, HubSpot, or the chat agent.

## Non-goals

- Signatures, e-sign, or capturing form data as fields in Shifty.
- A form builder or generic checklist/task engine.
- Blocking attendance/registration on missing forms (display only for v1).
- Email/SMS reminders (possible later).

## Anti-goals (would be a failure even if it works)

- Any public or long-lived URL to a form.
- PDF bytes or filenames-with-child-names in logs, metrics, OTel attributes, or HubSpot.
- One org's staff reaching another org's forms.
- A change to payment/enrollment behavior: a failure creating checklist items must never fail or block enrollment.

## Constraints (from the codebase)

- Next.js app, doc-store (Mongo or in-memory), org-scoped repositories (`forOrg`), roles `user | admin | owner` in [lib/auth.ts](../../../lib/auth.ts).
- Enrollment is created by the idempotent payment-verification worker ([lib/payment-verification.ts](../../../lib/payment-verification.ts)); `Enrollment` is per child + session (clinic) under a program.
- Deployed on DigitalOcean App Platform, single instance ([.do/app.yaml](../../../.do/app.yaml)) — no AWS instance role, so AWS access is an IAM user's keys in env secrets.
- New dependencies are justified only where needed: `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`, `@aws-sdk/s3-request-presigner`.
- Tests must run without AWS (S3 behind a small interface with an in-memory fake, mirroring the doc-store's memory mode).

## Approaches considered

| | Trade-off |
|---|---|
| **A. Browser → S3 via presigned URL** | PDF never passes through our server; needs bucket CORS + AWS SDK. |
| B. Upload through our API | Simplest, but PII flows through the app server and hits App Platform request limits. Rejected. |
| C. Presigned POST with policy conditions | S3 itself enforces content type and size. |

**Chosen (by you): A, using C's presigned-POST mechanism for type conditioning.** Concretely: the API issues a presigned **POST** whose policy pins the exact key, `Content-Type = application/pdf`, and a `content-length-range` (my call: 1 byte – 10 MB; size comes free with POST and is worth having). Downloads use short-lived presigned GET.

Caveat stated plainly: S3 enforces the *declared* content type, not file contents. The confirm step therefore also reads the first bytes (ranged GET) and requires `%PDF-`.

## Design

### Data model (two new collections, org-scoped)

`formRequirements` — what an org requires
- `id`, `orgId`, `label` (e.g. "Medical form"), `programId?` (omit = all programs in the org), `active`, `createdAt`.

`formSubmissions` — one per enrollment per requirement
- `id`, `orgId`, `enrollmentId`, `childId`, `requirementId`
- `status`: `pending` → `uploaded` → `approved` | `rejected` (rejected → parent re-uploads → `uploaded`)
- `s3Key`, `originalFilename`, `sizeBytes`, `uploadedAt`
- `reviewedByUserId`, `reviewedAt`, `reviewNote`
- Unique index on `(enrollmentId, requirementId)` → idempotent creation.

Open question settled as my call: requirements are per org (optionally per program), tracked **per enrollment** so a child in two programs with different requirements gets the right items. A reusable "one medical form per child per season" model is a possible later optimization, not v1.

### Creating checklist items

When the payment-verification worker creates an enrollment, it then creates `pending` submissions for every active requirement matching that org/program. This runs *after* enrollment succeeds and is wrapped so that failure is logged (no PII) and does not fail the verification. A repair path covers misses: when an org adds a requirement later, or items are missing, a function `ensureSubmissions(orgId)` backfills for existing paid enrollments (called when an admin creates a requirement, and idempotent).

### S3

- Private bucket, Block Public Access on, bucket-owner-enforced ownership (no ACLs), SSE-KMS default encryption, versioning on, TLS-only bucket policy (`aws:SecureTransport`), access logging to a separate bucket.
- Key layout: `orgs/{orgId}/children/{childId}/{submissionId}-{randomUUID}.pdf` — no names or original filenames in keys.
- App IAM user policy: `s3:PutObject`, `s3:GetObject` (and `kms` use) on `orgs/*` of this bucket only. No list, no delete, no bucket-admin.
- Bucket CORS: allow `POST` from the app origin(s) only.
- Retention/lifecycle: left to you (see Open items).
- Env vars (names follow existing conventions, added to `.env.example`, secrets in DO dashboard): `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `FORMS_S3_BUCKET`, `FORMS_S3_KMS_KEY_ID`. Without them the feature falls back to the in-memory fake (dev/CI), mirroring the Stripe/Mongo convention.

### API (follows existing route patterns; validate all input)

Parent (role `user`, must own the child):
- `GET /api/account/forms` — checklist for the parent's children.
- `POST /api/forms/submissions/[id]/upload-url` — validates ownership, status in {`pending`,`rejected`}; returns presigned POST (fields + URL, ~5 min expiry). Generates a fresh key each time.
- `POST /api/forms/submissions/[id]/confirm` — `HeadObject` (exists, size ≤ cap, content-type PDF) + ranged GET for `%PDF-`; on pass sets `uploaded`, stores key/size/filename; on fail deletes nothing but returns an error and leaves status unchanged. If a prior object existed (re-upload), the old key is retained as a version (bucket versioning), not deleted.

Org staff (admin, or owner of that org — same check as other `/api/orgs/[orgId]/…` routes):
- `GET /api/orgs/[orgId]/forms` — submissions with child/program, filter by status.
- `GET /api/orgs/[orgId]/forms/[submissionId]/download-url` — presigned GET, **60 s**, `ResponseContentDisposition: attachment`; writes an audit record (who, when, which submission — no PDF content).
- `PATCH /api/orgs/[orgId]/forms/[submissionId]` — `{ status: "approved" | "rejected", note? }`; only from `uploaded`.
- `GET/POST/PATCH /api/orgs/[orgId]/form-requirements` — manage requirements.

Every handler re-checks org ownership server-side against the submission's `orgId`; cross-org IDs return 404.

### UI

Parent dashboard ([app/account/page.tsx](../../../app/account/page.tsx), [components/parent-children-overview.tsx](../../../components/parent-children-overview.tsx)):

```
┌ Action needed: 2 forms still to upload ─────────────[View]┐
Players
┌ Maya Lopez ─────────────────────────────────┐
│ Summer Clinic · Jul 8                       │
│ Forms                                       │
│  ✔ Medical form          Approved           │
│  ● Medical form (Jake)   [Upload PDF]       │
│  ✖ Medical form          Rejected: unreadable [Re-upload]
└─────────────────────────────────────────────┘
```
New small component `parent-forms-checklist.tsx`; reuses existing Card/Badge/Button. States: loading, empty (no requirements → nothing shown), error, uploading (progress), invalid file (not PDF / too large — client pre-check plus server enforcement).

Admin: a "Forms" badge/column on the roster (e.g. `2/3 · 1 to review`), a filter "Needs review", and a review panel listing submissions with View (opens presigned GET), Approve, Reject + note. A requirements editor lives in admin settings (label + optional program).

### Security & privacy

- Presigned URLs are short-lived and never logged; response bodies/keys excluded from OTel/metrics ([lib/otel.ts](../../../lib/otel.ts), [lib/metrics.ts](../../../lib/metrics.ts)). Metrics count only status transitions (no child/org-identifying labels beyond existing conventions).
- Form data is excluded from the chat-agent catalog/scrub and from `hubspot-sync` (add a test asserting no submission data reaches either).
- Rate limit upload-url requests per user (reuse the chat-agent limiter pattern if suitable).
- Staff access is audited; parents can only ever get upload URLs, never download URLs.

### Testing

- Unit: status transitions, requirement matching, submission idempotency, key generation, PDF magic-byte check.
- API: ownership/role/cross-org boundaries (extend `api-route-boundaries` style tests), presign + confirm happy/failure paths against the S3 fake.
- Worker: enrollment still succeeds when submission creation throws; retried verification does not duplicate submissions.
- UI: checklist states in the parent overview; admin review actions.
- E2E (Playwright, S3 fake): pay → see checklist → upload → admin approves.
- Not testable here: real S3/KMS/CORS behavior — verified manually in staging with a checklist in the runbook.

## Left to the builder

- Exact file/component names, the S3 interface shape, UI polish, admin screen placement, and Mongo index details — following existing patterns.

## Open items for you (not blocking approval)

1. **Retention:** how long should forms be kept after a program ends (lifecycle rule/delete)? Default in this design: keep indefinitely until you decide.
2. **Size cap:** 10 MB assumed; phone-camera-scanned PDFs can be larger.
3. **Existing already-paid enrollments:** backfill `pending` items for them when an org first adds a requirement (as designed) — confirm that is wanted.
4. **AWS setup** (bucket, KMS key, IAM user, CORS) is infrastructure you'll provision; I'll supply the exact policies as a doc in the plan.

## Rollout

Ship behind an env flag (`FORMS_ENABLED`) like the chat agent. Staging check with real bucket before enabling in production.

# Post-Registration Forms Checklist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After payment, parents upload required PDF forms per child to a private S3 bucket; org staff see upload status and Approve/Reject each form.

**Architecture:** Two new org-scoped doc-store collections (`formRequirements`, `formSubmissions`) plus an audit collection. A small `FormStorage` interface wraps S3 (real AWS adapter + in-memory fake). Browser uploads straight to S3 via presigned POST; the API confirms the object and drives a status machine. The payment-verification worker creates `pending` submissions after enrollment succeeds, never failing enrollment.

**Tech Stack:** Next.js route handlers, doc-store (Mongo/in-memory), Vitest, Playwright, `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`, `@aws-sdk/s3-request-presigner`.

**Spec:** [docs/superpowers/specs/2026-12-07-post-registration-forms-design.md](../specs/2026-12-07-post-registration-forms-design.md)

## Global Constraints

- Do not commit or push unless the user asks (AGENTS.md). Steps below say "Checkpoint" — run tests, do **not** `git commit` unless told.
- Do not touch payment/Stripe logic beyond the single guarded call in Task 6. Enrollment must never fail because of forms.
- Presigned POST policy pins: exact key, `Content-Type = application/pdf`, `content-length-range` 1 – 10 485 760 bytes; expiry 300 s. Download presigned GET: 60 s, `ResponseContentDisposition: attachment`.
- S3 key: `orgs/{orgId}/children/{childId}/{submissionId}-{randomUUID}.pdf` (no names/filenames).
- Statuses: `pending` → `uploaded` → `approved` | `rejected`; `rejected` → `uploaded` on re-upload. Review only from `uploaded`.
- Env vars: `FORMS_ENABLED`, `FORMS_S3_BUCKET`, `FORMS_S3_KMS_KEY_ID`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`. Without AWS vars the in-memory fake is used.
- Never log presigned URLs, S3 keys, filenames, or PDF bytes; no form data in OTel/metrics labels, HubSpot, or chat agent.
- Cross-org or foreign-child IDs return 404 (not 403).
- Toolchain (from project notes): use nvm Node v20.20.2 via PATH; jsdom vitest needs Node 22, so run component tests with `--environment node` where possible.
- Follow existing route pattern: `export const runtime = "nodejs"; export const dynamic = "force-dynamic";`, `resolveUser` ([lib/api-viewer.ts](../../../lib/api-viewer.ts)) for parents, `requireOrg` + `requireOrgAdmin` ([lib/api-auth.ts](../../../lib/api-auth.ts)) for staff.

## Review Focus

1. Parent A requests an upload URL / downloads for parent B's child → 404, no URL issued.
2. Org-1 admin hits an org-2 submission id via their own `orgId` path → 404.
3. Confirm called without an upload, with a non-PDF body renamed `.pdf`, or an oversized object → error, status unchanged.
4. Worker retried after submission creation throws, or run twice → one enrollment, no duplicate submissions, enrollment still succeeds.
5. Org adds a requirement after parents already paid → backfill creates `pending` items once; re-running adds none.

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/forms/types.ts` (new) | `FormRequirement`, `FormSubmission`, `FormStatus`, constants (size cap, expiries) |
| `lib/forms/status.ts` (new) | Pure status-transition rules |
| `lib/forms/storage.ts` (new) | `FormStorage` interface, key builder, `getFormStorage()` factory, in-memory fake |
| `lib/forms/s3-storage.ts` (new) | AWS SDK implementation of `FormStorage` |
| `lib/db/forms-repository.ts` (new) | Requirements/submissions/audit persistence, `ensureSubmissions` |
| `lib/forms/service.ts` (new) | Orchestration: `requestUpload`, `confirmUpload`, `requestDownload`, `reviewSubmission`, `checklistForParent` |
| `lib/db/doc-store.ts` (modify) | Register new collections |
| `app/api/account/forms/route.ts` (new) | Parent checklist |
| `app/api/forms/submissions/[id]/upload-url/route.ts`, `.../confirm/route.ts` (new) | Parent upload flow |
| `app/api/orgs/[orgId]/forms/...`, `.../form-requirements/...` (new) | Staff list/download/review/requirements |
| `lib/payment-verification.ts` (modify) | Guarded `ensureSubmissions` call |
| `components/parent-forms-checklist.tsx`, `components/admin-forms-review.tsx` (new) | UI |
| `docs/forms-aws-setup.md` (new), `.env.example` (modify) | Infra policies + env |

---

### Task 1: Types, status rules, doc-store collections, repository

**Files:**
- Create: `lib/forms/types.ts`, `lib/forms/status.ts`, `lib/db/forms-repository.ts`
- Modify: `lib/db/doc-store.ts` (add `"formRequirements" | "formSubmissions" | "formAudit"` to `CollectionName` and `ALL_COLLECTIONS`; add the first two to `ORG_SCOPED`)
- Test: `__tests__/forms-status.test.ts`, `__tests__/forms-repository.test.ts`

**Interfaces:**
- Produces:
  - `type FormStatus = "pending" | "uploaded" | "approved" | "rejected"`
  - `type FormRequirement = { id; orgId; label; programId?; active: boolean; createdAt }`
  - `type FormSubmission = { id; orgId; enrollmentId; childId; requirementId; status: FormStatus; s3Key?; originalFilename?; sizeBytes?; uploadedAt?; reviewedByUserId?; reviewedAt?; reviewNote?; createdAt }`
  - `canTransition(from: FormStatus, to: FormStatus): boolean`
  - `submissionId(enrollmentId: string, requirementId: string): string` → `` `fs-${enrollmentId}-${requirementId}` `` (deterministic ⇒ `insertOne` returning `false` makes creation idempotent)
  - `createRequirement(orgId, input: {label: string; programId?: string}): Promise<FormRequirement | {error: string}>` (label required, ≤ 80 chars; programId, if given, must exist in org)
  - `listRequirements(orgId): Promise<FormRequirement[]>`, `updateRequirement(orgId, id, {label?, active?})`
  - `ensureSubmissions(orgId: string): Promise<number>` — for every non-removed, `paid` enrollment in the org × active matching requirement (programId unset or equal), insert missing `pending` submissions; returns count created
  - `getSubmission(id): Promise<FormSubmission | null>`, `saveSubmission(s)`, `listSubmissionsForOrg(orgId, filter?: {status?})`, `listSubmissionsForChildren(childIds: string[])`
  - `recordFormAudit(entry: {orgId, submissionId, userId, action: "view"|"approve"|"reject", at})`

- [ ] **Step 1: Write failing tests.** `forms-status.test.ts`: `canTransition("pending","uploaded")`, `("rejected","uploaded")`, `("uploaded","approved")`, `("uploaded","rejected")` are true; `("pending","approved")`, `("approved","uploaded")`, `("pending","rejected")` are false. `forms-repository.test.ts` (use `resetMemoryStore` + seeded `enrollments`/`programs` like [__tests__/family-repository.test.ts](../../../__tests__/family-repository.test.ts)): `ensureSubmissions` creates one `pending` per paid enrollment × requirement; second call returns `0`; program-scoped requirement only matches that program; `removed`/`pending`-payment enrollments get none; `createRequirement` with empty label returns `{error}`.
- [ ] **Step 2:** Run `npx vitest run __tests__/forms-status.test.ts __tests__/forms-repository.test.ts --environment node` → FAIL (modules missing).
- [ ] **Step 3: Implement** the types, `canTransition` (table-driven), repository functions per the signatures above using `getDocStore()`. Add the collections to `doc-store.ts`. Org-scope reads with `{ orgId }` filters.
- [ ] **Step 4:** Rerun the two test files → PASS; run `npx vitest run __tests__/doc-store.test.ts --environment node` → still PASS.
- [ ] **Step 5: Checkpoint** (tests green; no commit unless asked).

---

### Task 2: Storage interface, in-memory fake, AWS adapter, config

**Files:**
- Create: `lib/forms/storage.ts`, `lib/forms/s3-storage.ts`
- Modify: `package.json` (add the three `@aws-sdk/*` packages), `.env.example`
- Test: `__tests__/forms-storage.test.ts`

**Interfaces:**
- Produces:
  - `buildFormKey(orgId: string, childId: string, submissionId: string): string` matching the Global key format
  - ```ts
    interface FormStorage {
      createUploadPost(key: string): Promise<{ url: string; fields: Record<string, string> }>;
      head(key: string): Promise<{ sizeBytes: number; contentType: string } | null>;
      readFirstBytes(key: string, n: number): Promise<Uint8Array | null>;
      createDownloadUrl(key: string): Promise<string>;
    }
    ```
  - `getFormStorage(): FormStorage` — S3 adapter when `FORMS_S3_BUCKET` + AWS vars set, otherwise the fake
  - `isFormsEnabled(): boolean` — true only when `FORMS_ENABLED === "true"`
  - Fake extras for tests: `createMemoryFormStorage()` returning `FormStorage & { putObject(key, bytes, contentType): void }`; its POST fields include the policy-pinned values so tests can assert them.

- [ ] **Step 1: Write failing tests:** `buildFormKey("o1","c1","fs-1")` matches `/^orgs\/o1\/children\/c1\/fs-1-[0-9a-f-]{36}\.pdf$/` and contains no whitespace; two calls differ; fake `head` returns `null` before `putObject`, size/type after; `readFirstBytes` returns first n bytes; `isFormsEnabled` is false by default and true with env `"true"`. For the S3 adapter, test with `vi.mock` of `@aws-sdk/s3-presigned-post` that `createPresignedPost` is called with `Conditions` containing `["eq","$Content-Type","application/pdf"]` and `["content-length-range",1,10485760]`, `Expires: 300`, and the SSE-KMS fields when `FORMS_S3_KMS_KEY_ID` is set.
- [ ] **Step 2:** `npm i @aws-sdk/client-s3 @aws-sdk/s3-presigned-post @aws-sdk/s3-request-presigner`; run the test → FAIL.
- [ ] **Step 3: Implement** both files. `createDownloadUrl` uses `getSignedUrl` on `GetObjectCommand` with `ExpiresIn: 60` and `ResponseContentDisposition: "attachment"`. `readFirstBytes` uses a `Range: bytes=0-{n-1}` GET. Credentials come from standard AWS env only; never log them.
- [ ] **Step 4:** Run the test → PASS. Add the env vars (commented, with explanation matching the file's style) to `.env.example`.
- [ ] **Step 5: Checkpoint.**

---

### Task 3: Forms service (upload, confirm, download, review)

**Files:**
- Create: `lib/forms/service.ts`
- Test: `__tests__/forms-service.test.ts`

**Interfaces:**
- Consumes: Task 1 repository + `canTransition`; Task 2 `FormStorage`.
- Produces (all take `storage: FormStorage = getFormStorage()` last; results are `{ ... } | { error: string; status: 400 | 404 | 409 }`):
  - `requestUpload(parentUserId, submissionId)` → `{ url, fields }`; 404 unless submission's child belongs to parent (`childrenForParent`); 409 unless status is `pending`/`rejected`; stores a pending `s3Key` candidate only in the response, not on the record
  - `confirmUpload(parentUserId, submissionId, key: string, originalFilename: string)` → `{ submission }`; requires `key` to start with `orgs/{orgId}/children/{childId}/{submissionId}-`; `head` must exist, size 1..10 MiB, contentType `application/pdf`; first 5 bytes must equal `%PDF-`; on success sets `uploaded`, key, filename (trimmed, ≤ 200 chars), size, `uploadedAt`, clears review fields; on failure 400 and no change
  - `requestDownload(orgId, staffUserId, submissionId)` → `{ url }`; 404 if submission missing or `orgId` differs or no `s3Key`; writes `recordFormAudit(... "view")`
  - `reviewSubmission(orgId, staffUserId, submissionId, {status: "approved"|"rejected"; note?: string})` → `{ submission }`; 409 unless currently `uploaded`; rejected requires non-empty note (≤ 500 chars); writes audit
  - `checklistForParent(parentUserId)` → `{ items: Array<{ submissionId, childId, childName, programName, requirementLabel, status, reviewNote? }> }` (no keys/filenames)

- [ ] **Step 1: Write failing tests** against the fake storage + seeded store, one per behavior above, including: other parent → `status: 404`; `confirmUpload` with no object, with `putObject(key, "hello", "application/pdf")` (bad magic), with `putObject(..., "text/plain")`, with 11 MiB object → each `{error}` and the stored submission still `pending`; valid `%PDF-1.7…` → `uploaded`; re-upload after `rejected` → `uploaded` with review fields cleared; `confirmUpload` with another submission's key prefix → 400; `reviewSubmission` from `pending` → 409; reject without note → 400; `requestDownload` writes one audit row and a cross-org `orgId` → 404.
- [ ] **Step 2:** Run `npx vitest run __tests__/forms-service.test.ts --environment node` → FAIL.
- [ ] **Step 3: Implement** the functions per the contracts above.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Checkpoint.**

---

### Task 4: Parent API routes

**Files:**
- Create: `app/api/account/forms/route.ts` (GET), `app/api/forms/submissions/[id]/upload-url/route.ts` (POST), `app/api/forms/submissions/[id]/confirm/route.ts` (POST, body `{ key: string; filename: string }`)
- Test: `__tests__/api-forms-parent.test.ts` (style of [__tests__/api-route-boundaries.test.ts](../../../__tests__/api-route-boundaries.test.ts))

**Interfaces:**
- Consumes: Task 3 service; `resolveUser`; `isFormsEnabled`.
- Produces: HTTP contracts — 404 `{error}` when `FORMS_ENABLED` is off; 401 when signed out; service `status` mapped to HTTP; per-user rate limit on `upload-url` (10/minute, 429) via a small in-memory limiter (reuse the limiter in [lib/chat-agent/request.ts](../../../lib/chat-agent/request.ts) if it can be imported without LangChain, else a 15-line helper in `lib/forms/rate-limit.ts`).

- [ ] **Step 1: Write failing tests:** signed-out → 401; flag off → 404; parent B on parent A's submission → 404 for both upload-url and confirm; valid flow returns `{url, fields}` then `{submission}`; malformed JSON/missing `key` → 400; 11th request in a minute → 429; response bodies never contain `s3Key`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement** the three routes, validating body types explicitly (mirror [app/api/account/children/route.ts](../../../app/api/account/children/route.ts)).
- [ ] **Step 4:** Run → PASS; `npm run lint` clean for new files.
- [ ] **Step 5: Checkpoint.**

---

### Task 5: Staff API routes

**Files:**
- Create: `app/api/orgs/[orgId]/forms/route.ts` (GET `?status=`), `.../forms/[submissionId]/download-url/route.ts` (GET), `.../forms/[submissionId]/route.ts` (PATCH `{status, note?}`), `.../form-requirements/route.ts` (GET, POST), `.../form-requirements/[requirementId]/route.ts` (PATCH)
- Test: `__tests__/api-forms-staff.test.ts`

**Interfaces:**
- Consumes: Task 1/3; `requireOrg`, `requireOrgAdmin`.
- Produces: staff list response `{ submissions: Array<{ id, childId, childName, programName, requirementLabel, status, uploadedAt?, reviewNote? }>, summary: { total, uploaded, approved, rejected, pending } }`. POST requirement calls `createRequirement` **then** `ensureSubmissions(orgId)` (backfill) and returns `{ requirement, created: number }`.

- [ ] **Step 1: Write failing tests:** parent role → 403; org-1 owner on org-2 path → 403 (existing helper behavior) and on org-2 submission id via org-1 path → 404; download returns `{url}` and writes audit; PATCH approve from `pending` → 409; POST requirement for an org with 2 already-paid enrollments returns `created: 2`, and a second POST of a different label creates 2 more only for that label; list filter `status=uploaded` works; responses contain no `s3Key`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement** routes with explicit body validation.
- [ ] **Step 4:** Run → PASS; also run `npx vitest run __tests__/api-route-boundaries.test.ts --environment node` (unchanged).
- [ ] **Step 5: Checkpoint.**

---

### Task 6: Worker integration

**Files:**
- Modify: `lib/payment-verification.ts` (inside `processJob`, after `enrollPaidInDb` succeeds and before the final `status: "enrolled"` update)
- Test: `__tests__/payment-verification.test.ts` (extend)

**Interfaces:**
- Consumes: `ensureSubmissions(orgId)` and `isFormsEnabled()`.

- [ ] **Step 1: Write failing tests** in the existing file's style: with `FORMS_ENABLED=true` and one requirement, a successful verification leaves exactly one `pending` submission for the new enrollment; processing the same intent again leaves one; with `ensureSubmissions` mocked to throw, the job still ends `enrolled` and a warning (message must not contain child/org names) is logged; with the flag off, no submissions are created.
- [ ] **Step 2:** Run `npx vitest run __tests__/payment-verification.test.ts --environment node` → new tests FAIL.
- [ ] **Step 3: Implement** a guarded call: `if (isFormsEnabled()) { try { await ensureSubmissions(job.orgId) } catch (e) { console.warn("Payment verification: forms checklist creation failed.") } }` — no other change to the function.
- [ ] **Step 4:** Run the file and `__tests__/payment.test.ts`, `__tests__/stripe.test.ts` → all PASS.
- [ ] **Step 5: Checkpoint.**

---

### Task 7: Parent UI

**Files:**
- Create: `components/parent-forms-checklist.tsx`
- Modify: [components/parent-children-overview.tsx](../../../components/parent-children-overview.tsx) (render checklist inside each child card), [app/account/page.tsx](../../../app/account/page.tsx) (top banner "N forms still to upload" linking to the Players section; count = items with status `pending` or `rejected`)
- Test: `__tests__/parent-forms-checklist.test.tsx`

**Interfaces:**
- Consumes: `GET /api/account/forms`, upload-url, confirm. Component props: `{ childId: string }`; fetches once (shared via a tiny hook `useParentForms()` in the same file to avoid N fetches).
- Upload flow in the browser: client pre-check (`file.type === "application/pdf"`, size ≤ 10 MiB) → POST upload-url → `FormData` POST to `url` with returned `fields` then `file` last → POST confirm with the `key` field value and `file.name`.

- [ ] **Step 1: Write failing tests** (mock `fetch`): renders nothing when no items; renders label + status badge per item (`Pending` → Upload button, `Uploaded` → "Awaiting review", `Approved`, `Rejected: <note>` → Re-upload); non-PDF file shows an error and makes **no** network call; loading and error states render; successful upload flips the item to "Awaiting review".
- [ ] **Step 2:** Run with `--environment` matching existing `*.test.tsx` setup (see [__tests__/players-table.test.tsx](../../../__tests__/players-table.test.tsx)) → FAIL.
- [ ] **Step 3: Implement** using existing `Card`, `Badge`, `buttonVariants`; follow styling in `parent-children-overview.tsx`.
- [ ] **Step 4:** Run → PASS; `npm run lint`.
- [ ] **Step 5: Checkpoint.**

---

### Task 8: Admin UI

**Files:**
- Create: `components/admin-forms-review.tsx` (review table + requirements editor)
- Modify: [components/admin-dashboard.tsx](../../../components/admin-dashboard.tsx) (mount a "Forms" section) and the roster ([components/players-table.tsx](../../../components/players-table.tsx) or `players-roster-grid.tsx` — whichever renders per-player rows) to show a `uploaded/total` badge with "to review" highlight
- Test: `__tests__/admin-forms-review.test.tsx`

**Interfaces:**
- Consumes: staff routes from Task 5. View opens `download-url` result in a new tab (`window.open(url, "_blank", "noopener")`); Reject opens a dialog requiring a note (reuse existing `Dialog`).

- [ ] **Step 1: Write failing tests:** table lists submissions with status filter defaulting to "Needs review" (`uploaded`); Approve calls PATCH `{status:"approved"}` and updates row; Reject requires a note (button disabled until non-empty); View calls download-url and opens the URL without rendering it in the DOM text; adding a requirement posts and shows the returned `created` count; empty/loading/error states.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: Implement** the component and the two mounting changes with minimal edits to existing files.
- [ ] **Step 4:** Run → PASS; lint.
- [ ] **Step 5: Checkpoint.**

---

### Task 9: Privacy guards, E2E, AWS setup doc

**Files:**
- Create: `__tests__/forms-privacy.test.ts`, `e2e/forms.spec.ts`, `docs/forms-aws-setup.md`
- Modify: `docs/deploy-digitalocean.md` (list new secrets), `.do/app.yaml` (declare the new env keys without values, following the existing secrets style)

- [ ] **Step 1: Write failing tests.** `forms-privacy.test.ts`: seed a submission with `s3Key`/`originalFilename`, then assert none of those strings appear in (a) the HubSpot payload builders in [lib/hubspot-sync.ts](../../../lib/hubspot-sync.ts), (b) the chat-agent catalog/scrub output ([lib/chat-agent/catalog.ts](../../../lib/chat-agent/catalog.ts), `scrub.ts`), (c) `getStateForViewer` output for admin/parent/public. `e2e/forms.spec.ts` (follow [e2e/registration.spec.ts](../../../e2e/registration.spec.ts), `FORMS_ENABLED=true`, memory fake): owner adds "Medical form" → parent registers/pays → sees banner → uploads a tiny valid PDF → owner sees it under Needs review → Approve → parent sees Approved.
- [ ] **Step 2:** Run the privacy test → expect PASS only if no leak; if it fails, fix the leak in the owning module (do not weaken the test). Run e2e per the existing isolation notes (e2e uses isolated services since commit 190bd67; do not point at `.env.local` real services).
- [ ] **Step 3: Write `docs/forms-aws-setup.md`** with exact JSON for: bucket (Block Public Access all four, BucketOwnerEnforced, versioning), bucket policy (deny non-TLS; deny `PutObject` without `aws:kms` SSE using the KMS key), CORS (`POST` from the app origins only, no wildcard), IAM user policy (`s3:PutObject`,`s3:GetObject` on `arn:aws:s3:::BUCKET/orgs/*`; `kms:GenerateDataKey`,`kms:Decrypt` on the key only), access-logging target, and the manual **staging checklist**: real upload succeeds; non-PDF content type is rejected by S3; 11 MB rejected by S3; anonymous GET of the object URL → 403; presigned GET expires after 60 s; staff download appears in audit.
- [ ] **Step 4:** Run the whole suite: `npx vitest run --environment node` and `npm run lint` and `npm run build` → all PASS (report any pre-existing failures separately; do not claim passes you did not see).
- [ ] **Step 5: Checkpoint**, then summarize per AGENTS.md: changes, files, tests run with results, outstanding items (retention policy, size cap, real-AWS staging verification).

---

## Self-review notes

- Spec coverage: data model (T1), S3 + presigned POST/type conditioning (T2), confirm with magic bytes (T3), parent/staff APIs + rate limit + 404 rules (T4–5), worker + backfill (T6, T5), UI (T7–8), privacy/audit/testing/rollout flag/AWS docs (T9, Global Constraints).
- Open items from the spec (retention, size cap) remain the user's decisions; the plan implements 10 MiB and no retention rule.
- Not verifiable in this repo: real S3/KMS/CORS behavior — covered only by the manual staging checklist in Task 9.

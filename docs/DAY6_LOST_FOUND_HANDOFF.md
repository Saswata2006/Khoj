# Khoj — Day 6 Lost & Found Engineering Handoff

**Phase A, Phase B & Phase C Status:** Lost & Found backend, frontend/image workflows, and Ownership Claims backend implemented locally on `feat/day-6-lost-and-found`.
**Schema Migrations Required for Phases A–C:** None (`prisma/schema.prisma` unchanged).
**Deferred in Phases A–C:** Claims & recovery frontend UI (Phase D), encrypted claim-contact coordination endpoint/migration (Phase D+ upon schema approval), claim feed UI wiring (Phase D), and live Neon/Cloudinary browser E2E checks (Day 7 QA checklist).

---

## 1. Existing Schema Audit (`prisma/schema.prisma`)

Audit of the active schema confirms all Day 6 Phase A fields, types, and enums already exist:

- **`ListingType`:** `SALE`, `LOST`, `FOUND`.
- **`ListingStatus`:** `ACTIVE`, `SOLD`, `RESOLVED`, `REMOVED`.
- **`Listing` Model (`listings`):**
  - `id`, `userId`, `title`, `description` (`@db.Text`), `type` (`ListingType`), `category` (`Category`), `condition` (`Condition?`, nullable), `price` (`Decimal?`, nullable — strictly `null` for `LOST` and `FOUND`), `location`, `status` (`ListingStatus`), `createdAt`, `updatedAt`.
  - Relations: `images` (`ListingImage[]`), `claims` (`Claim[]`), `contactRequests` (`ContactRequest[]`), `reports` (`Report[]`).
  - Existing indexes: `userId`, `type`, `category`, `status`, `createdAt`.
- **`ListingImage` Model (`listing_images`):**
  - `id`, `listingId`, `imageUrl`, `publicId?`, `createdAt`.
- **`Claim` Model (`claims`) & `ClaimStatus` (`PENDING | APPROVED | REJECTED`):**
  - `id`, `listingId`, `claimantId`, `proof` (`@db.Text`), `status`, `createdAt`, `updatedAt`, plus `@@unique([listingId, claimantId])`.
  - *Phase C Observation:* If exact historical claim decision timestamps are needed in Phase C (analogous to `ContactRequest.decidedAt`), an additive nullable `decidedAt TIMESTAMP(3)` column migration should be reviewed before Phase C schema edits. No database migration was needed or created for Phase A.

---

## 2. Implemented Business Rules & Lifecycle Transitions

- **Post Creation:** Authenticated users (`requireUser()`) create `LOST` or `FOUND` posts only; `userId` comes strictly from the authenticated session, initial `status` is `ACTIVE`, `price` is coerced/enforced as `null`, and `condition` is optional (`null` allowed for `LOST`/`FOUND` per nullable Prisma column).
- **Privacy Guidance on Public Copy:** Public descriptions and titles must **never** include sensitive identifying numbers, lost document IDs, or secret ownership verification facts needed to establish claims in Phase C. Validation rejects disallowed proof/contact keys via `.strict()`.
- **Explicit Status Lifecycle (Lost & Found):**
  - `ACTIVE -> ACTIVE` (owner field updates on `title`, `description`, `category`, `condition`, `location`)
  - `ACTIVE -> RESOLVED` (owner completion via `PATCH` `{ status: "RESOLVED" }` or `markLostFoundPostResolved`)
  - `ACTIVE -> REMOVED` / `RESOLVED -> REMOVED` (owner soft deletion via `DELETE`)
  - `SOLD` is rejected as invalid (`400`) on all Lost & Found filters, payloads, and transitions.
  - `type` (`LOST` vs `FOUND` vs `SALE`) and ownership (`userId`) cannot be mutated via updates.
  - Resolved posts remain publicly readable (`GET /api/lost-found/[id]`, `GET /api/lost-found?status=RESOLVED`) with clear `status: "RESOLVED"` so participants can see closure, and reject further edits (`409`) or future Phase C ownership claims.
  - `REMOVED` posts never appear in public browse or detail endpoints (`404`) and reject subsequent `PATCH`/`DELETE` operations (`409`).

---

## 3. Validation, Service Architecture & API Contracts

### Validators (`src/lib/validators/lost-found.ts`)
- `createLostFoundPostSchema.strict()`: requires `type` (`"LOST" | "FOUND"`), `title`, `description`, `category`, `location`; permits optional `condition`; rejects non-null `price` and unexpected keys (`userId`, `status`, `proof`, contact fields).
- `updateLostFoundPostSchema.strict()`: requires at least one allowed field (`title`, `description`, `category`, `condition`, `location`, `status: "RESOLVED"`); rejects `type`, `userId`, `price`, `SOLD`, and `ACTIVE`.
- `listLostFoundQuerySchema.strict()` & `myLostFoundQuerySchema.strict()`: normalized text filters (`q`, `location`), `type`, `category`, bounded `page` (`1..1000`) & `limit` (`1..50`), deterministic `sort` (`newest | oldest`), and `status` (`ACTIVE | RESOLVED` publicly; `ACTIVE | RESOLVED | REMOVED` on `/me`).

### Server-Only Service (`src/lib/services/lost-found.ts`) & HTTP Adapter (`src/lib/api/lost-found-http.ts`)
- `createLostFoundPost(userId, rawInput, clientIp)` — enforces atomic PostgreSQL rate limits (`checkLostFoundCreateUserRateLimit`: 15s cooldown, 15/hr/user; `checkLostFoundCreateIpRateLimit`: 30/hr/IP).
- `getPublicLostFoundPosts(rawQuery)` & `getPublicLostFoundCards(rawQuery)` — deterministic ordering (`createdAt DESC/ASC, id DESC/ASC`) + privacy projection (`LOST_FOUND_POST_SELECT` / `LOST_FOUND_CARD_SELECT`, exposing only `reporter: { id, name, image }` without emails or hostel blocks).
- `getPublicLostFoundPostById(rawId)` — returns `ACTIVE` or `RESOLVED` `LOST`/`FOUND` posts (`null` for `SALE` or `REMOVED`).
- `getUserLostFoundPosts(userId, rawQuery)` & `getUserLostAndFoundCounts(userId)` — strictly owner-scoped.
- `updateOwnedLostFoundPost`, `markLostFoundPostResolved`, `removeOwnedLostFoundPost` — execute inside `Serializable` transactions via shared `findOwnedLostFoundOrThrow` helper checking `404` -> `403` -> `409`.

### REST API Routes (All `Cache-Control: no-store`)
- `GET /api/lost-found` — Public browse (`status` defaults to `ACTIVE`; `ACTIVE | RESOLVED` filterable; `400` on invalid filters/price params/REMOVED/SOLD).
- `POST /api/lost-found` — Authenticated post creation (`201` `{ post }`, `400` validation, `401` guest, `413` body > 64 KiB, `429` + `Retry-After`).
- `GET /api/lost-found/me` — Authenticated user's own `LOST`/`FOUND` posts (`401` guest).
- `GET /api/lost-found/[id]` — Public `ACTIVE`/`RESOLVED` details (`200` `{ post }`, `404` on missing/`REMOVED`/`SALE`).
- `PATCH /api/lost-found/[id]` — Owner-only update / resolve (`200`, `401`, `403`, `404`, `409`).
- `DELETE /api/lost-found/[id]` — Owner-only soft removal (`200` `{ post }` with `status: "REMOVED"`).

---

## 4. Marketplace Isolation Verification

- Every query and mutation in [listings.ts](file:///Users/Saswata007/Developer/Khoj/src/lib/services/listings.ts) enforces `type: "SALE"`.
- [contact-requests.ts](file:///Users/Saswata007/Developer/Khoj/src/lib/services/contact-requests.ts) and [notifications.ts](file:///Users/Saswata007/Developer/Khoj/src/lib/services/notifications.ts) strictly scope contact requests and notifications to `listing.type === "SALE"`.
- [listing-images.ts](file:///Users/Saswata007/Developer/Khoj/src/lib/services/listing-images.ts) currently restricts uploads/deletes to `type: "SALE"` until Phase B explicitly enables Lost & Found images.
- Updated `getDashboardSummary()` in [profile.ts](file:///Users/Saswata007/Developer/Khoj/src/lib/profile.ts) so `counts.listings` counts only `{ userId, type: "SALE" }`, matching `/dashboard/listings`, while `getUserLostAndFoundCounts()` counts `LOST`/`FOUND` separately.

---

## 5. Phase B Implementation Summary: Images, Pages & Navigation

1. **Image Management APIs & Service Adapter:**
   - Parameterized [listing-images.ts](file:///Users/Saswata007/Developer/Khoj/src/lib/services/listing-images.ts) via `ListingEditablePolicy` (`MARKETPLACE_IMAGE_POLICY` strictly `"SALE"`, `LOST_FOUND_IMAGE_POLICY` strictly `"LOST" | "FOUND"`), preserving full SALE vs. Lost & Found isolation.
   - Mounted `POST /api/lost-found/[id]/images` ([route.ts](file:///Users/Saswata007/Developer/Khoj/src/app/api/lost-found/[id]/images/route.ts)) and `DELETE /api/lost-found/[id]/images/[imageId]` ([route.ts](file:///Users/Saswata007/Developer/Khoj/src/app/api/lost-found/[id]/images/[imageId]/route.ts)), reusing bounded `3 MiB + 64 KiB` multipart streaming, `sharp` decompression/25 MP/EXIF stripping, `MAX_IMAGES_PER_LISTING = 5`, `Serializable` concurrency retries, compensating Cloudinary cleanup, and `Cache-Control: no-store`.
   - Resolved, removed, or `SALE` listings reject Lost & Found image mutations (`409` / `404`).
2. **UI & Pages (Premium Dark V2 + `<Suspense>`):**
   - `/lost-found` ([page.tsx](file:///Users/Saswata007/Developer/Khoj/src/app/lost-found/page.tsx), [LostFoundDiscoveryClient.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/lost-found/LostFoundDiscoveryClient.tsx), [LostFoundCard.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/lost-found/LostFoundCard.tsx)): All/Lost/Found tabs, URL-synchronized keyword/category/location/Active|Resolved/sort filters, mobile Base UI `Sheet` drawer, loading skeletons, empty/no-results states, amber `Lost` / emerald `Found` / muted `Resolved` cards with zero pricing or sale controls.
   - `/lost-found/create` ([page.tsx](file:///Users/Saswata007/Developer/Khoj/src/app/lost-found/create/page.tsx), [LostFoundPostForm.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/lost-found/LostFoundPostForm.tsx)): Authenticated create workflow with `?type=LOST|FOUND` preselection, optional `condition`, zero price field, explicit public privacy & proof-withholding warnings, `inFlightRef` duplicate-submit lock, and `sessionStorage` draft recovery (`khoj.pendingLostFoundCreate`) for partial image-upload failures.
   - `/lost-found/[id]` ([page.tsx](file:///Users/Saswata007/Developer/Khoj/src/app/lost-found/[id]/page.tsx), [LostFoundDetailActions.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/lost-found/LostFoundDetailActions.tsx)): Large photo gallery, `ACTIVE`/`RESOLVED` badges, public reporter name/initials only, owner controls, and Phase C reserved placeholders for Ownership Claims (`ACTIVE FOUND`) and Found-Item Responses (`ACTIVE LOST`). `REMOVED` posts return `notFound()`.
   - `/lost-found/[id]/edit` ([page.tsx](file:///Users/Saswata007/Developer/Khoj/src/app/lost-found/[id]/edit/page.tsx)): Server-enforced owner-only editing via `getOwnedLostFoundPostForEdit`, locked post type (`LOST`/`FOUND` immutable), locked editing on `RESOLVED`/`REMOVED`, and image add/delete management.
   - `/dashboard/lost-found` ([page.tsx](file:///Users/Saswata007/Developer/Khoj/src/app/dashboard/lost-found/page.tsx), [MyLostFoundManager.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/lost-found/MyLostFoundManager.tsx)): Wrapped in `WorkspaceShell` (`active="lost-found"`), live separated counts, type/status tabs, accessible confirmation modals (`Mark as Resolved` clearly stating recovered/returned status without claiming automatic verification, and `Remove Post`).
3. **Navigation Integration:** Activated live Lost & Found links across [Navbar.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/layout/Navbar.tsx), [navigation.ts](file:///Users/Saswata007/Developer/Khoj/src/constants/navigation.ts), [Footer.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/layout/Footer.tsx), [HeroSection.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/landing/HeroSection.tsx), [FeaturesSection.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/landing/FeaturesSection.tsx), [WorkspaceShell.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/layout/WorkspaceShell.tsx), [WorkspaceNav.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/layout/WorkspaceNav.tsx), and [page.tsx](file:///Users/Saswata007/Developer/Khoj/src/app/dashboard/page.tsx) (keeping Marketplace and Lost & Found metrics strictly separated).

---

## 6. Phase C Implementation Summary: Ownership Claims Backend

### Schema Audit (`Claim` & `ClaimStatus`)
Verified existing `prisma/schema.prisma` (`claims` table): `id`, `listingId`, `claimantId`, `proof` (`@db.Text`), `status` (`PENDING | APPROVED | REJECTED`), `createdAt`, `updatedAt`, and `@@unique([listingId, claimantId])`.
- **No schema changes applied.** Limitations: `Claim` currently lacks a `decidedAt` timestamp column (so `ClaimDTO.decidedAt` stays `null` rather than fabricating historical decision times), and `Claim.proof` is unencrypted plaintext at rest.

### Business Rules, Lifecycle & Decision Atomicity
- **Submission (`POST /api/lost-found/[id]/claims`):** Authenticated (`requireUser()`), strictly `ACTIVE FOUND` posts only (`SALE`, `LOST`, `REMOVED` -> `404`; self-claim -> `400`; `RESOLVED` or existing `APPROVED` claim or duplicate -> `409`). Enforces `.strict()` `proof` validation (`20–2000` chars) and persistent rate limits (`checkClaimCreateUserRateLimit`: 15s cooldown / 10/hr/user; `checkClaimCreateIpRateLimit`: 25/hr/IP).
- **Decisions (`PATCH /api/claims/[id]`):** Reporter-only (`403`), `PENDING`-only & `ACTIVE FOUND`-only (`409` on `RESOLVED` or `REMOVED` posts). `APPROVED` does **not** auto-resolve the post (`listing.status` remains `ACTIVE` until the reporter confirms item return via `RESOLVED`).
- **Concurrency Strategy:** Claim submission, approval/rejection, and listing lifecycle transitions execute inside PostgreSQL `Serializable` transactions. `decideOwnershipClaim` checks `existingApproved` before updating `PENDING -> APPROVED | REJECTED`, atomically rejects competing `PENDING` claims on approval (`updateMany`), and maps `P2002`/`P2025`/`P2034` conflicts to `409 Conflict`. *Note:* Mocked Vitest tests do not prove real PostgreSQL SSI race behavior; for stronger database-level enforcement before scaling, consider an approved partial unique index: `CREATE UNIQUE INDEX claims_one_approved_per_listing_idx ON claims ("listingId") WHERE status = 'APPROVED'`.
- **Participant Counts (`getClaimCounts`):** `incomingPending` counts strictly `PENDING` claims on `ACTIVE FOUND` posts with `claims: { none: { status: "APPROVED" } }`, ensuring closed posts with historical pending claims (`CLOSED_POST_HISTORICAL_PENDING` with `lifecycle.canDecide: false`) never appear actionable. `getDashboardSummary` counts claims scoped strictly to `listing: { type: "FOUND" }`.

### Endpoints (All `Cache-Control: no-store`)
- `POST /api/lost-found/[id]/claims` & `GET /api/lost-found/[id]/claims` (claimant-scoped own claim or `null`)
- `GET /api/claims/incoming` & `GET /api/claims/outgoing` (paginated, `.strict()` query filters)
- `GET /api/claims/[id]` & `PATCH /api/claims/[id]` (participant-scoped view; reporter-only `APPROVED` / `REJECTED`)

### Proof Privacy & Encryption / Retention Limitation
- Only an authenticated participant opening `GET /api/claims/[id]` receives proof. Lists, per-post lookup, creation and decision responses use a separate Prisma projection that omits proof. The database stores `Claim.proof` as plaintext in a PostgreSQL text column. Review retention, redaction, database access and application-level encryption before production.

---

## 7. Contact Handoff Architecture Proposal (Review Only — Requires Approval)

When an ownership claim transitions to `APPROVED`, participants need a safe, consent-based recovery handoff without leaking login `User.email`, phone numbers, or breaking Marketplace `ContactDisclosure`'s strict `SALE`-only invariants.

### Option A: Extend Encrypted Disclosure via Dedicated `ClaimDisclosure` Model (Recommended)
Add a dedicated `claim_disclosures` table (mirroring `contact_disclosures` rather than overloading `ContactDisclosure.requestId`):
- **Schema (`ClaimDisclosure`):** `id`, `claimId @unique`, `channel` (`ContactChannel`), `encryptedValue Bytea?`, `encryptionIv Bytea?`, `encryptionTag Bytea?`, `encryptionKeyVersion Int`, `consentedAt DateTime`, `revokedAt DateTime?`, plus PostgreSQL CHECK constraints & `APPROVED`-parent triggers and optional `Claim.decidedAt`.
- **AAD Binding:** Bind `["khoj-claim-disclosure-v1", claimId, channel, claimantId, reporterId]` under AES-256-GCM using the same versioned KMS/encryption key service.
- **Security & Isolation:** Preserves 100% `SALE`-only isolation on `ContactDisclosure` (`requestId`), enforces reporter explicit consent (`consent: true`) on claim approval or follow-up share, delivers plaintext strictly via `GET /api/claims/[id]/contact-disclosure` (`no-store`, rate-limited, transient memory only), and atomically revokes/erases ciphertext when the reporter revokes access or marks the `FOUND` post `RESOLVED` / `REMOVED`.

### Option B: Lightweight Ephemeral Meetup / Recovery Coordination Record
Instead of personal phone/email channels, introduce a dedicated `RecoveryCoordination` table storing reporter-supplied safe public campus/community meetup instructions (location + time window + expiry `revokedAt`), or encrypted ephemeral coordination token without sharing personal phone numbers.
- **Trade-off:** Lower PII exposure than direct phone/email disclosure, at the cost of slower ad-hoc coordination if an in-person window shifts.

**Recommendation:** Adopt **Option A (`ClaimDisclosure`)** — it keeps PII isolated, supports instant `RESOLVED`/`REMOVED` ciphertext erasure, preserves complete separation from Marketplace `ContactRequest`/`ContactDisclosure`, and reuses the proven Phase D2/D3 encryption & reveal patterns once migrated and approved.

---

## 8. Phase D Instructions: Claims UI & Notification Integration

1. D1 submission and review are implemented. See section 10. Section 7 records the alternatives awaiting a D2 architecture decision.
2. **Claim Notifications:** Plug `LOST_FOUND_CLAIM_SUBMITTED`, `LOST_FOUND_CLAIM_APPROVED`, and `LOST_FOUND_CLAIM_REJECTED` (reserved in `src/lib/notifications/registry.ts`) into `getUserNotifications()` selecting only `{ id, listingId, claimantId, status, createdAt, claimant: { id, name }, listing: { id, userId, title, status, user: { id, name } } }` (NEVER select `proof`). Preserve `occurredAt: null` (`"Date unavailable"`) for decision notifications unless `Claim.decidedAt` is added by an approved migration.

---

## 9. Preserved Day 5 Security & Live Verification Notes

- **Listing-Removal Clock Skew:** `revokeContactDisclosure()` in `contact-requests.ts` monotonically clamps `revokedAt >= consentedAt`, whereas bulk revocation on listing removal in `listings.ts` still supplies `new Date()`; verify synchronized clocks or harden in SQL prior to production activation (`docs/CONTACT_DISCLOSURE_SECURITY.md`).
- **Proxy Header Trust:** Both `extractContactRequestClientIp` and Lost & Found / Claim creation IP rate limits read `x-real-ip` / first `x-forwarded-for`, relying on Vercel / trusted reverse proxies to strip spoofed client headers.
- **Deferred Live Testing:** Live PostgreSQL `Serializable` lock/rollback/trigger checks, KMS key management, Gmail SMTP OTP delivery, Cloudinary integration, Day 4 index benchmarking, and two-account browser QA remain tracked in `docs/DAY7_MANUAL_QA_CHECKLIST.md`.

## 10. Day 6 D1 ownership claims frontend

On a FOUND detail page, guests can sign in and return to that post. A signed-in non-reporter first retrieves their own claim summary. An active post accepts private evidence of 20–2000 trimmed characters through the existing POST endpoint. A closed post or a previous claim prevents another submission. A conflict or interrupted submission triggers a scoped read before the UI reports an outcome.

The protected claims mailbox has incoming and submitted views, URL filters and pagination. Its review count comes from `getClaimCounts.incomingPending`. Summary cards use the service lifecycle and creation date. A participant opens details to retrieve evidence. The reporter makes the ownership decision. Approval rejects competing pending claims and keeps the post active until physical return. Historical pending claims on closed posts have no decision controls. Exact decision times are unavailable in the current schema.

Evidence requests use `no-store`. Closing the dialog discards the proof and aborts pending reads. The client scopes state to the current Better Auth session. The server compares the UI's expected viewer with the authenticated user before handling detail and mutation requests, then enforces the normal participant and ownership checks. A failed decision can recover its actual status via one GET.

Secure recovery coordination awaits D2. Review the approach in section 7, who may initiate sharing, separate consent per approved claim, expiration, revocation on closure, ciphertext erasure, key rotation and retention. D3 covers claim notifications.

## 11. Day 6 D2A secure recovery coordination review

D2A is complete as an architecture and migration-planning review only. No production source, Prisma schema, executable migration, database, or secret was changed. The detailed proposal is in [CLAIM_DISCLOSURE_DESIGN.md](CLAIM_DISCLOSURE_DESIGN.md).

The recommendation is a dedicated one-to-one `ClaimDisclosure`, not an extension of marketplace `ContactDisclosure`. It reuses `ContactChannel` and the tested AES-256-GCM structural pattern while preserving separate claim authorization and a distinct `khoj-claim-disclosure-v1` AAD domain. Only the finder may optionally create one manually entered disclosure for an APPROVED claim on an ACTIVE FOUND post. The finder and approved claimant may intentionally reveal it. Login email is never reused. The fixed MVP lifetime is seven days; revocation, expiry cleanup, resolution, and removal are terminal and erase ciphertext. Renewed sharing is deferred and would require a new explicit consent event.

The proposed additive migration also includes nullable `Claim.decidedAt` for future decisions and a PostgreSQL partial unique index enforcing one APPROVED claim per listing, after a legacy duplicate preflight. Existing terminal rows keep `decidedAt = null`, existing approved claims remain undisclosed, and no historical consent is fabricated. Cross-table triggers and Serializable services must use the documented listing -> claim -> disclosure lock order and database timestamps. These guarantees still require disposable-Neon race and rollback testing.

`Claim.proof` remains plaintext at rest. D2A recommends a separate staged encryption/backfill/redaction migration before production, using a different cryptographic domain and key purpose. This must not be silently combined with disclosure deployment. The initial retention recommendation is payload redaction 30 days after rejection or post closure; pending ACTIVE evidence and backup expiry require explicit product/security approval.

D2B must not begin until the decisions in the design document are approved, particularly key separation, seven-day terminal sharing, cleanup executor, partial unique index, closure triggers, backup/metadata retention, and ownership-proof encryption timing.

## 12. Day 6 D2B secure recovery coordination implementation

D2B implements the approved architecture locally. The Prisma schema now contains nullable `Claim.decidedAt` and dedicated one-to-one `ClaimDisclosure`. The unapplied additive migration `20261129210000_add_claim_disclosures` fails closed on multiple legacy approvals, creates the partial approval index, enforces encrypted/revoked/expiry state, and adds approved-parent and listing-closure triggers. Historical timestamps remain null.

The claim-specific AES-256-GCM module uses separate `CLAIM_DISCLOSURE_KEYS` and `CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION` configuration and `khoj-claim-disclosure-v1` AAD bound to claim, channel, finder, and claimant. Strict consent validation, finder-only one-shot creation/revocation, participant-only intentional reveal, metadata-only state checks, persistent rate limits, seven-day database-time expiry, and bounded idempotent cleanup are implemented. Marketplace contact disclosure behavior remains isolated.

`POST`, `GET`, metadata `GET ?mode=metadata`, and `DELETE /api/claims/[id]/contact-disclosure` use no-store responses. `ClaimDisclosurePanel` is integrated into approved dashboard, detail-review, and claimant post states. It never auto-reveals, stores plaintext only in memory, aborts/generation-checks stale requests, clears on account/lifecycle changes, prevents duplicate mutations, and explains public handover and prior-copy limitations.

New claim decisions populate `decidedAt`, including competing claims rejected by an approval. RESOLVED/REMOVED service transactions and the database trigger erase claim disclosure payloads with database timestamps. Mocked tests do not establish live PostgreSQL locking guarantees.

Full operational details and the disposable-Neon checklist are in [CLAIM_DISCLOSURE_SECURITY.md](CLAIM_DISCLOSURE_SECURITY.md). `Claim.proof` remains plaintext and its separate encryption/backfill/redaction phase is a production release blocker. D2C applied and catalog-verified the migration only on `dev-phase-d4-disclosures`; no production/original-development migration, scheduler, or write-based integration test was executed.

The D2C catalog check confirmed all four migrations, nullable `Claim.decidedAt`, the claim disclosure table, unique/cascade/partial-index behavior, payload and timestamp constraints, cleanup indexes, and all three integrity triggers. The disposable branch had zero claims and disclosure rows, so no legacy state was changed. Claim-disclosure key variables were missing, so application-level disclosure testing remains blocked until they are configured manually.

D2B isolated verification used placeholder-only configuration: Prisma generation/validation, TypeScript, ESLint, `git diff --check`, and 310 tests across 28 files passed. Turbopack was blocked when its CSS worker attempted sandbox port binding (`Operation not permitted (os error 1)`). Webpack passed generated route checks, compilation, and all 34 page-generation steps. These results do not mark any manual browser, PostgreSQL, Neon, Cloudinary, or email checklist item as passed.

## 13. Day 6 D3 ownership claim notifications

D3 extends the existing derived activity feed with `LOST_FOUND_CLAIM_SUBMITTED`, `LOST_FOUND_CLAIM_APPROVED`, `LOST_FOUND_CLAIM_REJECTED`, and `LOST_FOUND_CONTACT_SHARED`. Reporters receive claim submissions; claimants receive their terminal decisions, including automatic competing rejection, and approved claimants receive supported contact-sharing history. Timestamps come only from `Claim.createdAt`, nullable `Claim.decidedAt`, and `ClaimDisclosure.consentedAt`.

All claim event queries are viewer-scoped and use proof/ciphertext-free explicit projections. Separate marketplace-request and ownership-claim pending-action counts are exposed. Claim actions reuse the active-found/no-approved-claim rules, so closed-post historical pending claims are not actionable. The bell and dashboard now include Lost & Found labels, icons, filters, empty states, and correct incoming/outgoing claim links.

`LOST_FOUND_CONTACT_REVOKED` remains unsupported because `revokedAt` conflates explicit finder revocation, expiry cleanup, and closure. `LOST_FOUND_ITEM_RESOLVED` remains unsupported because there is no reliable resolution timestamp. Independently capped 250-row submission, decision, and disclosure queries avoid cross-source starvation but still provide a recent bounded window rather than durable history.

The listing-then-claim locking correction remains aligned between service and applied migration triggers. D3 required no schema or migration change. Isolated verification passed Prisma generation/validation, TypeScript, ESLint, 313 tests in 28 files, Webpack production compilation/generated route checks/34 page steps, and `git diff --check`. Turbopack remained sandbox-blocked at CSS-worker port binding. Live PostgreSQL and browser tests remain deferred.

Phase E prerequisites remain: ownership-proof encryption/backfill/plaintext erasure, managed independently scoped keys, production migration approval, live race/rollback/expiry testing, cleanup/retention/backup operations, and multi-account browser/accessibility QA.

## 14. Phase E security review closure

The final review confirmed LOST/FOUND versus SALE isolation, strict validators, owner/participant authorization, privacy-safe public and summary DTOs, sanitized image ingestion, Cloudinary namespace protection, compensating cleanup, persistent rate limits, atomic claim decisions, partial-index approval enforcement, database-time expiry, encrypted one-shot recovery, safe link validation, state clearing, and derived notification scoping.

Three narrow corrections were made:

1. Marketplace listing-removal invalidation now uses PostgreSQL time and `GREATEST(..., consentedAt)` instead of an application clock.
2. Claim review shows authoritative `decidedAt` values and uses “not recorded” only for legacy null timestamps.
3. Reveal-failure metadata recovery shares the active abort signal and generation guard so stale responses cannot cross account or lifecycle changes.

The expiry cleanup review found no migration defect: cleanup updates no `claimId`, so the parent trigger does not run and its disclosure-only `SKIP LOCKED` batch cannot invert listing→claim mutation locks. No applied migration was changed and no corrective migration is proposed.

`Claim.proof` plaintext storage remains the primary production release blocker. Implementation is complete for a development checkpoint, not production-ready. Final verification and GitHub closure are recorded in `docs/CODEX_HANDOVER.md`.

Final Phase E isolated verification passed Prisma generation/validation, TypeScript, ESLint, 315 tests across 28 files, `git diff --check`, and the Webpack production build with generated route checks and all 34 page-generation steps. Turbopack remained sandbox-blocked at CSS-worker local port binding after font retrieval. No live database, email, messaging, upload, migration, or deployment was exercised.

# Khoj — Day 7 Admin, Security and Deployment Handoff

## Starting checkpoint

Day 6 implementation is code-complete on `feat/day-6-lost-and-found`. Marketplace, Lost & Found, ownership claims, encrypted Marketplace and claim recovery disclosures, and the derived notification feed are implemented. Four additive migrations have been applied and catalog-verified only on the disposable Neon branch. Automated tests are mocked; live PostgreSQL, SMTP, Cloudinary, browser, accessibility, scheduler, and production deployment checks remain deferred.

Existing foundations:

- `UserRole` contains `USER | ADMIN`; `requireAdmin()` performs server-side session and role authorization.
- `/admin` is a protected placeholder, not a moderation dashboard.
- `Report` and `ReportStatus(PENDING | REVIEWED | DISMISSED)` exist, with one report per reporter/listing, but no report API or service is implemented.
- Listing closure services erase active Marketplace or claim disclosure payloads transactionally.
- `Claim.proof` remains plaintext and blocks production collection of real ownership evidence.

Do not combine phases into one migration or deploy before their explicit approvals.

## Phase A — Admin architecture and dashboard (IMPLEMENTED LOCALLY)

1. Define privacy-minimal admin DTOs; exclude session tokens, OTP records, encrypted payloads, keys, contact plaintext, and ownership proof from overview queries.
2. Keep `requireAdmin()` as the route boundary and add defense-in-depth authorization inside every admin service and mutation.
3. Implement real metrics for users, SALE listings, LOST/FOUND posts, pending reports, claim lifecycle, and disclosure cleanup health using bounded/count queries.
4. Add deterministic, paginated user and listing overviews with strict filters, no-store responses, loading/error/empty states, and Premium Dark V2 accessibility.
5. Do not decrypt disclosures in admin tooling.

Phase A is implemented on `feat/day-7-admin-deployment` without schema or migration changes. `/admin` now provides real privacy-minimal aggregate metrics and a seven-day UTC creation chart. `/admin/users`, `/admin/listings`, and `/admin/reports` provide read-only, strictly filtered, deterministically sorted, bounded pagination with loading, empty and sanitized error states in the Premium Dark V2 design.

Authorization is enforced in both the protected admin layout and every server-only admin data service. `requireAdmin()` re-reads the current database role on every call, preventing a stale session from retaining access after demotion. User email addresses, private profiles, ownership proof, report descriptions, contact values and encryption payloads are excluded from admin DTOs. Metric definitions, query bounds and Phase B prerequisites are documented in [ADMIN_SECURITY.md](ADMIN_SECURITY.md).

Phase A does not add promotion, moderation, report submission/review transitions, ownership-proof access, persistent admin audit history or disclosure reveal. Those remain explicit later-phase work.

Phase A isolated verification used an `.env`-free temporary copy and inert placeholders. Prisma Client generation and schema validation, TypeScript, ESLint, 324 tests across 29 files, Turbopack production compilation, generated route checks, all 37 page-generation steps and `git diff --check` passed. No Webpack fallback was required. No database connection, migration, role mutation, external message, upload, commit, push or deployment occurred.

## Phase B — Reports and moderation

1. Add strict authenticated report validation, self-report policy, duplicate enforcement, body limits, and persistent user/IP abuse limits.
2. Add admin-only paginated report review with minimum necessary reporter/listing fields.
3. Define explicit report transitions and audit metadata before schema changes; the current enum alone is insufficient audit history.
4. Implement transaction-safe listing moderation through existing lifecycle invariants and disclosure invalidation. Do not bypass SALE versus LOST/FOUND rules.
5. Record administrator, reason, prior/new state, and timestamp in an approved append-only audit model. Propose and rehearse any additive migration before applying it.

### Phase B2 — Implementation (IMPLEMENTED LOCALLY; MIGRATION UNAPPLIED)

Phase B2 implements the approved moderation design across Prisma schema, unapplied migration `20261130130000_add_moderation_reports_audit`, services, API routes, UI dialogs, pending-count fixes, and derived notifications:

- **Schema & migration (`prisma/migrations/20261130130000_add_moderation_reports_audit/migration.sql`):** Adds `ReportReason` and `ModerationActionType` enums, `Report.legacyReason` (lossless preservation of non-enum historical reasons without overwriting or truncating `description`), `CHECK ... NOT VALID` 1000-char description bound, nullable `Report.decidedAt`/`decidedById`, terminal-status trigger, and append-only `ModerationAction` (`ON DELETE RESTRICT` across `actorId`, `reportId`, and `listingId` + `BEFORE UPDATE OR DELETE` trigger).
- **Reporting & moderation backend (`src/lib/services/reports.ts`, `src/lib/services/moderation.ts`):** `POST /api/reports` enforces auth, `ACTIVE`/`SOLD`/`RESOLVED` eligibility (`REMOVED` -> `404`), self-report blocking (`400`), duplicate prevention (`409`), `OTHER` 10–1000 char description requirement, and persistent user (`10/hr`, `30s` cooldown) + IP (`20/hr`) rate limits. Admin routes (`GET/PATCH /api/admin/reports/[id]`, `POST /api/admin/listings/[id]/remove`, `GET /api/admin/moderation-actions`) enforce `requireAdmin()`, mandatory `10–500` char moderation reasons, literal `confirmRemoval: true`, listing-first `FOR UPDATE OF l` lock ordering, atomic disclosure erasure (`ContactDisclosure` and `ClaimDisclosure`), automatic `PENDING -> REVIEWED` closure of sibling reports, and zero automatic Cloudinary deletion.
- **Pending counts & enum search:** Updated `getContactRequestCounts()` (`src/lib/services/contact-requests.ts`) to exclude `REMOVED` listings from `incomingPending` while preserving `SOLD` decline-only actions and historical `outgoingPending`; updated `listAdminReports()` (`src/lib/services/admin.ts`) for `ReportReason` enum search compatibility.
- **UI & notifications:** Added `ReportListingDialog`, `AdminReportReviewDialog`, and `AdminListingModerationDialog`; derived `LISTING_MODERATED` (owner-only generic policy notice using `ModerationAction.createdAt`) and `REPORT_RESOLVED` (reporter-only using nullable `Report.decidedAt`).
### Phase B3 — Disposable-Neon Migration Verification (COMPLETED — CATALOG ONLY)

On 30 November 2026, after explicit target confirmation and approval, `npx prisma migrate deploy` applied `20261130130000_add_moderation_reports_audit` exclusively to `dev-phase-d4-disclosures` (`ep-delicate-waterfall-bimec8fv.c-5.ap-southeast-1.aws.neon.tech`, database `khoj`). Before deployment, two migration safeguards were hardened:

- Replaced `NOT VALID` description check with `reports_description_length_trigger` (`enforce_report_description_length()`) so legacy reports with >1000-char descriptions can still be moderated without truncation or constraint failure.
- Expanded `reports_terminal_status_trigger` (`prevent_terminal_report_status_change()`) to `BEFORE UPDATE` across all integrity-sensitive fields and decision metadata on terminal reports (preserving `decidedById -> NULL` for `ON DELETE SET NULL`).

Post-migration `prisma migrate status`, `prisma generate`, `prisma validate`, and read-only catalog checks confirmed all 5 migrations applied with intact checksums, `0` historical reports lost/modified, `moderation_actions`, `ReportReason` (7), `ModerationActionType` (3), all triggers/functions, `RESTRICT` audit FKs, indexes, and intact `contact_disclosures` / `claim_disclosures`. Isolated `tsc --noEmit`, `eslint`, and `vitest run` (`335/335` across `30` files) passed afterward. Write-based live concurrency, trigger-rejection, legacy-data, and rollback tests remain pending separate approval.

## Phase C — Ownership proof encryption

### Phase C2 — Local Implementation (IMPLEMENTED LOCALLY; MIGRATION UNAPPLIED)

Phase C2 is implemented locally (see [CLAIM_PROOF_SECURITY.md](CLAIM_PROOF_SECURITY.md)) without applying the migration or running backfill:

- **Schema & unapplied migration (`prisma/migrations/20261130160000_add_claim_proof_encryption/migration.sql`):** Makes `Claim.proof` nullable; adds `encryptedProof`, `proofEncryptionIv`, `proofEncryptionTag`, `proofEncryptionKeyVersion`, `proofExpiresAt`, and `proofErasedAt`; enforces 3-state `claims_proof_envelope_state_check` (legacy plaintext, active encrypted, terminal erased with key version nulled); adds partial backfill/cleanup indexes and `listings_claim_proof_close_trigger`.
- **Cryptography & service lifecycle (`src/lib/claim-proof-crypto.ts`, `src/lib/services/claims.ts`, `src/lib/services/lost-found.ts`, `src/lib/services/moderation.ts`):** `createOwnershipClaim()` encrypts new proofs under `khoj-claim-proof-v1` (`CLAIM_PROOF_KEYS` / `CLAIM_PROOF_ACTIVE_KEY_VERSION`) with `(claimId, listingId, claimantId, finderId)` AAD and `proof = null` (30-day pending retention). `getClaimById()` denies expired/erased evidence before decryption and blocks `ADMIN` non-participants (`403`). `decideOwnershipClaim()` caps terminal retention at `LEAST(existing, decidedAt + 7d)` and blocks `APPROVED` (`409`) on expired/erased evidence while permitting `REJECTED`. Owner resolution/removal and admin moderation immediately erase proof payloads and key metadata.
- **Backfill, cleanup & UI (`src/lib/services/claim-proof-maintenance.ts`, `src/components/claims/ClaimReview.tsx`):** Added bounded `backfillLegacyClaimProofs()` (target-host guard, `listing -> claim` lock order, decrypt verification, fixed `LEGACY_TERMINAL_PROOF_CUTOFF`), `cleanupExpiredClaimProofs()`, and honest `ClaimReview` `AVAILABLE`/`EXPIRED`/`ERASED`/`LEGACY_UNAVAILABLE` states.
### Phase C4A — Live Proof Encryption Rehearsal (PASSED ON DISPOSABLE NEON)

On 30 November 2026, synthetic-data live PostgreSQL rehearsal passed on `dev-phase-d4-disclosures` (`ep-delicate-waterfall-bimec8fv.c-5.ap-southeast-1.aws.neon.tech`, `khoj`) using uniquely prefixed `c4a_%` fixtures:

- **Backfill & cutoff fix (`PASSED`):** Encrypted/verified 4 synthetic legacy claims, confirmed idempotency (`0` on repeat), confirmed failed-verification rollback preserved plaintext, and fixed `computeLegacyProofExpiry()` to clamp `Math.max(createdAt, Math.min(createdAt + 30d, LEGACY_TERMINAL_PROOF_CUTOFF))` so post-cutoff `createdAt` rows satisfy `claims_proof_expiry_time_check`.
- **Constraints, cleanup, concurrency & rotation (`PASSED`):** Verified all 8 invalid DB constraint rejections (`23514`) + valid states, `cleanupExpiredClaimProofs` (`1` -> `0` idempotency, unexpired untouched), `listings_claim_proof_close_trigger` erasure on owner resolution/removal, admin removal + `moderation_actions` inside a rolled-back transaction (committed permanent audit row test `NOT RUN` on this branch to preserve zero audit fixtures), multi-connection `SKIP LOCKED` and `Serializable` (`40001`) conflict handling, and in-memory `v1`/`v2` key rotation + fail-closed tampering/AAD checks.
- **Fixture cleanup & isolated suite (`PASSED`):** Synthetic `c4a_%` fixtures removed; counts restored to exact baseline (`users: 1, listings: 0, claims: 0, legacyPlaintextClaims: 0, reports: 0, moderationActions: 0`). Isolated `tsc --noEmit`, `eslint`, `vitest run` (`343/343` across `31` files), and `git diff --check` passed.

### Phase C4B/C4C — Permanent Plaintext Proof Enforcement (PASSED ON DISPOSABLE NEON)

- **7th migration applied (`20261130180000_enforce_encrypted_claim_proof`, checksum `0dcff9d4827abdb808d80a50339503f63ccdf628b571abd153279ea9d4ce6b8c`):** Verified all 7 migrations applied (`Database schema is up to date!`) with intact historical checksums, `claims_proof_final_state_check` validated (`"proof" IS NULL`, active encrypted or terminal erased only), removal of `claims_proof_envelope_state_check` & `claims_legacy_proof_backfill_idx`, temporary retention of nullable `"proof"`, and intact disclosure/moderation structures.
- **Live PostgreSQL enforcement tests (`PASSED` inside rollback-only transaction on `dev-phase-d4-disclosures`):** Confirmed PostgreSQL `23514` (`claims_proof_final_state_check`) rejections across all 9 invalid plaintext/envelope/update/key-version/erasure cases, acceptance of valid encrypted/erased states, expired cleanup (`1`), and `listings_claim_proof_close_trigger` closure erasure. Exact baseline restored (`totalClaims: 0, legacyPlaintextClaims: 0, users: 1, listings: 0, reports: 0, moderationActions: 0`).
- **Runtime security & production upgrade prerequisites:** `getClaimById()` and `decideOwnershipClaim()` no longer select `proof` or fall back to plaintext (note: `decideOwnershipClaim()` checks envelope field presence rather than invoking `decryptClaimProof()` on approval). Non-empty production upgrades require a **separately reviewed transitional migration artifact** containing migrations only through `20261130160000_add_claim_proof_encryption` (since C2–C4B are uncommitted) + verified backfill before `20261130180000` (empty new DBs can apply all 7 directly). Committed `moderation_actions` audit testing, concurrent eligible-row backfill testing (on a disposable child branch), deferred physical `"proof"` column drop, and Phase D authenticated scheduled cleanup remain pending.

1. Use a dedicated key purpose and AAD domain such as `khoj-claim-proof-v1`; never reuse either disclosure key family.
2. Design an additive envelope (`encryptedProof`, IV, tag, key version, `proofErasedAt`) while retaining legacy plaintext temporarily.
3. Switch new writes to ciphertext, dual-read only authorized detail requests, and keep summaries, notifications, analytics, logs, and admin metrics proof-free.
4. Backfill legacy rows in bounded, restartable, audited batches; verify decryption before marking each row migrated.
5. Apply a later approved migration or constraint to erase plaintext only after completeness and backup recovery are proven.
6. Implement the approved rejection/closure retention and redaction policy, including backup and key-retention implications.
7. Rehearse migration, rotation, missing-key, tamper, rollback, and restore behavior on disposable data.

## Phase D — Scheduled cleanup (IMPLEMENTED LOCALLY; UNACTIVATED)

Implemented locally in `src/lib/services/maintenance.ts`, `src/app/api/cron/cleanup/route.ts`, `vercel.json`, and `.env.example` (see [MAINTENANCE_SECURITY.md](MAINTENANCE_SECURITY.md)); **not deployed or executed against Neon**:

1. `decideOwnershipClaim()` (`src/lib/services/claims.ts`) now verifies authenticated ciphertext integrity and claim-specific AAD via `decryptClaimProof()` inside the `Serializable` transaction before any `APPROVED` mutation (`503` fail-closed on tampered ciphertext, wrong AAD, or missing key; `REJECTED` preserved).
2. `runScheduledCleanup()` coordinates `cleanupExpiredClaimProofs(100)` and `cleanupExpiredClaimDisclosures(100)` via `pg_try_advisory_xact_lock`, bounded batches (`10` per type), `30s` execution budget, and explicit DB `statement_timeout` / transaction timeouts (`8s` per batch).
3. `GET /api/cron/cleanup` (`Cache-Control: no-store`) enforces constant-time `Authorization: Bearer <CRON_SECRET>` (`>= 32` chars) before any DB access and ignores client query parameters. `vercel.json` schedules daily UTC `"0 0 * * *"` (legacy Vercel Cron feature; production activation requires separate approval).
4. Structured `[maintenance:cleanup]` logs exclude evidence, contact values, ciphertext, keys, headers, emails, and user/claim IDs. Live Neon advisory-lock/timeout tests and Phase E external alerting remain pending.

## Phase E — Production readiness (`E1` PASSED; `E2+` PENDING)

- **Phase E1 Live Maintenance & DB Security QA (`PASSED`, 30 Nov 2026 on `dev-phase-d4-disclosures`):** Verified `GET /api/cron/cleanup` (`401`/`405`/`503`/`200` `no-store`) locally against `next start`, live bounded cleanup of expired `Claim` proofs (`1` + `1` -> `0`) and `ClaimDisclosure`s (`1` -> `0`), `pg_try_advisory_xact_lock` contention & release, `FOR UPDATE SKIP LOCKED`, `57014` timeout, `40001` SSI conflict, live AES-256-GCM approval integrity checks, rollback-only duplicate report (`23505`) & `moderation_actions_append_only_trigger` (`UPDATE`/`DELETE` rejection), redacted repo credential/config audit (`0` tracked secrets), and exact baseline restoration (`totalClaims: 0, claimDisclosures: 0, users: 1, listings: 0, reports: 0, moderationActions: 0`). See [PRODUCTION_RELEASE_CHECKLIST.md](PRODUCTION_RELEASE_CHECKLIST.md).
- **Phase E2 / E2B Hardening & Dependency Remediation (`PASSED` locally):** Added `src/lib/production-env.ts` (`validateProductionEnvironment`, `validatePreviewEnvironment`) + `prisma.config.ts` production migration guard (`KHOJ_PRODUCTION_MIGRATION=1`), and patched `GHSA-7589-6fvf-x4pw` by overriding `effect` `3.20.0 -> 3.22.1` in `package.json` (`prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/config@7.10.1` preserved; `npm audit` and `npm audit --omit=dev` both report `0` vulnerabilities).
- **Remaining Phase E2–F gates:** Credential rotation, external alerting, committed moderation audit & eligible-row backfill on separate disposable child branches, two-account browser QA, SMTP/Cloudinary live QA, and Vercel production deployment approval.

## Phase F — Vercel deployment

1. Create an isolated preview deployment with non-production Neon, Cloudinary, SMTP resources, and preview-scoped keys.
2. Verify the exact migration set and obtain explicit production migration approval; apply migrations before incompatible application code.
3. Configure production secrets, trusted origins/proxies, Cloudinary namespace, SMTP identity, scheduler authentication, monitoring, and alerting.
4. Run hosted smoke tests for auth, Marketplace, Lost & Found, claims, disclosures, notifications, moderation, cleanup, and health checks.
5. Prepare application rollback, forward database-fix strategy, disclosure invalidation, key rollback constraints, and backup restore contacts.
6. Launch only after security, privacy, database, and product owners approve the production checklist. Do not merge or deploy merely because CI passes.

## Required Phase A entry criteria

- Phase E Day 6 checkpoint and draft PR reviewed.
- No unresolved critical code defect or exposed credential.
- Day 7 schema/migration decisions separated from UI implementation.
- Disposable services and non-sensitive test accounts identified.
- Ownership-proof production blocker acknowledged by all reviewers.

## Phase E4 Final Audit Checkpoint (30 November 2026)

- **Verified:** isolated clean install; Prisma generate/validate; TypeScript; ESLint; **362/362 tests in 33 files**; full and production-only npm audits with **0 vulnerabilities**; Webpack compilation and **40/40** page generation; compiled Tailwind/Premium Dark V2 CSS; valid dependency lock; unchanged seven-migration tree; ignored `.env*`; no tracked credential file.
- **Security boundaries reviewed:** server-authoritative administrator role lookup, session cookie-cache disablement, participant-only claim/contact disclosure, encrypted proof paths, reporter-only transactional claim decisions, append-only moderation, bounded/advisory-locked maintenance, and constant-time cron bearer authentication. No critical/high source-code defect was confirmed.
- **Failed configuration check:** the effective `DATABASE_URL` is pooled as required, but `DIRECT_URL` is also pooled. It must be replaced with the matching non-pooled endpoint and revalidated before migration or release. Local `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` both match `http://localhost:3000`.
- **Deferred / release blockers:** production credential/KMS provisioning and old-key revocation; hosted trusted-proxy verification; unverified two-account, admin, mobile, accessibility, SMTP-delivery, and Cloudinary upload/delete QA; committed moderation audit rehearsal; concurrent eligible-row legacy-proof backfill rehearsal; reviewed transitional migration artifact for non-empty databases; production database/Vercel configuration; monitoring/alerting; backup/restore drill.
- **GitHub topology:** local Day 7 HEAD is `1f3c85e` on `feat/day-7-admin-deployment`. PR #7 remains a clean draft but targets the Day 6 branch (`feat/day-6-lost-and-found`) into `main`; merge/review it before opening the separate Day 7 PR. No commit, push, merge, migration, or deployment occurred in E4.
- **Decision:** Vercel preview is not ready until isolated preview resources and the direct URL are corrected and validated. Production is **NO-GO**.

## Day 6 closure verification baseline

- Prisma Client generation and schema validation passed in an `.env`-free temporary checkout with inert placeholders and zero `.env` variables injected.
- TypeScript, ESLint, 315 tests across 28 files, `git diff --check`, and the Webpack production build passed.
- Webpack completed Next.js generated route checks and 34/34 page-generation steps.
- Turbopack was blocked by the execution sandbox when its CSS worker attempted local port binding (`Operation not permitted (os error 1)`); it is not recorded as passed.
- No live PostgreSQL, browser, SMTP, Cloudinary, migration, deployment, or production checklist item is closed by this baseline.

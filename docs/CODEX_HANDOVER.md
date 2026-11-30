# Khoj engineering handover

## Repository checkpoint

On 29 November 2026, the checkout at `/Users/Saswata007/Developer/Khoj` was clean on `feat/day-6-lost-and-found`. Local HEAD, the remote-tracking ref and GitHub's published branch all pointed to `40bddf815823042dccc899b1a77e994d3a131633`. This commit contains Day 6 A–C and directly follows the Day 5 checkpoint `e8de51f`. D1 is local working-tree work on top of that commit.

## Architecture and current delivery

Next.js 16 App Router uses request-time server components for protected summaries and client components for dialogs. Better Auth identifies the viewer. Route handlers delegate to Zod validators and server-only Prisma services backed by Neon PostgreSQL. Cloudinary and Sharp handle listing images. Marketplace contact disclosure uses its own encrypted, consent-based workflow. Existing notifications are derived activity events.

Lost & Found reports and image management shipped in A/B. Phase C introduced participant-authorized claims and atomic reporter decisions. D1 adds the public entry point, protected claims workspace, private detail review and decision recovery. Claim lists, submission results, per-post status and decision results are proof-free. The authorized detail GET reads proof on demand. The simulated-DOM suite uses the test-only happy-dom dependency. Manual browser and live-service checks are pending.

D2B adds an unapplied additive `ClaimDisclosure` migration and complete local recovery coordination flow. An approved finder can optionally share one manually entered encrypted contact for seven days. Only the finder and approved claimant can intentionally reveal it; revocation, expiry cleanup, resolution, and removal are terminal. Claim encryption uses a separate key purpose and AAD domain from Marketplace. `Claim.decidedAt` is populated only for new decisions.

## Operational handoff

- **Day 6 D2** is implemented locally and its migration is applied/catalog-verified only on disposable branch `dev-phase-d4-disclosures`. Production and the original development branch remain untouched. Write-based concurrency/rollback tests, claim keys, production KMS, cleanup scheduler, retention, and backup policy remain pending; see [claim disclosure security](CLAIM_DISCLOSURE_SECURITY.md).
- **Day 6 D3** covers claim notifications. Keep proof and contact values out of events. New claims can use nullable `Claim.decidedAt`; legacy terminal rows remain null and must render truthfully.
- **Claim privacy** still has a release blocker: the proof column contains plaintext. Complete the separate application-encryption, legacy-backfill, plaintext-erasure, retention/redaction, and backup-recovery phase before production. Test competing approvals, disclosure creation, reveal/revoke, cleanup, and closure races with PostgreSQL.
- **Existing release blockers** include production disclosure migration and managed keys, rotation/restore drills, backup retention, trigger and concurrency verification, listing-removal clock skew, trusted proxy rate-limit headers and Day 4 search-index benchmarks. See [disclosure security](CONTACT_DISCLOSURE_SECURITY.md).
- **Day 7** includes admin moderation, OTP and Cloudinary integration, multi-account browser and accessibility testing, release configuration and deployment verification. Track results in [the manual QA checklist](DAY7_MANUAL_QA_CHECKLIST.md).

## Verification and changed files

The isolated verification copy contained no project `.env` file and used Node 22.23.5, npm 10.9.9 and CI placeholder settings. Prisma Client generation, schema validation, TypeScript, ESLint and 298 Vitest cases across 26 files passed. Final Turbopack and Webpack production builds both completed TypeScript route checks and all 34 page-generation steps. An earlier sandboxed Turbopack attempt failed when its CSS worker could not bind a port, but the final approved isolated run passed. Webpack's route checks exposed named page exports used by tests. Tests now access the default page entry points, and shared marketplace and Lost & Found skeletons live in their respective loading modules.

| Area | Created or modified files (relative to the repository root) |
| --- | --- |
| New claims workspace | `src/app/dashboard/claims/{page,loading,error}.tsx`, `src/components/claims/{ClaimSubmission,ClaimReview,ClaimSession}.tsx`, `src/lib/claim-ui.ts` |
| API and projections | `src/lib/services/claims.ts`, `src/lib/api/claims-http.ts`, `src/app/api/claims/[id]/route.ts`, `src/app/api/lost-found/[id]/claims/route.ts` |
| Entry points and copy | `src/components/layout/{Navbar,WorkspaceNav,WorkspaceShell}.tsx`, `src/components/lost-found/{LostFoundDetailActions,LostFoundPostForm}.tsx`, `src/components/landing/FeaturesSection.tsx`, `src/app/dashboard/page.tsx`, `src/app/dashboard/lost-found/page.tsx`, `src/app/lost-found/[id]/page.tsx` |
| Route export compatibility | `src/app/dashboard/notifications/page.tsx`, `src/app/lost-found/{create,[id]/edit}/page.tsx`, `src/app/{lost-found,marketplace}/{page,loading}.tsx` |
| Tests and tooling | New `src/__tests__/claim-{dashboard,interactions}.test.tsx` and `src/__tests__/helpers/page-content.ts`. Updated `src/__tests__/{claims,lost-found-phase-b,notifications}.test.ts`, `package.json` and `package-lock.json`. |
| Documentation | `docs/{CODEX_HANDOVER,DAY6_LOST_FOUND_HANDOFF,DAY7_MANUAL_QA_CHECKLIST}.md` |

## D2B verification checkpoint

The D2B working tree adds `docs/{CLAIM_DISCLOSURE_DESIGN,CLAIM_DISCLOSURE_SECURITY}.md`, the unapplied claim-disclosure migration, crypto/service/API/UI modules, and focused tests. Placeholder-only Prisma generation/validation, TypeScript, ESLint, 310 tests across 28 files, and `git diff --check` passed. Turbopack was blocked by sandbox CSS-worker port binding after font access was permitted. Webpack passed generated route type checks and 34/34 page-generation steps. No live migration, Neon operation, scheduler, message, upload, commit, or deployment occurred.

On 30 November 2026, D2C subsequently applied only `20261129210000_add_claim_disclosures` to the explicitly verified disposable Neon branch. All four migrations now report applied there. Read-only catalog checks passed for the new table, nullable decision column, constraints, indexes, cascade, and triggers, with marketplace structures unchanged. No write-based integration test ran, and missing claim-disclosure key configuration still blocks application-level live testing.

## D3 notification checkpoint

Ownership claim activity now participates in the existing derived notification feed. Implemented events are claim submitted (reporter), approved/rejected (claimant, including automatic competing rejection), and recovery contact shared (approved claimant). Event times use `createdAt`, nullable `decidedAt`, and `consentedAt`. Disclosure availability is recalculated from revocation, expiry, and listing status, so expired/revoked/closed contact is never described as currently available.

The notification service uses viewer-scoped, bounded, explicit Prisma projections. It never selects claim proof, contact plaintext/ciphertext, IV/tag/key version, email, or private profile data. The combined bell count is labeled pending actions and exposes separate marketplace/claim counts. Historical pending claims on closed listings are excluded through `getClaimCounts`. The dashboard includes a live Lost & Found filter and claims deep links.

Revocation activity is intentionally omitted because one `revokedAt` field conflates explicit revoke, expiry cleanup, and closure. Item-resolved activity is omitted because there is no dedicated resolution timestamp. Independently capped 250-row submission, decision, and disclosure scans avoid cross-source starvation but remain a recent-history window, not durable notification history.

Local configuration format validation reported both disclosure key maps present and valid, active version `1` for each, both active keys decoding to 32 bytes, and distinct active key material. No key values were printed or changed.

Final D3 verification used an `.env`-free temporary checkout and inert placeholders. Prisma generate/validate, TypeScript, ESLint, 313 tests across 28 files, `git diff --check`, and Webpack production build passed; Webpack completed generated route checks and 34/34 page-generation steps. Turbopack was blocked by the sandbox CSS worker's port bind (`Operation not permitted`). No database connection or external write occurred.

## Phase E final review

Phase E reviewed repository hygiene, Lost & Found isolation, claim authorization/evidence boundaries, claim-disclosure cryptography and database time, client state clearing, derived notifications, Marketplace disclosure lifecycle, historical migration integrity, and Day 7 prerequisites.

Confirmed corrections use database-time monotonic Marketplace bulk revocation, render real claim decision timestamps while preserving legacy null honesty, and generation/abort-guard authoritative disclosure recovery. Two focused client tests bring the suite to 315 tests across 28 files. Claim expiry cleanup was retained: it locks disclosure rows with `SKIP LOCKED`, does not update `claimId`, and therefore does not fire the parent-lock trigger or invert listing→claim mutation ordering.

The four migrations are unchanged after application to the disposable testing branch. Production remains blocked by plaintext `Claim.proof`, managed key/KMS and backup procedures, live PostgreSQL race/rollback/trigger tests, authenticated scheduled cleanup, proxy validation, SMTP/Cloudinary/browser/accessibility QA, and production migration/deployment approval.

Final Phase E verification ran from an `.env`-free temporary checkout with inert placeholders. Prisma Client generation and schema validation passed with zero `.env` variables injected; TypeScript, ESLint, all 315 tests in 28 files, `git diff --check`, and the Next.js Webpack production build passed. Webpack completed generated route checks and 34/34 page-generation steps. The default Turbopack build fetched its fonts and then was blocked by the execution sandbox while its CSS worker attempted to bind a local port (`Operation not permitted (os error 1)`); this is reported separately and is not treated as an application pass. No database connection, migration, external message, upload, or deployment occurred.

## Day 7 Phase A & Phase B2 checkpoint (30 November 2026)

- **Day 7 Phase A** implemented the read-only `/admin` overview, `/admin/users`, `/admin/listings`, and `/admin/reports` views with database-authoritative `requireAdmin()` checks and privacy-minimal DTOs (see `docs/ADMIN_SECURITY.md`).
- **Day 7 Phase B2** implemented authenticated listing reporting (`POST /api/reports`), protected admin moderation (`GET/PATCH /api/admin/reports/[id]`, `POST /api/admin/listings/[id]/remove`, `GET /api/admin/moderation-actions`), append-only `ModerationAction` logging, atomic disclosure invalidation (`ContactDisclosure` and `ClaimDisclosure`), `getContactRequestCounts()` pending-count exclusion for `REMOVED` listings, and derived `LISTING_MODERATED` / `REPORT_RESOLVED` notifications (`docs/MODERATION_DESIGN.md`).
- **Unapplied migration:** `prisma/migrations/20261130130000_add_moderation_reports_audit/migration.sql` is created locally and **not yet applied** to any database. Phase B3 disposable-Neon migration rehearsal, trigger/concurrency verification, `Claim.proof` encryption (Phase C), authenticated scheduled cleanup (Phase D), and live browser/SMTP/Cloudinary QA remain pending blockers before production.
- **Day 7 Phase D–E1 (Scheduled Maintenance & Live DB Security QA — Passed on Disposable Neon):** Implemented `decryptClaimProof()` approval verification, `runScheduledCleanup()` (`pg_try_advisory_xact_lock`, `100`-row bounded batches, `30s` budget, `8s` `statement_timeout`), `GET /api/cron/cleanup` (`CRON_SECRET` constant-time auth, `no-store`), `vercel.json` (`0 0 * * *` UTC), `docs/MAINTENANCE_SECURITY.md`, and `docs/PRODUCTION_RELEASE_CHECKLIST.md`. Phase E1 live QA passed on `dev-phase-d4-disclosures` (local `next start` cron auth, live cleanup, advisory lock, `SKIP LOCKED`, `57014`, `40001`, approval integrity, rollback-only moderation trigger/duplicate tests, and full `e1_%` cleanup back to baseline). Isolated `355/355` tests (`32` files), `tsc --noEmit`, `eslint`, `git diff --check`, and Webpack (`40/40` pages) passed. Phase E2 credential rotation, alerting, separate child-branch moderation/backfill rehearsals, browser QA, and production deployment remain pending.

## Day 7 Phase E4 Final Release Audit (30 November 2026)

Local HEAD is `1f3c85e` on `feat/day-7-admin-deployment`. The working tree contains the request-time `connection()` authorization correction plus audit documentation; nothing was committed or pushed. An isolated `npm ci` verification passed Prisma generation/validation, TypeScript, ESLint, **362 tests across 33 files**, both npm audits (`0` vulnerabilities), and Webpack (`40/40` pages). Tailwind v4/Premium Dark V2 utilities were present in the clean-build CSS bundle.

Production remains **NO-GO**. The redacted effective configuration check found a correct pooled `DATABASE_URL` but an incorrectly pooled `DIRECT_URL`; production provisioning/rotation, trusted-proxy validation, outstanding manual/external-service QA, committed moderation-audit and concurrent eligible-row backfill rehearsals, transitional non-empty-database migration packaging, monitoring, and backup/restore remain open. PR #7 is still the Day 6 draft, so it must be reviewed/merged before a separate Day 7 PR targets the updated `main`.

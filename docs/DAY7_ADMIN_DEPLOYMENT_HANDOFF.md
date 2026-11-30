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

## Phase A — Admin architecture and dashboard

1. Define privacy-minimal admin DTOs; exclude session tokens, OTP records, encrypted payloads, keys, contact plaintext, and ownership proof from overview queries.
2. Keep `requireAdmin()` as the route boundary and add defense-in-depth authorization inside every admin service and mutation.
3. Implement real metrics for users, SALE listings, LOST/FOUND posts, pending reports, claim lifecycle, and disclosure cleanup health using bounded/count queries.
4. Add deterministic, paginated user and listing overviews with strict filters, no-store responses, loading/error/empty states, and Premium Dark V2 accessibility.
5. Do not decrypt disclosures in admin tooling.

## Phase B — Reports and moderation

1. Add strict authenticated report validation, self-report policy, duplicate enforcement, body limits, and persistent user/IP abuse limits.
2. Add admin-only paginated report review with minimum necessary reporter/listing fields.
3. Define explicit report transitions and audit metadata before schema changes; the current enum alone is insufficient audit history.
4. Implement transaction-safe listing moderation through existing lifecycle invariants and disclosure invalidation. Do not bypass SALE versus LOST/FOUND rules.
5. Record administrator, reason, prior/new state, and timestamp in an approved append-only audit model. Propose and rehearse any additive migration before applying it.

## Phase C — Ownership proof encryption

1. Use a dedicated key purpose and AAD domain such as `khoj-claim-proof-v1`; never reuse either disclosure key family.
2. Design an additive envelope (`encryptedProof`, IV, tag, key version, `proofErasedAt`) while retaining legacy plaintext temporarily.
3. Switch new writes to ciphertext, dual-read only authorized detail requests, and keep summaries, notifications, analytics, logs, and admin metrics proof-free.
4. Backfill legacy rows in bounded, restartable, audited batches; verify decryption before marking each row migrated.
5. Apply a later approved migration or constraint to erase plaintext only after completeness and backup recovery are proven.
6. Implement the approved rejection/closure retention and redaction policy, including backup and key-retention implications.
7. Rehearse migration, rotation, missing-key, tamper, rollback, and restore behavior on disposable data.

## Phase D — Scheduled cleanup

1. Expose the existing bounded claim-disclosure cleanup only through an authenticated maintenance mechanism; never create an anonymous route.
2. Use a deployment-specific scheduler identity, replay protection, short timeout, strict batch bounds, and least privilege.
3. Preserve database-time expiry, idempotency, and `FOR UPDATE SKIP LOCKED` concurrency behavior.
4. Add structured metrics without claim IDs, contact values, ciphertext, or private participant data.
5. Alert on failures and cleanup lag; document retry/backoff and manual recovery.

## Phase E — Production readiness

1. Run real PostgreSQL Serializable races, rollback injection, trigger/direct-SQL tests, cleanup overlap, expiry boundaries, and migration checks on disposable Neon data.
2. Run multi-account browser tests for proof isolation, contact reveal/revoke, ambiguous responses, account switching, notifications, keyboard interaction, and mobile layouts.
3. Verify disposable SMTP OTP and Cloudinary upload/delete/compensation flows without real personal data.
4. Validate trusted proxy headers and rate-limit identity in the actual hosting topology.
5. Provision managed key purposes, rotation/recovery/break-glass procedures, credential rotation, retention, backups, and restore drills.
6. Complete keyboard, focus, screen-reader, reduced-motion, contrast, and responsive QA.
7. Record every result in `docs/DAY7_MANUAL_QA_CHECKLIST.md`; mocked tests cannot close live checklist items.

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

## Day 6 closure verification baseline

- Prisma Client generation and schema validation passed in an `.env`-free temporary checkout with inert placeholders and zero `.env` variables injected.
- TypeScript, ESLint, 315 tests across 28 files, `git diff --check`, and the Webpack production build passed.
- Webpack completed Next.js generated route checks and 34/34 page-generation steps.
- Turbopack was blocked by the execution sandbox when its CSS worker attempted local port binding (`Operation not permitted (os error 1)`); it is not recorded as passed.
- No live PostgreSQL, browser, SMTP, Cloudinary, migration, deployment, or production checklist item is closed by this baseline.

# Claim recovery disclosure security

## Implementation status

Day 6 D2B implements local schema, migration, backend, API, UI, and automated coverage for optional finder-consented recovery contact sharing. On 30 November 2026, migration `20261129210000_add_claim_disclosures` was applied exclusively to the verified disposable Neon branch `dev-phase-d4-disclosures`; it has not been applied to production or the original development branch. Production activation remains blocked by write-based disposable-Neon concurrency verification, managed KMS selection, scheduler configuration, two-account browser QA, and ownership-proof encryption.

## Schema and legacy compatibility

`ClaimDisclosure` is one-to-one with `Claim` and reuses `ContactChannel`. It stores channel, AES-GCM ciphertext fields, key version, consent time, fixed seven-day expiry, optional revocation time, and audit timestamps. Claim deletion cascades disclosure deletion. `Claim.decidedAt` is nullable; future direct and competing decisions receive the same decision timestamp, while historical terminal claims remain null.

The migration:

- aborts if a listing already has multiple APPROVED claims;
- adds a partial unique index allowing one APPROVED claim per listing;
- requires positive key versions, nonempty ciphertext, 12-byte IVs, and 16-byte tags;
- explicitly checks nullable payload state so PostgreSQL three-valued CHECK logic cannot admit incomplete active rows;
- requires expiry after consent and no more than seven days later;
- requires revoked rows to have all payload fields erased and `revokedAt >= consentedAt`;
- indexes expiry and revocation, including active expiry cleanup;
- locks and verifies an APPROVED claim on an ACTIVE FOUND listing before disclosure creation;
- prevents claims with disclosure history from changing away from APPROVED;
- erases active disclosure payloads during ACTIVE FOUND -> RESOLVED/REMOVED transitions.

Existing PENDING, APPROVED, and REJECTED claims remain valid. Existing APPROVED claims have no disclosure and remain undisclosed. No historical decision time or consent is fabricated.

## Encryption and keys

`src/lib/claim-disclosure-crypto.ts` uses Node AES-256-GCM with a fresh random 12-byte IV, 16-byte authentication tag, strict 32-byte versioned keys, and fail-closed decryption. AAD is the control-character-free sequence:

```text
khoj-claim-disclosure-v1
claimId
channel
finderId
claimantId
```

This separates claim ciphertext from marketplace `khoj-contact-disclosure-v1` ciphertext and binds it to the exact claim and participants. Automated tests reject tampering, participant substitution, malformed keys, and cross-feature ciphertext substitution.

Local/test variable names only:

```dotenv
CLAIM_DISCLOSURE_KEYS="1:REPLACE_WITH_BASE64_32_BYTE_KEY"
CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION="1"
```

Never reuse `CONTACT_DISCLOSURE_KEYS`, authentication, or OTP secrets. Production requires a separately authorized managed KMS key purpose or equivalently isolated envelope-encryption context, audit logging, rotation, restore, break-glass, and incident-response procedures. Retain every key version required by active rows or backups.

## Authorization and consent

| Operation | Finder | Approved claimant | Other claimant/user |
| --- | --- | --- | --- |
| Create | Allow on ACTIVE FOUND + APPROVED claim | Deny | Deny |
| Metadata | Allow | Allow | Deny |
| Reveal | Allow while active/unexpired | Allow while active/unexpired | Deny |
| Revoke | Allow, idempotent | Deny | Deny |
| Renew/reactivate | Deny | Deny | Deny |

Creation accepts only strict PHONE, WHATSAPP, or EMAIL input plus literal `consent: true`. Phone channels require E.164. Email is bounded and control-character free. Participant identifiers, expiry, encryption fields, and unknown properties are rejected. `User.email` is never selected or prefilled. Approval remains valid without sharing.

## API

All routes authenticate the current user, verify the client viewer binding, return `Cache-Control: no-store`, use bounded JSON input, and sanitize errors.

- `POST /api/claims/[id]/contact-disclosure` — finder-only creation; response is metadata, never plaintext.
- `GET /api/claims/[id]/contact-disclosure?mode=metadata` — participant-only safe state; does not select/decrypt ciphertext.
- `GET /api/claims/[id]/contact-disclosure` — intentional participant reveal; the only plaintext response.
- `DELETE /api/claims/[id]/contact-disclosure` — finder-only, idempotent terminal revocation.

Creation and reveal use separate persistent rate-limit namespaces. PHONE, WhatsApp, and email links are constructed only after server-side decryption and revalidation. Ordinary claim summaries, mutations, counts, notifications, public APIs, SSR/RSC props, logs, and analytics must never receive plaintext or ciphertext.

## Expiry, revocation, and cleanup

The server derives consent and expiry from database time. Reveal compares `expiresAt` with database `CURRENT_TIMESTAMP(3)`, so an expired value is denied immediately even if cleanup has not run. Finder revocation and listing closure atomically null ciphertext, IV, and tag with a monotonic timestamp. A disclosure is one-shot and cannot be replaced, renewed, or reactivated.

`cleanupExpiredClaimDisclosures(batchSize)` is server-only. It clamps batches to 1–500, selects expired active rows in deterministic order with `FOR UPDATE SKIP LOCKED`, uses database time, erases payload bytes, and is safe under repeated or overlapping invocations. No maintenance route or scheduler was enabled in D2B.

Day 7 may configure an authenticated Vercel Cron invocation or approved Neon/PostgreSQL scheduler. A Vercel endpoint must require a rotated high-entropy scheduler secret, accept only the intended method, return no-store counts only, use bounded batches, and never log row data. Scheduler delay can delay physical deletion but cannot extend reveal access.

## Transactions and concurrency

Disclosure mutations use PostgreSQL Serializable transactions and the reviewed listing -> claim -> disclosure row-lock order. The partial unique index is the authoritative multiple-approval guard. Listing closure is protected both by the migration trigger and explicit service invalidation SQL using database time. Known Prisma conflict codes map to sanitized `409` responses.

Automated mocks validate intended calls and rollback boundaries; they do not prove PostgreSQL SSI, trigger locking, deadlock behavior, or atomic rollback. Those claims remain deferred until live disposable-Neon tests pass.

## UI privacy

`ClaimDisclosurePanel` initially fetches metadata only. It starts with a blank contact field and unchecked consent, clears consent when channel/value changes, blocks duplicate mutations, and recovers authoritative state after ambiguous creation/revocation results. Plaintext is fetched only on Reveal and held in component memory. Hide, revocation, lifecycle/account changes, and unmount clear it. Abort controllers and generation checks prevent stale reveal responses from restoring cleared data. No browser storage is used.

The UI explains seven-day expiry, optional sharing, public-place handover, and that previously copied information cannot be remotely erased.

## Ownership evidence release blocker

`Claim.proof` remains plaintext at the application database-column level. Production must not collect real ownership evidence until a separate approved phase:

1. adds nullable encrypted proof envelope fields and `proofErasedAt`;
2. uses a distinct `khoj-claim-proof-v1` domain and key purpose;
3. writes new proof only as ciphertext while explicitly dual-reading legacy rows;
4. backfills legacy plaintext in audited bounded batches and verifies decryptability;
5. erases legacy plaintext in a later migration;
6. enforces participant-only no-store access and excludes proof from logs/support/analytics;
7. implements approved terminal redaction and backup/key-retention policies;
8. proves backup restore and key rotation before production.

The proposed baseline is proof redaction 30 days after rejection or listing closure. Pending ACTIVE evidence, maximum claim age, backup duration, and legal/privacy retention require explicit approval.

## Disposable-Neon rehearsal checklist

1. Create a disposable Neon branch and verify pooled `DATABASE_URL` and unpooled `DIRECT_URL` point only to it.
2. Snapshot/record the branch state and run `prisma migrate status`; do not use production credentials.
3. Run the duplicate-approval preflight and prove the migration aborts on a seeded conflict without changing data.
4. Review generated SQL versus `20261129210000_add_claim_disclosures/migration.sql`; apply only to the disposable branch.
5. Inspect columns, indexes, CHECKs, FKs, and all three trigger functions.
6. Seed legacy null-`decidedAt` terminal claims and confirm they remain null/undisclosed.
7. Exercise valid rows and every invalid payload/expiry/revocation constraint through SQL.
8. Run simultaneous approval, create/create, approve/create, create/resolve, create/remove, reveal/revoke, expiry/reveal, duplicate revoke, and cleanup/cleanup races.
9. Attempt direct SQL disclosure creation on invalid parents, parent status mutation, and listing closure; verify triggers and payload erasure.
10. Force encryption/insert and closure/invalidation failures; verify complete transaction rollback.
11. Test key v1/v2 rotation, old-key decryption, missing-key failure, tamper failure, and backup restore with disposable ciphertext.
12. Inspect responses, HTML/RSC, logs, traces, analytics, and browser storage for distinctive plaintext and ciphertext markers.
13. Rehearse application rollback: disable sharing and invalidate active rows before running code that lacks closure integration. Prefer forward schema fixes; do not drop live consent history.

## Production blockers

- managed claim-disclosure KMS/secrets provider and access policy;
- key rotation, restore, retention, backup, and incident-response approval;
- authenticated cleanup scheduler and cleanup-lag monitoring;
- full disposable-Neon migration/trigger/concurrency rehearsal;
- two-account browser, accessibility, clipboard, and safe-link QA;
- separate ownership-proof encryption/backfill/redaction phase;
- privacy/legal approval for metadata, proof, and backup retention.

## Local verification result

D2B isolated verification used placeholder-only configuration with `DOTENV_CONFIG_PATH` pointed at an absent temporary file; no project secret values or database connections were used. Prisma Client generation, Prisma schema validation, TypeScript, ESLint, 310 tests across 28 files, and `git diff --check` passed. The first sandboxed Turbopack attempt could not fetch Google Fonts. After network access was allowed, Turbopack reached CSS processing but its worker failed while `binding to a port` with `Operation not permitted (os error 1)`. The required Webpack fallback compiled successfully, passed generated route TypeScript checks, and generated all 34 pages. No migration was applied.

## D2C disposable migration result

The effective pooled/direct hosts and database were reconfirmed immediately before execution. Only `20261129210000_add_claim_disclosures` was pending, and `npx prisma migrate deploy` applied it successfully. Post-deployment `prisma migrate status` reports all four migrations applied.

Read-only catalog verification confirmed nullable `claims.decidedAt`; the complete `claim_disclosures` column set; unique `claimId` index; cascading claim foreign key; partial unique APPROVED-claim index; key-version, payload-state, IV/tag-length, expiry, and revocation-time checks; expiry/revocation/active-cleanup indexes; and all three reviewed trigger/function pairs. Existing marketplace disclosure constraints and triggers remain intact. The disposable database contained zero claims and zero disclosure rows, so no historical status or timestamp was changed or fabricated.

Claim-specific encryption configuration was absent during D2C. No keys were generated or modified, no application disclosure flow was exercised, and no write-based integration/concurrency harness was executed. Those checks remain pending.

## Phase E cleanup-lock and privacy review

The bounded cleanup statement locks only expired `claim_disclosures` rows with `FOR UPDATE SKIP LOCKED` and updates payload/timestamp columns. The parent-integrity trigger is declared for `INSERT OR UPDATE OF "claimId"`; cleanup never changes `claimId`, so it does not acquire listing or claim locks after taking a disclosure lock and does not invert the documented mutation order. Create/reveal/revoke continue to lock listing then claim before touching disclosure state. This inspection is not proof of every live PostgreSQL schedule; overlapping cleanup and mutation races remain required disposable-database tests.

Metadata-only retrieval projects no ciphertext and never decrypts. Ordinary claim responses never contain contact plaintext. Reveal remains the sole decrypting path and is participant-only, rate-limited, no-store, database-time expiry checked, and AAD-bound to claim/channel/finder/claimant.

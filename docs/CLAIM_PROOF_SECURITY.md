# Khoj — Ownership Proof Encryption Security & Operations (`Claim.proof`)

**Status:** Phase C4C Passed on Disposable Neon (`dev-phase-d4-disclosures`; 7 Migrations Applied, Plaintext Prohibition Live-Verified)  
**Domain:** `khoj-claim-proof-v1` (AES-256-GCM)  
**Environment Variables:** `CLAIM_PROOF_KEYS`, `CLAIM_PROOF_ACTIVE_KEY_VERSION`

---

## 1. Encryption Implementation (`src/lib/claim-proof-crypto.ts`)

- **Cipher:** Node.js `node:crypto` `aes-256-gcm` with 32-byte versioned keys, fresh `randomBytes(12)` 12-byte IV per encryption, and 16-byte authentication tag (`authTagLength: 16`).
- **Authenticated Additional Data (AAD):** Control-character-free `\u001f`-delimited sequence:
  ```text
  khoj-claim-proof-v1
  claimId
  listingId
  claimantId
  finderId
  ```
  Pre-generating `claimId` (`randomUUID()`) inside `createOwnershipClaim()` allows AAD binding and ciphertext persistence in one atomic `INSERT`.
- **Cross-feature & cross-record isolation:** `khoj-claim-proof-v1` is strictly isolated from `khoj-contact-disclosure-v1` (`CONTACT_DISCLOSURE_KEYS`) and `khoj-claim-disclosure-v1` (`CLAIM_DISCLOSURE_KEYS`). Ciphertext tampering, AAD substitution, malformed keys, or missing key versions fail closed (`ClaimProofCryptoError` -> sanitized HTTP `503`).

---

## 2. Migration, Storage States & Constraints

Migration `prisma/migrations/20261130160000_add_claim_proof_encryption/migration.sql` (created locally, **not yet applied**):

- Makes `"claims"."proof"` nullable (`DROP NOT NULL`) and adds `"encryptedProof"` (`BYTEA`), `"proofEncryptionIv"` (`BYTEA`), `"proofEncryptionTag"` (`BYTEA`), `"proofEncryptionKeyVersion"` (`INTEGER`), `"proofExpiresAt"` (`TIMESTAMP(3)`), and `"proofErasedAt"` (`TIMESTAMP(3)`).
- **`claims_proof_envelope_state_check` (3 valid states):**
  1. **Legacy plaintext (transitional C2–C3):** `"proof" IS NOT NULL` and all encrypted/erasure fields `NULL`.
  2. **Active encrypted:** `"proof" IS NULL`, `"proofErasedAt" IS NULL`, non-empty `"encryptedProof"`, 12-byte `"proofEncryptionIv"`, 16-byte `"proofEncryptionTag"`, positive `"proofEncryptionKeyVersion"`.
  3. **Terminal erased:** `"proof" IS NULL`, `"proofErasedAt" IS NOT NULL`, and `"encryptedProof"`, `"proofEncryptionIv"`, `"proofEncryptionTag"`, `"proofEncryptionKeyVersion"` all `NULL`.
- **Timestamp & key checks:** `claims_proof_key_version_check` (`> 0`), `claims_proof_erasure_time_check` (`>= createdAt`), `claims_proof_expiry_time_check` (`>= createdAt`).
- **Partial indexes:** `claims_legacy_proof_backfill_idx` (`WHERE "proof" IS NOT NULL`) and `claims_proof_cleanup_idx` (`WHERE "proofExpiresAt"` where `"proofErasedAt" IS NULL AND "proofExpiresAt" IS NOT NULL`).
- **DB closure trigger:** `listings_claim_proof_close_trigger` (`BEFORE UPDATE OF "status" ON "listings"`) calls `invalidate_claim_proofs_on_listing_close()` to erase all un-erased `Claim` proof payloads and key metadata when a `FOUND` listing transitions to `RESOLVED` or `REMOVED`.

---

## 3. Authorization & Privacy Boundaries

- `createOwnershipClaim()` validates `proof`, encrypts before DB write, always stores `proof: null`, sets `proofExpiresAt = CURRENT_TIMESTAMP(3) + 30 days`, and returns `CLAIM_SELECT` (proof-free).
- `getClaimById()` (`GET /api/claims/[id]`, `Cache-Control: no-store`) enforces `claimantId === actorUserId || listing.userId === actorUserId` (`403` otherwise). **`ADMIN` role grants zero access to ownership evidence.**
- Retention/erasure checks execute **before** decryption: erased or expired claims return `proof: null` with `proofState: "ERASED" | "EXPIRED" | "LEGACY_UNAVAILABLE"`.
- `CLAIM_SELECT`, claim summaries, mutation responses, notifications, public `/lost-found/**` pages, and `/admin/**` DTOs exclude both `proof` and all encrypted envelope fields.
- `ClaimReview` clears `detail` on unmount/dialog close/account switch, disables `Approve claim` when `proofState !== "AVAILABLE"`, and never persists evidence in browser storage.

---

## 4. Retention, Erasure & Backups

- **Pending claims (`ACTIVE FOUND`):** 30-day maximum retention (`proofExpiresAt = createdAt + 30d`).
- **Terminal decisions (`APPROVED` / `REJECTED`):** `proofExpiresAt = LEAST(existingProofExpiresAt, decidedAt + 7d)` (never extends the original 30-day deadline). Competing claims auto-rejected on approval receive the same `LEAST(COALESCE(proofExpiresAt, decidedAt + 7d), decidedAt + 7d)` rule.
- **Expired pending evidence:** Retrieval denied immediately (`EXPIRED`); `decideOwnershipClaim()` blocks `APPROVED` (`409 Conflict`), while `REJECTED` remains permitted. `getClaimCounts()` excludes expired/erased pending claims from `incomingPending`.
- **Listing closure (`RESOLVED` / `REMOVED`):** Owner resolution, owner removal, and admin moderation atomically erase `proof`, `encryptedProof`, `proofEncryptionIv`, `proofEncryptionTag`, and `proofEncryptionKeyVersion`, setting `proofErasedAt = GREATEST(CURRENT_TIMESTAMP(3), createdAt)`. No reactivation path exists.
- **Live database erasure vs. historical backups:** Nulling database columns removes evidence from live queries immediately, **not** from historical PostgreSQL/Neon point-in-time snapshots or backups. Historical backups remain protected by encryption until backup retention expires.

---

## 5. Backfill, Cleanup, Key Management & Rollout

- **Backfill (`backfillLegacyClaimProofs` in `src/lib/services/claim-proof-maintenance.ts`):**
  - Requires explicit `confirmedDatabaseHost` matching `DIRECT_URL`/`DATABASE_URL`.
  - Locks `listings` (`FOR UPDATE OF "listings"`) before `claims` (`FOR UPDATE OF "claims" SKIP LOCKED`), erases closed-listing claims, encrypts active-listing claims, **verifies `decryptClaimProof(sealed, context) === originalProof`**, and clears `proof = NULL` in the same transaction.
  - Preserves `decidedAt = NULL` on legacy terminal claims using `MIN(createdAt + 30 days, LEGACY_TERMINAL_PROOF_CUTOFF)` (`2026-12-07T00:00:00.000Z`), so an earlier 30-day deadline is never extended. Never logs evidence or ciphertext.
- **Cleanup (`cleanupExpiredClaimProofs`):** Bounded (`1–500`), idempotent `FOR UPDATE SKIP LOCKED` erasure ready for Phase D authenticated scheduled maintenance (not yet deployed).
- **Old app compatibility & write quiescence:** Apply C2 migration **before** deploying C2 app code. Once C2 writes rows with `proof = NULL`, rolling back to pre-C2 app code that assumes non-null `proof` will fail. Before C4 final constraint enforcement (`"proof" IS NULL`), all old app instances must be retired (write-quiescent on legacy plaintext) and C3 backfill must confirm zero `proof IS NOT NULL` rows remain.
- **Key management:** Production requires a dedicated KMS/secrets manager purpose for `CLAIM_PROOF_KEYS`, least-privilege access, versioned rotation, and recovery drills. **Never delete old key versions** while active ciphertext or retained backups still require them.

---

## 6. Phase C3 & C4A Rehearsal Results & Phase C4B Plan

1. **Phase C3 Disposable-Neon Result (30 November 2026):**
   - Confirmed target (`ep-delicate-waterfall-bimec8fv.c-5.ap-southeast-1.aws.neon.tech`, database `khoj`) and validated independent 32-byte v1 keys across all three encryption purposes.
   - `npx prisma migrate deploy` applied `20261130160000_add_claim_proof_encryption` (checksum `c9e6739bac483c25e94913757bb2f0ed083ba8521db38993679fd9836704171c`); `prisma migrate status` confirms all 6 migrations applied with historical checksums intact.
   - Catalog verification confirmed nullable `proof`, `encryptedProof`, `proofEncryptionIv`, `proofEncryptionTag`, `proofEncryptionKeyVersion`, `proofExpiresAt`, `proofErasedAt`, `claims_proof_envelope_state_check`, timestamp/key checks, `claims_legacy_proof_backfill_idx`, `claims_proof_cleanup_idx`, `listings_claim_proof_close_trigger` + `invalidate_claim_proofs_on_listing_close()`, and intact disclosure/moderation structures.
   - Remaining claims / legacy plaintext count on `dev-phase-d4-disclosures`: `0`. No backfill was required or executed during C3.
2. **Phase C4A Live Synthetic-Data Rehearsal (30 November 2026, `dev-phase-d4-disclosures`):**
   - **PASSED — Legacy plaintext backfill & idempotency:** Verified `backfillLegacyClaimProofs` encrypts legacy plaintext rows, clears `proof`, preserves `decidedAt = NULL` on legacy terminal rows, applies the legacy cutoff, passes decrypt verification, and leaves plaintext untouched if decrypt verification fails; second pass returned `0` updates. Also fixed `computeLegacyProofExpiry()` in `src/lib/services/claim-proof-maintenance.ts` to clamp to `createdAt` so post-cutoff `createdAt` rows satisfy `claims_proof_expiry_time_check` (`proofExpiresAt >= createdAt`).
   - **PASSED — PostgreSQL envelope & timestamp constraints (savepoint-tested):** Rejected invalid IV/tag lengths, invalid key versions, incomplete envelopes, simultaneous plaintext + ciphertext, erased rows with payloads, `proofExpiresAt < createdAt`, and `proofErasedAt < createdAt`; accepted valid envelope states.
   - **PASSED — Retention cleanup & listing-closure trigger:** Verified expired evidence erasure clears all ciphertext fields while preserving claim history, repeat cleanup is idempotent (`0` rows), unexpired claims remain untouched, and owner listing resolution/removal triggers immediate proof erasure.
   - **PASSED (rolled-back transaction) / NOT RUN (committed audit fixture) — Admin listing removal & moderation audit:** Verified admin removal + `moderation_actions` insert triggers claim proof erasure inside a rolled-back `Serializable` transaction; committed `moderation_actions` fixture was **NOT RUN** on `dev-phase-d4-disclosures` because `moderation_actions` enforces `ON DELETE RESTRICT` and an append-only trigger (requires a separate disposable child branch).
   - **PASSED — Multi-connection concurrency (`Pool`) & key rotation:** Verified `SKIP LOCKED` cleanup/backfill workers do not double-process rows, `Serializable` concurrent approval vs cleanup raises PostgreSQL `40001`, and in-memory `v1` + `v2` key rotation decrypts `v1` rows, encrypts `v2` rows with version `2`, and fails closed on missing keys, tampering, or wrong AAD.
   - **Cleanup & Baseline Restoration:** All synthetic fixtures were deleted and baseline counts restored (`users: 1, listings: 0, claims: 0, legacyPlaintextClaims: 0, reports: 0, moderationActions: 0`).
3. **Phase C4B/C4C Implementation & Live Disposable-Neon Verification (30 November 2026):**
   - **7th migration (`prisma/migrations/20261130180000_enforce_encrypted_claim_proof/migration.sql`):** Applied to `dev-phase-d4-disclosures` (checksum `0dcff9d4827abdb808d80a50339503f63ccdf628b571abd153279ea9d4ce6b8c`). Runs an atomic preflight check that aborts (`ERRCODE = '23514'`) if any `"claims"."proof" IS NOT NULL` row remains (never auto-erasing historical evidence), drops `claims_proof_envelope_state_check`, adds validated `claims_proof_final_state_check` enforcing `"proof" IS NULL` (allowing only active encrypted or terminal erased states), drops `claims_legacy_proof_backfill_idx`, and temporarily retains the nullable `"proof"` column (physical column drop deferred until after production backup/restore drills).
   - **Catalog & live PostgreSQL rejection verification (`PASSED` on `dev-phase-d4-disclosures`):** All 7 migrations applied with intact historical checksums. Rollback-only `SAVEPOINT` tests verified PostgreSQL `23514` (`claims_proof_final_state_check`) rejection for legacy plaintext-only inserts, obsolete app plaintext writes, simultaneous plaintext + ciphertext, updating an encrypted claim to add plaintext, invalid IV/tag lengths, missing metadata, key version `0`, and erased rows retaining payload fields; and verified acceptance of valid encrypted evidence, valid erased evidence, expired-proof cleanup, and `listings_claim_proof_close_trigger` closure erasure. All synthetic fixtures were rolled back and exact baseline restored (`totalClaims: 0, legacyPlaintextClaims: 0`).
   - **Runtime encryption-only behavior (`src/lib/services/claims.ts`):** `getClaimById()` and `decideOwnershipClaim()` no longer select `proof` or fall back to plaintext. `getClaimById()` decrypts AES-256-GCM ciphertext only (`503` fail-closed on missing/invalid keys or decryption errors). `decideOwnershipClaim()` verifies ciphertext integrity and claim-specific AAD via `decryptClaimProof()` inside the `Serializable` transaction before any `APPROVED` mutation (`503` fail-closed on tampered ciphertext, wrong AAD, or missing key; `409` on expired/erased evidence), without returning, persisting, or logging plaintext, while preserving authorized `REJECTED` decisions when evidence is unavailable.
   - **Phase D scheduled maintenance (`src/lib/services/maintenance.ts`, `src/app/api/cron/cleanup/route.ts`):** Implemented `runScheduledCleanup()` and `GET /api/cron/cleanup` (see [MAINTENANCE_SECURITY.md](MAINTENANCE_SECURITY.md)); unactivated locally.
   - **Mandatory Transitional Production Upgrade Sequence (non-empty databases):**
     1. Back up the target database securely.
     2. Stop or retire obsolete plaintext-writing application instances.
     3. Because the C2–C4B work currently lives in uncommitted Day 7 changes (no pinned transitional commit or tag exists yet), prepare a **separately reviewed transitional migration artifact** containing migrations only through `20261130160000_add_claim_proof_encryption` (preserving original migration contents and checksums) and apply it rather than running `prisma migrate deploy` from C4B before backfill (**never** modify checksums, falsely mark migrations applied with `prisma migrate resolve`, or blindly run all 7 migrations on a database with unmigrated claims).
     4. Provision dedicated `CLAIM_PROOF_KEYS` and `CLAIM_PROOF_ACTIVE_KEY_VERSION`.
     5. Run bounded, verified `backfillLegacyClaimProofs()`.
     6. Verify `SELECT count(*) FROM "claims" WHERE "proof" IS NOT NULL` equals `0`.
     7. Confirm no legacy writers can reintroduce plaintext.
     8. Apply `20261130180000_enforce_encrypted_claim_proof`.
     9. Activate the final encrypted-only application.
   - **Empty new production database path:** If a newly provisioned production database is confirmed empty (`0` claims), `prisma migrate deploy` can apply all 7 migrations directly in one pass before starting the C4B application.
   - **Backup, rollback & key retention:** Live DB erasure does not purge historical PostgreSQL/Neon snapshots; retain historical `CLAIM_PROOF_KEYS` versions for any active ciphertext or retained backups. Rolling back to pre-C2/pre-C4B code after `20261130180000` is applied is unsupported.
   - **Phase D / E1 Live Verification (`PASSED`, 30 Nov 2026 on `dev-phase-d4-disclosures`):** Verified live AES-256-GCM integrity checks (`validMatches: true`, tampered ciphertext/tag, wrong AAD, and missing key `99` all rejected), live bounded cleanup (`1` + `1` -> `0`) with unexpired/erased rows untouched, `pg_try_advisory_xact_lock` contention, `FOR UPDATE SKIP LOCKED`, `57014` `statement_timeout`, `40001` SSI conflict, and exact baseline restoration (`totalClaims: 0, legacyPlaintextClaims: 0`).
   - **Remaining gaps & Phase E2/F prerequisites:**
     - Committed `moderation_actions` audit fixture test (`NOT RUN` on `dev-phase-d4-disclosures` due to `ON DELETE RESTRICT` + append-only trigger) and concurrent multi-worker backfill against *eligible* `proof IS NOT NULL` rows remain pending on separate disposable child branches (requiring explicit approval).
     - Phase E2 credential rotation, external alerting, browser QA, and production activation checklist are tracked in [PRODUCTION_RELEASE_CHECKLIST.md](PRODUCTION_RELEASE_CHECKLIST.md).

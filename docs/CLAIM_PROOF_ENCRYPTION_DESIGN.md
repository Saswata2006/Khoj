# Khoj — Day 7 Phase C1: Ownership Proof Encryption Architecture

**Status:** Phase C4C Passed on Disposable Neon (`dev-phase-d4-disclosures`; All 7 Migrations Applied, See [CLAIM_PROOF_SECURITY.md](CLAIM_PROOF_SECURITY.md))  
**Base Checkpoint:** Branch `feat/day-7-admin-deployment` (Phases A–C4C complete; 7 migrations applied on disposable Neon branch `dev-phase-d4-disclosures`)  
**Scope:** Application-level AES-256-GCM encryption, staged zero-loss migration, retention/erasure policy, participant-only authorization, concurrency safety, and production key management for `Claim.proof`.

---

## 1. Existing Proof Lifecycle Audit

Direct inspection of the codebase confirms the current `Claim.proof` lifecycle:

- **Database schema (`prisma/schema.prisma`):** `Claim.proof` is a non-null plaintext `String @db.Text` column (`"claims"."proof"`). No encryption envelope, expiry, or erasure columns exist.
- **Write path:**
  - `ClaimSubmission` (`src/components/claims/ClaimSubmission.tsx`) stores `proof` only in React component state (`useState("")`), validates `20–2000` characters and control characters via `claimProofSchema` (`src/lib/validators/claim.ts`), clears state on submit/cancel/close/unmount, and sends `POST /api/lost-found/[id]/claims` via `mutateClaim()` (`src/lib/claim-ui.ts`). No browser storage (`localStorage`/`sessionStorage`) is used.
  - `POST /api/lost-found/[id]/claims` -> `createOwnershipClaim()` (`src/lib/services/claims.ts`) persists `proof: parsed.proof` as plaintext inside a `Serializable` transaction and returns `CLAIM_SELECT` (proof-free).
- **Read & serialization path:**
  - `GET /api/claims/[id]` -> `getClaimById()` (`src/lib/services/claims.ts`) is the **only** read path selecting `proof: true`. It enforces `claimantId === actorUserId || listing.userId === actorUserId` (`403` otherwise) and returns `Cache-Control: no-store`.
  - `ClaimReview` (`src/components/claims/ClaimReview.tsx`) fetches `GET /api/claims/[id]` only when the review dialog opens, binds to `viewerId` via `ClaimSession` and `X-Khoj-Viewer`, holds `detail.proof` in component state only while mounted, and clears on unmount or account switch.
- **Confirmed isolation boundaries (zero current leakage):**
  - `CLAIM_SELECT` excludes `proof` from `getIncomingClaims`, `getOutgoingClaims`, `getClaimantClaimForFoundPost`, `decideOwnershipClaim`, and `GET /api/lost-found/[id]/claims`.
  - Public Lost & Found queries (`src/lib/services/lost-found.ts`) never select `claims` or `proof` (no SSR/HTML/RSC leakage).
  - Derived notifications (`src/lib/services/notifications.ts`) and admin/moderation services (`src/lib/services/admin.ts`, `src/lib/services/moderation.ts`) never select `proof`.
- **Current retention gap:** Neither `markLostFoundPostResolved`, `removeOwnedLostFoundPost`, `adminRemoveListing`, nor `decideOwnershipClaim` erases `Claim.proof`. Plaintext remains in PostgreSQL until `Listing` or `User` cascade deletion.

---

## 2. Cryptographic Design (`src/lib/claim-proof-crypto.ts`)

Follow the exact AES-256-GCM architecture established in `src/lib/contact-disclosure-crypto.ts` and `src/lib/claim-disclosure-crypto.ts`:

- **Algorithm & parameters:** Node.js `node:crypto` `aes-256-gcm`, 32-byte versioned keys, fresh `randomBytes(12)` 12-byte IV per encryption, 16-byte authentication tag (`authTagLength: 16`).
- **Environment variables:**
  - `CLAIM_PROOF_KEYS` — comma-separated `<version>:<base64-32-byte-key>` pairs.
  - `CLAIM_PROOF_ACTIVE_KEY_VERSION` — positive integer version used for new encryptions.
  - Strictly isolated from `CONTACT_DISCLOSURE_KEYS`, `CLAIM_DISCLOSURE_KEYS`, `BETTER_AUTH_SECRET`, and `OTP_HASH_SECRET`.
- **Separate domain & AAD binding:**
  ```text
  khoj-claim-proof-v1
  claimId
  listingId
  claimantId
  finderId
  ```
  Fields are joined with `\u001f`, rejecting empty strings or control characters. Binding `khoj-claim-proof-v1` + `claimId` + `listingId` + `claimantId` + `finderId` prevents ciphertext substitution across features (`khoj-contact-disclosure-v1`, `khoj-claim-disclosure-v1`), claims, listings, or participants.
- **Pre-insert `claimId` availability:** Inside `createOwnershipClaim()`, generate `claimId` before encryption (e.g., `randomUUID()`, which satisfies `claimIdSchema` `^[a-zA-Z0-9_-]+$` and `8–64` char bounds) and pass `id: claimId` into `tx.claim.create(...)`. This binds `claimId` into AAD in a single atomic `INSERT` without a two-step insert-then-update.
- **Fail-closed decryption:** Reject missing/malformed/duplicate/unknown key versions, wrong IV/tag lengths, empty plaintext, or authentication tag/AAD mismatch with a generic `ClaimProofCryptoError` (no internal crypto details exposed to callers).

---

## 3. Recommended Encrypted Schema

Add nullable envelope and lifecycle columns to `Claim` (`"claims"`):

| Column | Type | Nullable | Purpose |
| --- | --- | --- | --- |
| `proof` | `String? @db.Text` | Yes (was `NO`) | Legacy plaintext column; `NULL` for all new C2+ writes; erased in C4 |
| `encryptedProof` | `Bytes?` (`BYTEA`) | Yes | AES-256-GCM ciphertext; `NULL` when erased |
| `proofEncryptionIv` | `Bytes?` (`BYTEA`) | Yes | 12-byte IV; `NULL` when erased |
| `proofEncryptionTag` | `Bytes?` (`BYTEA`) | Yes | 16-byte auth tag; `NULL` when erased |
| `proofEncryptionKeyVersion` | `Int?` (`INTEGER`) | Yes | Positive key version (`> 0`); retained or nulled per audit policy |
| `proofExpiresAt` | `DateTime?` (`TIMESTAMP(3)`) | Yes | Database-time expiry boundary for access denial & Phase D cleanup |
| `proofErasedAt` | `DateTime?` (`TIMESTAMP(3)`) | Yes | Database-time physical erasure timestamp |

### Integrity Constraints & Indexes
- **Staged CHECK constraint (C2–C3):** Enforces that every row is in exactly one of three valid states:
  1. **Legacy plaintext (C2–C3 only):** `"proof" IS NOT NULL AND "encryptedProof" IS NULL AND "proofEncryptionIv" IS NULL AND "proofEncryptionTag" IS NULL AND "proofEncryptionKeyVersion" IS NULL AND "proofErasedAt" IS NULL`
  2. **Active encrypted:** `"proof" IS NULL AND "proofErasedAt" IS NULL AND "encryptedProof" IS NOT NULL AND octet_length("encryptedProof") > 0 AND "proofEncryptionIv" IS NOT NULL AND octet_length("proofEncryptionIv") = 12 AND "proofEncryptionTag" IS NOT NULL AND octet_length("proofEncryptionTag") = 16 AND "proofEncryptionKeyVersion" IS NOT NULL AND "proofEncryptionKeyVersion" > 0`
  3. **Erased:** `"proof" IS NULL AND "proofErasedAt" IS NOT NULL AND "encryptedProof" IS NULL AND "proofEncryptionIv" IS NULL AND "proofEncryptionTag" IS NULL`
- **Final CHECK constraint (C4):** Drops state (1) so `"proof" IS NULL` is enforced for all rows.
- **Indexes:**
  - `claims_proof_cleanup_idx` on `"claims"("proofExpiresAt") WHERE "proofErasedAt" IS NULL AND "proofExpiresAt" IS NOT NULL` (Phase D cleanup).
  - `claims_legacy_proof_backfill_idx` on `"claims"("id") WHERE "proof" IS NOT NULL` (temporary C3 backfill index, dropped in C4).

---

## 4. Review-Only Staged Migration Proposal

> **Do NOT create or execute migrations in Phase C1.**

### Stage C2 Migration (Additive & Legacy-Compatible)
```sql
-- Review-only C2 DDL: additive nullable envelope + staged 3-state CHECK
ALTER TABLE "claims"
  ALTER COLUMN "proof" DROP NOT NULL,
  ADD COLUMN "encryptedProof" BYTEA,
  ADD COLUMN "proofEncryptionIv" BYTEA,
  ADD COLUMN "proofEncryptionTag" BYTEA,
  ADD COLUMN "proofEncryptionKeyVersion" INTEGER,
  ADD COLUMN "proofExpiresAt" TIMESTAMP(3),
  ADD COLUMN "proofErasedAt" TIMESTAMP(3);

ALTER TABLE "claims"
  ADD CONSTRAINT "claims_proof_envelope_state_check"
  CHECK (
    (
      "proof" IS NOT NULL AND "encryptedProof" IS NULL AND "proofEncryptionIv" IS NULL
      AND "proofEncryptionTag" IS NULL AND "proofEncryptionKeyVersion" IS NULL AND "proofErasedAt" IS NULL
    )
    OR (
      "proof" IS NULL AND "proofErasedAt" IS NULL
      AND "encryptedProof" IS NOT NULL AND octet_length("encryptedProof") > 0
      AND "proofEncryptionIv" IS NOT NULL AND octet_length("proofEncryptionIv") = 12
      AND "proofEncryptionTag" IS NOT NULL AND octet_length("proofEncryptionTag") = 16
      AND "proofEncryptionKeyVersion" IS NOT NULL AND "proofEncryptionKeyVersion" > 0
    )
    OR (
      "proof" IS NULL AND "proofErasedAt" IS NOT NULL
      AND "encryptedProof" IS NULL AND "proofEncryptionIv" IS NULL AND "proofEncryptionTag" IS NULL
    )
  );

CREATE INDEX "claims_proof_cleanup_idx"
  ON "claims"("proofExpiresAt")
  WHERE "proofErasedAt" IS NULL AND "proofExpiresAt" IS NOT NULL;

CREATE INDEX "claims_legacy_proof_backfill_idx"
  ON "claims"("id")
  WHERE "proof" IS NOT NULL;
```

### Stage C4 Migration (Plaintext Erasure & Final Constraint)
```sql
-- Review-only C4 DDL: execute ONLY after 100% backfill & decryption audit pass
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "claims" WHERE "proof" IS NOT NULL) THEN
    RAISE EXCEPTION 'cannot enforce encrypted-only proof: legacy plaintext rows remain'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

ALTER TABLE "claims" DROP CONSTRAINT "claims_proof_envelope_state_check";
ALTER TABLE "claims" ADD CONSTRAINT "claims_proof_final_state_check"
  CHECK (
    (
      "proof" IS NULL AND "proofErasedAt" IS NULL
      AND "encryptedProof" IS NOT NULL AND octet_length("encryptedProof") > 0
      AND "proofEncryptionIv" IS NOT NULL AND octet_length("proofEncryptionIv") = 12
      AND "proofEncryptionTag" IS NOT NULL AND octet_length("proofEncryptionTag") = 16
      AND "proofEncryptionKeyVersion" IS NOT NULL AND "proofEncryptionKeyVersion" > 0
    )
    OR (
      "proof" IS NULL AND "proofErasedAt" IS NOT NULL
      AND "encryptedProof" IS NULL AND "proofEncryptionIv" IS NULL AND "proofEncryptionTag" IS NULL
    )
  );
DROP INDEX IF EXISTS "claims_legacy_proof_backfill_idx";
```
*Dropping the obsolete `"proof"` column occurs only in a separate post-C4 migration after production backup/restore verification.*

---

## 5. Backfill & Rollback Strategy

1. **Deployment order:** Provision `CLAIM_PROOF_KEYS` + `CLAIM_PROOF_ACTIVE_KEY_VERSION` -> take DB snapshot -> apply C2 migration (`DIRECT_URL`) -> deploy C2 application (encrypts new writes, dual-reads encrypted or legacy plaintext).
2. **Concurrent writes & old instances:** Any in-flight old app instance during brief rollout writes legacy plaintext (admitted by C2's 3-state check) and is picked up by C3 backfill.
3. **Resumable bounded backfill (C3):** Server-only job selects `WHERE "proof" IS NOT NULL ORDER BY "id" ASC LIMIT batchSize FOR UPDATE SKIP LOCKED`, joins `listings.userId` (`finderId`), encrypts with `khoj-claim-proof-v1`, **immediately verifies `decryptClaimProof(...) === originalProof` in memory** before committing, sets `proof = NULL`, and populates `proofExpiresAt` (without fabricating `decidedAt`). Partial failures roll back only the failed batch.
4. **Rollback compatibility:** Application rollback during C2–C3 is safe only while `"proof"` exists; once new encrypted rows exist (`proof = NULL`), older code that assumes non-null `proof` would fail. Therefore, forward fixes are preferred after C2 traffic begins.

---

## 6. Retention & Erasure Policies

All expiry comparisons and timestamps use PostgreSQL `CURRENT_TIMESTAMP(3)`.

| Claim / Listing State | Retention & Erasure Rule |
| --- | --- |
| `PENDING` on `ACTIVE FOUND` | `proofExpiresAt = createdAt + 30 days`. Immediate access denial when `proofExpiresAt <= dbNow`. |
| `APPROVED` on `ACTIVE FOUND` | `proofExpiresAt = decidedAt + 7 days`. Allows handover verification; erased earlier if listing closes. |
| `REJECTED` (manual or competing) | `proofExpiresAt = decidedAt + 7 days`. Preserved briefly for claimant review, then eligible for Phase D erasure. |
| `RESOLVED` or `REMOVED` listing (owner or admin moderation) | **Immediate erasure** inside the closure `Serializable` transaction: null `proof`, `encryptedProof`, `proofEncryptionIv`, `proofEncryptionTag`, set `proofErasedAt = GREATEST(CURRENT_TIMESTAMP(3), "createdAt")`. |
| Legacy claims with `decidedAt = NULL` | Never fabricate `decidedAt`. If listing is `RESOLVED`/`REMOVED`, erase immediately. If `ACTIVE`, set `proofExpiresAt = GREATEST(createdAt + 30 days, dbNow + 7 days)` so legacy rows get a bounded grace window before Phase D cleanup. |
| Expired `PENDING` evidence (`proofExpiresAt <= dbNow`) | Access denied immediately (`EXPIRED`). **`decideOwnershipClaim()` MUST block `APPROVED` (`409`)** so claims cannot be approved silently without reviewable evidence (`REJECTED` remains allowed). |
| Disputes / exceptional retention | Not in MVP. Future dispute holds would require an explicit `legalHoldUntil` column blocking automated cleanup. |

**Access denial vs Physical erasure vs Backups:**
1. *Access denial* is immediate at `proofExpiresAt <= dbNow` or `proofErasedAt IS NOT NULL`.
2. *Physical erasure* nulls all payload columns and sets `proofErasedAt` (immediate on listing closure; Phase D scheduled `SKIP LOCKED` batches for expired rows).
3. *Backups:* Application-level erasure does **not** remove historical ciphertext from PostgreSQL/Neon snapshots until backup retention expires.

---

## 7. Authorization Matrix & API / UI Compatibility

| Operation | Anonymous | Claimant | Finder | Other User | `ADMIN` (non-participant) |
| --- | --- | --- | --- | --- | --- |
| Submit claim (`POST /api/lost-found/[id]/claims`) | Deny (`401`) | Allow (non-owner, `ACTIVE FOUND`) | Deny (`400` self-claim) | Allow | Same as User |
| Claim summaries / notifications / public `/lost-found` | No proof | No proof | No proof | No proof | No proof |
| Retrieve claim detail (`GET /api/claims/[id]`) | Deny (`401`) | Allow (active/unexpired proof) | Allow (active/unexpired proof) | Deny (`403`) | **Deny (`403`)** |

### API & UI States (`ClaimReview` & `GET /api/claims/[id]`)
`ClaimDetailDTO` adds `proofState: "AVAILABLE" | "EXPIRED" | "ERASED" | "LEGACY_UNAVAILABLE"` and nullable `proof: string | null` (preserving non-null `string` when `proofState === "AVAILABLE"`):
- `AVAILABLE`: Decrypted plaintext shown in `ClaimReview` memory only.
- `EXPIRED`: `"Ownership evidence expired and is no longer available."` (`Approve` disabled).
- `ERASED`: `"Ownership evidence was permanently erased after post closure or retention expiry."`
- `LEGACY_UNAVAILABLE`: `"Ownership evidence is unavailable for this historical claim."`
- **Temporary decryption failure (`500`/`503`):** Sanitized UI message (`"Ownership evidence is temporarily unavailable. Please try again later."`) with zero cryptographic error details.

---

## 8. Transaction, Concurrency & Key Management

- **Lock order:** Preserve `listings` (`FOR UPDATE OF l`) -> `claims` (`FOR UPDATE OF c`) -> `claim_disclosures` across `decideOwnershipClaim`, `markLostFoundPostResolved`, `removeOwnedLostFoundPost`, and `adminRemoveListing`.
- **Phase D cleanup (`cleanupExpiredClaimProofs`):** Uses `FOR UPDATE SKIP LOCKED` on expired rows (`WHERE "proofErasedAt" IS NULL AND "proofExpiresAt" <= CURRENT_TIMESTAMP(3)`), updating only payload/erasure columns (never `listingId` or `status`), avoiding lock-order inversion.
- **Production KMS & backups:** Provision `CLAIM_PROOF_KEYS` via managed KMS/secrets manager with least-privilege access, separate purpose from disclosure keys, versioned rotation, and documented recovery drills. **Never delete old key versions** while active ciphertext or retained backups still require them. Rotate any credentials/keys previously exposed in local/shared environments before production launch.

---

## 9. Phased Implementation Plan (C2–C4)

- **C2 — Local schema, encryption & service implementation:** Add `src/lib/claim-proof-crypto.ts`, C2 Prisma schema & additive migration, encrypt-on-write + dual-read in `claims.ts`, immediate closure erasure in `lost-found.ts` and `moderation.ts`, expiry guard on `APPROVED`, `proofState` UI handling in `ClaimReview.tsx`, and mocked unit tests.
- **C3 — Disposable Neon migration, backfill & verification:** Apply C2 migration to `dev-phase-d4-disclosures`, run bounded resumable backfill + decryption verification, and execute live PostgreSQL concurrency/trigger/rollback tests.
- **C4 — Plaintext erasure & final storage enforcement:** Erase any remaining legacy `proof` values, apply final `"proof" IS NULL` constraint, and schedule column drop separately. *(Note: On a confirmed empty test database with 0 claims, C2/C3/C4 DDL could be rehearsed sequentially in one disposable session, but production MUST retain the staged C2 -> C3 -> C4 rollout.)*

---

## 10. Testing Requirements, Production Blockers & Approval Gates

- **Testing (C2/C3):** AES-256-GCM round-trip, AAD substitution rejection across `khoj-claim-proof-v1` / `khoj-claim-disclosure-v1` / `khoj-contact-disclosure-v1`, missing/malformed key fail-closed, `ADMIN` `403` isolation, `EXPIRED` approval block (`409`), immediate closure erasure, backfill idempotency & decryption check, and live Neon `Serializable` races.
- **Production blockers:** Completion of C2–C4, managed KMS provisioning & rotation drills, backup retention/legal sign-off, Phase D scheduled cleanup, and Phase E live QA.
- **Decisions requiring approval before C2:**
  1. Confirm `PENDING` 30-day and terminal 7-day proof retention windows.
  2. Confirm immediate proof erasure on `RESOLVED` / `REMOVED` (no MVP dispute hold).
  3. Confirm blocking `APPROVED` (`409`) when `PENDING` evidence has expired.
  4. Confirm grace window (`GREATEST(createdAt + 30d, dbNow + 7d)`) for legacy terminal claims with `decidedAt = NULL` on `ACTIVE` posts.

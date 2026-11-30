# Claim disclosure architecture (Day 6 Phases D2A–D2B)

## Status and decision

The D2A design was approved and implemented locally in D2B. `ClaimDisclosure`, nullable `Claim.decidedAt`, migration `20261129210000_add_claim_disclosures`, the separate claim cryptographic module, services, API, cleanup service, and UI now exist. D2C applied the migration only to the verified disposable Neon branch `dev-phase-d4-disclosures`; production and the original development branch remain untouched. Production activation and live concurrency guarantees remain blocked by [CLAIM_DISCLOSURE_SECURITY.md](CLAIM_DISCLOSURE_SECURITY.md).

The recommended MVP is a dedicated one-to-one `ClaimDisclosure` owned by an approved ownership claim. It must not reuse `ContactDisclosure`, because that model and its PostgreSQL triggers intentionally enforce an accepted marketplace `ContactRequest` on a `SALE` listing. Reusing the table would weaken both domains' authorization invariants.

The finder may optionally share one manually entered PHONE, WHATSAPP, or EMAIL value after approving a claim. Sharing is not part of approval and is never required to approve a claim. One disclosure is valid for at most seven days, can be revealed only by the finder and approved claimant while the FOUND post remains ACTIVE, and is terminal after revocation or expiry cleanup. Renewal is deferred: a future renewal should create a new auditable consent event rather than overwrite this record.

## Existing architecture and reusable boundaries

- `ContactChannel` already contains `PHONE`, `WHATSAPP`, and `EMAIL` and is suitable for both domains.
- Marketplace `ContactDisclosure` provides a useful structural pattern: nullable encrypted payload columns, a positive key version, 12-byte AES-GCM IV, 16-byte tag, payload-erasure checks, a unique parent identifier, and parent-state triggers.
- `contact-disclosure-crypto.ts` provides appropriate primitives and strict configuration behavior, but its request-specific context and key configuration must not be imported as if claims were contact requests.
- The claim service already uses participant-only summary DTOs, an intentional detail fetch for proof, strict reporter-only decisions, persistent rate limits, and Serializable mutations.
- `ClaimSession`, abort controllers, generation checks, and in-memory-only reveal behavior in the marketplace `ContactDisclosurePanel` are reusable UI patterns.
- Claim approval currently leaves the FOUND listing ACTIVE. Resolution or removal is the physical-handoff boundary and must invalidate recovery disclosure access.
- Current limitations remain material: `Claim.proof` is plaintext at rest, `Claim.decidedAt` does not exist, and at-most-one APPROVED claim is enforced by application transactions but not a database unique index.

## Implemented Prisma model

The implemented schema is:

```prisma
model Claim {
  id         String      @id @default(cuid())
  listingId  String
  listing    Listing     @relation(fields: [listingId], references: [id], onDelete: Cascade)
  claimantId String
  claimant   User        @relation(fields: [claimantId], references: [id], onDelete: Cascade)
  proof      String      @db.Text
  status     ClaimStatus @default(PENDING)
  decidedAt  DateTime?
  createdAt  DateTime    @default(now())
  updatedAt  DateTime    @updatedAt

  disclosure ClaimDisclosure?

  @@unique([listingId, claimantId])
  @@index([listingId])
  @@index([claimantId])
  @@index([status])
  @@map("claims")
}

model ClaimDisclosure {
  id                   String         @id @default(cuid())
  claimId              String         @unique
  claim                Claim          @relation(fields: [claimId], references: [id], onDelete: Cascade)
  channel              ContactChannel
  encryptedValue       Bytes?
  encryptionIv         Bytes?
  encryptionTag        Bytes?
  encryptionKeyVersion Int
  consentedAt          DateTime
  expiresAt            DateTime
  revokedAt            DateTime?
  createdAt            DateTime       @default(now())
  updatedAt            DateTime       @updatedAt

  @@index([revokedAt])
  @@index([expiresAt])
  @@map("claim_disclosures")
}
```

`decidedAt` should be included in the same additive migration. It remains nullable for legacy rows and is set only for future APPROVED/REJECTED transitions; no historical timestamp is fabricated. The partial unique index allowing one APPROVED claim per listing should also be included, subject to a production preflight proving no current duplicates. Prisma cannot fully express that partial index, so it remains migration SQL plus documented schema ownership.

The one-to-one disclosure is intentionally permanent as a consent-history record. Cascading deletion follows the existing claim/listing/account deletion chain. Revocation erases ciphertext but retains channel and timestamps. `expiresAt` is server-generated and must be later than `consentedAt` and no later than seven days after it.

## Implemented review-only migration

The complete unapplied migration is `prisma/migrations/20261129210000_add_claim_disclosures/migration.sql`. It includes the following core DDL plus the reviewed preflight and triggers:

```sql
ALTER TABLE "claims"
  ADD COLUMN "decidedAt" TIMESTAMP(3);

-- Preflight before creating this index:
-- SELECT "listingId", count(*) FROM "claims"
-- WHERE "status" = 'APPROVED'
-- GROUP BY "listingId" HAVING count(*) > 1;
CREATE UNIQUE INDEX "claims_one_approved_per_listing_idx"
  ON "claims" ("listingId")
  WHERE "status" = 'APPROVED'::"ClaimStatus";

CREATE TABLE "claim_disclosures" (
  "id" TEXT NOT NULL,
  "claimId" TEXT NOT NULL,
  "channel" "ContactChannel" NOT NULL,
  "encryptedValue" BYTEA,
  "encryptionIv" BYTEA,
  "encryptionTag" BYTEA,
  "encryptionKeyVersion" INTEGER NOT NULL,
  "consentedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "claim_disclosures_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "claim_disclosures_key_version_check"
    CHECK ("encryptionKeyVersion" > 0),
  CONSTRAINT "claim_disclosures_expiry_check"
    CHECK (
      "expiresAt" > "consentedAt"
      AND "expiresAt" <= "consentedAt" + INTERVAL '7 days'
    ),
  CONSTRAINT "claim_disclosures_payload_state_check"
    CHECK (
      (
        "revokedAt" IS NULL
        AND "encryptedValue" IS NOT NULL
        AND octet_length("encryptedValue") > 0
        AND "encryptionIv" IS NOT NULL
        AND octet_length("encryptionIv") = 12
        AND "encryptionTag" IS NOT NULL
        AND octet_length("encryptionTag") = 16
      )
      OR
      (
        "revokedAt" IS NOT NULL
        AND "encryptedValue" IS NULL
        AND "encryptionIv" IS NULL
        AND "encryptionTag" IS NULL
      )
    ),
  CONSTRAINT "claim_disclosures_revocation_time_check"
    CHECK ("revokedAt" IS NULL OR "revokedAt" >= "consentedAt")
);

CREATE UNIQUE INDEX "claim_disclosures_claimId_key"
  ON "claim_disclosures" ("claimId");
CREATE INDEX "claim_disclosures_revokedAt_idx"
  ON "claim_disclosures" ("revokedAt");
CREATE INDEX "claim_disclosures_active_expiry_idx"
  ON "claim_disclosures" ("expiresAt")
  WHERE "revokedAt" IS NULL;

ALTER TABLE "claim_disclosures"
  ADD CONSTRAINT "claim_disclosures_claimId_fkey"
  FOREIGN KEY ("claimId") REFERENCES "claims" ("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
```

The final reviewed migration should add defense-in-depth trigger functions with consistent lock order:

1. Before disclosure insert or parent change, lock the listing, then claim; require `Listing.type = FOUND`, `Listing.status = ACTIVE`, and `Claim.status = APPROVED`.
2. Prevent a claim with disclosure history from changing away from APPROVED. Current terminal claim semantics already prohibit this in the application.
3. On `ACTIVE -> RESOLVED|REMOVED` for a FOUND listing, invalidate all non-revoked claim disclosures in the same database transaction, set `revokedAt = GREATEST(statement_timestamp(), consentedAt)`, and null all three payload columns.

The final trigger SQL must be tested for lock ordering and deadlocks on disposable PostgreSQL. Triggers are defense in depth, not a substitute for least-privilege database roles or Serializable service transactions. A PostgreSQL CHECK must not use `now()` to express “not expired”; time passes without updating a row. Current-time expiry is an access-query rule.

## Authorization matrix

| Operation | Finder / listing owner | Approved claimant | Rejected or competing claimant | Unrelated user | Preconditions |
| --- | --- | --- | --- | --- | --- |
| Approve claim | Allow | Deny | Deny | Deny | PENDING claim; ACTIVE FOUND listing |
| Create disclosure | Allow | Deny | Deny | Deny | APPROVED claim; ACTIVE FOUND listing; no history; explicit consent |
| Read safe metadata | Allow | Allow | Deny | Deny | Participant-bound claim |
| Reveal plaintext | Allow | Allow | Deny | Deny | Disclosure active, unexpired, post ACTIVE |
| Revoke | Allow | Deny | Deny | Deny | Disclosure exists; idempotent terminal action |
| Renew/reactivate | Deny in MVP | Deny | Deny | Deny | Future design requires a new consent event |

Login `User.email` must never be selected, prefilled, copied, or inferred. A literal unchecked `consent: true` and a manually entered channel-specific value are required. The claimant does not need a second consent merely to receive finder-provided contact information: reveal is an intentional claimant action and no claimant data is disclosed. If bidirectional sharing is later introduced, the claimant needs a separate disclosure and separate consent record.

For authenticated nonparticipants, prefer the existing sanitized `403` behavior for consistency; unknown identifiers remain `404`. Responses must not reveal whether a third party's disclosure exists. Public listings, ordinary claim lists, dashboard counts, notifications, logs, traces, analytics, and error reporting receive neither plaintext nor ciphertext.

## Lifecycle

1. **Approval without sharing:** valid and complete. The claim is APPROVED and no disclosure exists.
2. **Sharing after approval:** the finder opens a separate dialog, enters a value, checks an initially unchecked consent box, and submits. The server chooses `consentedAt` and `expiresAt = consentedAt + 7 days` using the database transaction clock.
3. **Available:** participants see safe metadata only. Plaintext is fetched solely after an explicit Reveal action.
4. **Existing disclosure:** a second POST returns `409 DISCLOSURE_ALREADY_EXISTS`; it never overwrites contact data or resets expiry. After an ambiguous POST, the client performs one metadata read and reports authoritative state without blindly retrying.
5. **Expired:** retrieval is denied immediately when database time is at or past `expiresAt`, even if cleanup has not yet erased ciphertext. UI state is EXPIRED.
6. **Revoked:** finder DELETE atomically writes a monotonic `revokedAt` and nulls ciphertext, IV, and tag. Repeated DELETE returns the same terminal metadata and does not fail.
7. **Resolved or removed:** the listing transition and disclosure invalidation/erasure are one transaction. Both participants lose future access. Previously copied information cannot be remotely erased.
8. **No reactivation:** revoked or expired history cannot be updated back to active. A new share/renewal is outside this MVP and would require a new explicit consent event and preferably a history-capable model.

External status derivation should use this precedence: listing RESOLVED/REMOVED -> CLOSED; `expiresAt <= databaseNow` -> EXPIRED; `revokedAt != null` -> REVOKED; otherwise AVAILABLE. Expiry remains distinguishable even after cleanup sets `revokedAt`, because `expiresAt` is authoritative. If operations require an exact invalidation cause, add a future enum rather than infer it.

## Cryptographic design

Use Node's standard AES-256-GCM implementation only:

- a new random 12-byte IV for every encryption;
- a 16-byte authentication tag;
- strict 32-byte versioned-key configuration;
- fail-closed parsing, unknown-version handling, malformed-ciphertext handling, and authentication failure;
- plaintext held transiently in server and component memory only.

Authenticated additional data is a control-character-free, length-unambiguous encoding of:

```text
khoj-claim-disclosure-v1
claimId
channel
finderId
claimantId
```

Using `khoj-claim-disclosure-v1` instead of `khoj-contact-disclosure-v1` prevents cross-domain ciphertext substitution even if an operational mistake temporarily uses the same key material. The implementation may extract a small, tested internal AES-GCM envelope helper, but claim and marketplace context builders must remain different types and modules.

Production should use a distinct KMS key purpose/alias and least-privilege policy for claim disclosures. Separate purpose limits blast radius, permits independent rotation and audit, and prevents a marketplace service role from decrypting recovery data. Environment key rings such as `CLAIM_DISCLOSURE_KEYS` and `CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION` are acceptable only for local/test parity; production requires managed KMS or an approved secrets manager. If one KMS root is used, use independently authorized envelope-encryption contexts/data keys.

Rotation retains every version required by active rows and retained backups, changes the active version for new writes, re-encrypts active rows through an audited job if needed, proves restore/decrypt behavior, and retires a version only after no row or backup depends on it. Key loss makes ciphertext unrecoverable; compromise requires rotation, access review, re-encryption where possible, and incident response. Keys, plaintext, ciphertext, IVs, and tags must not be logged.

## API proposal

All three handlers require `requireUser()`, viewer/session binding consistent with claim routes, `Cache-Control: no-store`, and sanitized error handling.

### `POST /api/claims/[id]/contact-disclosure`

Finder-only strict body:

```json
{
  "channel": "WHATSAPP",
  "value": "+919876543210",
  "consent": true
}
```

PHONE and WHATSAPP require canonical E.164 (`+` plus 8–15 digits, first digit nonzero). EMAIL is trimmed, at most 254 characters, contains no controls, and passes the existing email validator. No client timestamp, finder ID, claimant ID, claim status, key version, or expiry is accepted. Return `201` with metadata only:

```json
{
  "contactDisclosure": {
    "status": "AVAILABLE",
    "channel": "WHATSAPP",
    "consentedAt": "...",
    "expiresAt": "...",
    "revokedAt": null,
    "canReveal": true
  }
}
```

Use a Serializable transaction and the shared lock order. Expected failures: `400` invalid input/consent, `401`, `403`, `404`, `409` wrong lifecycle/existing history/concurrent conflict, `429`, and sanitized `500`. Do not automatically retry an ambiguous POST.

### `GET /api/claims/[id]/contact-disclosure`

Finder or approved claimant only. This is the only endpoint returning plaintext:

```json
{
  "contactDisclosure": {
    "channel": "WHATSAPP",
    "value": "+919876543210",
    "href": "https://wa.me/919876543210",
    "consentedAt": "...",
    "expiresAt": "..."
  }
}
```

Revalidate the decrypted value before constructing `tel:+...`, `https://wa.me/<digits>`, or encoded `mailto:` links. Apply a separate persistent namespace such as `claim:disclosure:reveal:user:<id>`; start with the proven 60 reveals/hour/user ceiling and tune from telemetry that contains no contact values. Check expiry with database time inside the same transaction used to lock/read the row. Return sanitized `410` for revoked, expired, or closed access, without disclosing payload details.

### `DELETE /api/claims/[id]/contact-disclosure`

Finder-only and idempotent. It locks the listing, claim, and disclosure, erases payload columns, writes a monotonic revocation timestamp, and returns metadata only. An ambiguous DELETE is recovered by one metadata/claim read; no blind mutation retry is needed.

Participant-only claim summaries may include safe derived metadata (`status`, `channel`, `consentedAt`, `expiresAt`, `revokedAt`) to render the panel without revealing plaintext. Ciphertext columns must never enter an ordinary DTO projection. A dedicated metadata read is also valid, but the reveal GET must not be called during initial render.

## UI integration

Add a reusable `ClaimDisclosurePanel` to APPROVED claim cards/detail, following dark V2 styles and the existing accessible dialog primitives.

Finder flow:

- Show Share Contact only for an APPROVED claim on an ACTIVE FOUND post with no disclosure history.
- Open a dialog with channel selector, blank value, privacy explanation, seven-day expiry, and an unchecked consent checkbox.
- Changing channel or value clears consent. Confirmation is disabled until strict validation succeeds.
- Explain that sharing is optional, login email is not used, access can be revoked, expiry is automatic, and information already copied cannot be erased remotely.
- After creation show channel, consent/expiry time, Reveal/Hide, and Revoke. Revocation uses a second confirmation dialog.

Approved claimant flow:

- Show metadata and expiry without auto-revealing.
- Reveal only on user action; then offer Copy, Hide, and the validated channel-specific link.
- Show explicit EXPIRED, REVOKED, and CLOSED states with no reveal action.

Plaintext stays in component memory only. It is cleared on Hide, dialog close, confirmed revocation, expiry/lifecycle-key change, session/account change, and unmount. Abort in-flight requests and use a monotonically increasing generation token so stale responses cannot restore cleared data. Never store plaintext in local/session storage, URLs, server-component props, analytics, or logs. `ClaimSession` remains the account boundary; a session-ID key remount clears state during account changes.

## Expiry, cleanup, and retention

Access denial and physical deletion are distinct:

- Every reveal query denies access at `expiresAt <= CURRENT_TIMESTAMP`, so cleanup delay cannot extend access.
- Finder revocation and listing closure erase payload synchronously in the user transaction.
- Expired rows require a scheduled cleanup transaction that selects bounded batches of `revokedAt IS NULL AND expiresAt <= CURRENT_TIMESTAMP FOR UPDATE SKIP LOCKED`, sets `revokedAt = GREATEST(statement_timestamp(), consentedAt)`, and nulls all payload columns.

Vercel processes are not continuous. Use either an approved Neon/PostgreSQL scheduler or Vercel Cron calling an authenticated internal cleanup route. The latter must require a rotated high-entropy secret, accept only the scheduler's method, use no-store responses, process bounded idempotent batches, emit counts only, and never log row payloads. At-least-once execution is safe; monitoring must alert on cleanup lag. A scheduler outage delays ciphertext deletion but not access denial.

Consent metadata can remain for security/audit under an approved retention period; payload is erased on invalidation. Backups may retain historical ciphertext until backup expiry, must remain access-controlled, and require the corresponding old key versions. Backup retention and legal/privacy policy need explicit approval.

## Ownership evidence protection

`Claim.proof` is higher-sensitivity ownership evidence and should be application-encrypted before production. Authorization and selective DTOs reduce exposure but do not protect database snapshots, privileged SQL access, or accidental exports.

Implement proof protection in a separate migration and rollout from claim disclosure. Recommended staged design:

1. Add nullable `encryptedProof`, `proofIv`, `proofTag`, `proofKeyVersion`, and `proofErasedAt` fields while retaining legacy `proof` temporarily.
2. Write only encrypted proof for new claims, using a distinct `khoj-claim-proof-v1` AAD context bound to claim, listing, claimant, and finder. During the compatibility window, use an explicit dual-read path, never dual-write plaintext.
3. Backfill legacy proof in small audited batches, verify counts/decryptability, and then null/erase the plaintext column through an approved follow-up migration. A future migration may make encrypted fields required for non-redacted claims and finally drop plaintext.
4. Keep proof available only to the claimant and finder via the intentional no-store detail endpoint. Keep it out of summaries, mutations, notifications, logs, traces, support tooling, and analytics.
5. Redact payload after the approved retention window while retaining minimal claim-state metadata. A practical starting policy is 30 days after rejection or listing RESOLVED/REMOVED. Pending ACTIVE claims must remain reviewable; any maximum age for an indefinitely active post needs a product decision rather than silent erasure. Approved proof should be erased 30 days after closure. Backups age out under the separately approved backup schedule.

Proof encryption should block production deployment if real ownership evidence will be collected. It needs a separate migration because its staged legacy backfill, rollback, and retention semantics are materially different from the additive disclosure table. Existing proof semantics must not change silently.

## Transaction and concurrency strategy

All claim/disclosure/lifecycle mutations use Serializable transactions and one lock order: **listing -> claim -> disclosure**. Where Prisma cannot issue the required row lock declaratively, use reviewed parameterized `$queryRaw` statements. Database time, not application-instance time, sets consent, expiry, and revocation timestamps.

| Race | Required outcome |
| --- | --- |
| Approval vs create | Create locks/rechecks and succeeds only after APPROVED is committed; otherwise `409`. |
| Create vs resolve/remove | Listing lock serializes both; either create commits first and closure immediately erases it, or closure wins and create fails. |
| Concurrent creates | Unique `claimId`, row locks, and Serializable conflict allow one; others become sanitized `409`. |
| Reveal vs revoke | Shared/update locking defines a linearization point. If reveal locks first it may return once; after revoke commits no later reveal succeeds. UI copy explains prior copies. |
| Expiry vs reveal | Database `CURRENT_TIMESTAMP` inside the locked read decides; application clock skew is irrelevant. |
| Duplicate revoke | First erases; later calls return the same terminal state. |
| Multiple approvals | Partial unique index is authoritative; service transaction still supplies useful errors and rejects competing PENDING claims. |
| Direct SQL | Constraints, parent/lifecycle triggers, restricted roles, and audited migration access provide defense in depth. |

The existing application checks are not proof of PostgreSQL SSI or trigger behavior because unit tests mock Prisma. Before production, a disposable Neon branch must test simultaneous approvals, approve/create, create/resolve, create/remove, duplicate create, reveal/revoke, expiry boundary, duplicate revoke, trigger/direct-SQL attempts, rollback after encryption/insert failure, lock timeouts/deadlocks, clock skew, key rotation, missing-key failure, and cleanup `SKIP LOCKED` batches. It must also inspect HTML/RSC/API/log/trace output for both a distinctive plaintext and ciphertext marker.

## Migration, deployment, and rollback

Legacy PENDING, APPROVED, and REJECTED claims remain valid. Existing APPROVED claims have no disclosure and remain undisclosed. `decidedAt` remains null for all historical terminal rows. No consent, decision time, or expiry is backfilled. The unique-index preflight must report zero duplicate approved listings; any duplicate requires a human-reviewed data repair before migration.

Safe order:

1. Approve this design, key custody, expiry, cleanup, proof-protection, and retention decisions.
2. Provision a separate managed claim-disclosure key purpose and test recovery without exposing key material.
3. Snapshot/branch the database and run legacy duplicate/data-shape preflights.
4. Generate and manually review the additive migration; rehearse it on a disposable Neon branch using the unpooled direct connection.
5. Run constraints, triggers, rollback, key rotation, cleanup, and concurrency tests.
6. Deploy the additive schema before application code. Old code ignores the new table and nullable column. Keep any mixed-version interval short because old code will not set `decidedAt` or revoke claim disclosures on post closure.
7. Deploy backend creation/reveal/revoke and closure invalidation, then UI. Keep feature exposure disabled until keys, cleanup, and monitoring are healthy.
8. Run two-account security/accessibility QA with disposable values; do not send messages.

Application rollback is normally safe because the schema is additive, but rolling back to code that does not invalidate disclosures on RESOLVED/REMOVED is unsafe while active rows exist. Before such a rollback, disable sharing and run an audited invalidation sweep. Dropping the table destroys consent history and encrypted values and is not a normal rollback; prefer a forward fix. Never retire a key version still needed by active rows or backups.

The existing Day 5 migration is not to be edited. Its `ContactChannel` type is a dependency, and its trigger/clock-skew limitations remain independently tracked. Claim triggers need unique names and must not alter marketplace behavior.

## Test requirements

Automated coverage must include validators, AAD tamper/cross-domain rejection, missing/malformed keys, DTO projection isolation, every authorization-matrix cell, legacy approved/no-disclosure behavior, expiry boundaries, safe links, idempotent revocation, ciphertext erasure, listing closure, ambiguous-response recovery, account switching, stale-response suppression, no automatic reveal, and route no-store headers. Existing marketplace disclosure tests must remain unchanged and passing.

Live tests must cover the PostgreSQL scenarios above, migration deploy/rollback rehearsal, real key-provider rotation/restore, cleanup authentication/lag, proxy-aware rate limits, and manual keyboard/focus/clipboard/link behavior. Deferred tests must not be marked passed based on mocks.

## Phase D2B implementation plan

1. Obtain approval for the decisions listed below and create a reviewed migration draft without applying it.
2. Add `Claim.decidedAt`, `ClaimDisclosure`, constraints, the approved partial index, and claim/listing integrity triggers; update Prisma relations and generate the client.
3. Add strict claim-disclosure validators and safe metadata/reveal DTO types.
4. Extract or add a server-only tested AES-GCM envelope primitive; add claim-specific context, key purpose, and `khoj-claim-disclosure-v1` AAD without changing marketplace authorization.
5. Add persistent claim-disclosure reveal rate limiting under a distinct key namespace.
6. Implement Serializable create, reveal, revoke, and closure-invalidation services with the documented locks, database timestamps, payload erasure, safe link construction, and sanitized errors.
7. Add the three no-store routes and ambiguous-mutation recovery helpers. Keep ordinary projections proof-, plaintext-, and ciphertext-free.
8. Add `ClaimDisclosurePanel` to approved claim views with session isolation, abort/generation guards, accessible consent/revocation dialogs, and no browser persistence.
9. Add automated regression coverage, including unchanged marketplace disclosure behavior, then run Prisma validation, TypeScript, lint, all tests, both supported builds, and `git diff --check`.
10. Rehearse the migration and required race tests on a disposable Neon branch only after separate approval. Update security, handoff, and QA documentation with actual—not inferred—results.

Ownership-proof encryption is a separate security workstream/migration and should be completed before production activation, not silently folded into the disclosure migration.

## Decisions requiring explicit approval

1. Dedicated `ClaimDisclosure` and reuse of only the `ContactChannel` enum.
2. Fixed server-controlled seven-day lifetime and one-shot, nonrenewable MVP behavior.
3. Separate production KMS key purpose/policy for claim disclosures.
4. Inclusion of nullable `Claim.decidedAt` and the partial one-APPROVED-per-listing index in the additive migration.
5. Database-triggered invalidation on RESOLVED/REMOVED and the proposed lock order.
6. Cleanup executor: approved Neon/PostgreSQL scheduler or authenticated Vercel Cron, plus acceptable cleanup-lag alerting.
7. Consent metadata, backup, and key-retention periods.
8. Proof encryption as a separate preproduction migration and the proposed 30-day post-terminal/closure redaction baseline.
9. Whether a future renewal is allowed; the MVP recommendation is no reactivation and a new consent-history record for any future renewal.

## D2B verification outcome

The approved decisions above are implemented locally. Placeholder-only verification passed Prisma generation/validation, TypeScript, ESLint, 310 tests across 28 files, and Webpack production route/page generation (34/34). Turbopack remained blocked by the execution sandbox when its CSS worker attempted to bind a port; the exact failure is recorded in [CLAIM_DISCLOSURE_SECURITY.md](CLAIM_DISCLOSURE_SECURITY.md). The migration is catalog-verified on the disposable Neon branch. Write-based PostgreSQL race, rollback, trigger-behavior, and cleanup tests remain deferred and must not be inferred from catalog or mocked-test results.

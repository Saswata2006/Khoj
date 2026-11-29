# Khoj Contact Disclosure Security

## Scope and Status

Day 5 Phases A–E3 implement the complete local backend and frontend for privacy-first contact requests, seller-consented AES-256-GCM contact disclosure, revocation, and derived in-app notifications.

Migration `prisma/migrations/20261128210000_add_contact_disclosures/migration.sql` has been applied and verified on the isolated disposable Neon testing branch (`dev-phase-d4-disclosures`). Production database activation remains blocked until managed key storage, rotation, recovery, live PostgreSQL concurrency/rollback verification, and two-account browser QA are completed.

## Schema and Migration

`ContactRequest.decidedAt` is nullable so existing terminal requests and staged old application versions remain compatible. No historical decision timestamp is fabricated. `ContactDisclosure` is one-to-one with a request and stores channel, AES-GCM ciphertext metadata, consent time, and optional revocation time. The existing `(listingId, requesterId)` uniqueness constraint remains unchanged.

Migration: `prisma/migrations/20261128210000_add_contact_disclosures/migration.sql`.

Database checks enforce a positive key version, 12-byte IV, 16-byte authentication tag, nonempty ciphertext for active disclosures, complete ciphertext erasure for revoked disclosures, and `revokedAt >= consentedAt`. A disclosure trigger locks and verifies the parent is ACCEPTED. A parent trigger prevents ordinary sequential/direct changes of a request with disclosure history away from ACCEPTED.

Intentional integrity limitations: ACCEPTED does not imply that a disclosure exists; this is necessary for legacy accepted rows and staged compatibility. The cross-table triggers are defense in depth, not a formal guarantee against every arbitrary concurrent direct-SQL schedule under READ COMMITTED isolation. Production must restrict direct table writes, retain Serializable application transactions, and pass live race tests. Application validation and the atomic service transaction enforce disclosure creation for all new acceptances.

## Encryption and Key Configuration

The server-only module uses Node.js AES-256-GCM with a fresh random 12-byte IV and 16-byte tag. Authenticated additional data binds:

- protocol version;
- request ID;
- channel;
- buyer ID;
- seller ID.

This prevents ciphertext substitution across requests, channels, or participants.

Local/test configuration only:

```dotenv
CONTACT_DISCLOSURE_KEYS="1:<base64-encoded-32-byte-key>,2:<base64-encoded-32-byte-key>"
CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION="2"
```

Generate a development key without committing it:

```bash
openssl rand -base64 32
```

Keys must decode to exactly 32 bytes. Missing, malformed, duplicate, unknown, or wrong-version keys fail closed. `BETTER_AUTH_SECRET` and `OTP_HASH_SECRET` are never reused. Plaintext and keys must never be logged.

## Production Key Management and Rotation

Environment keys are approved only for local development and automated tests. Production requires an approved managed KMS or secrets manager, access controls, audit logs, backup recovery, and a documented break-glass procedure.

Rotation procedure:

1. Add the new version while retaining every version needed for active ciphertext and backups.
2. Change `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION` so new rows use the new key.
3. Re-encrypt active rows through an audited offline job or introduce envelope encryption and re-wrap data keys.
4. Verify decryptability and backup recovery.
5. Retire an old key only after no retained row or backup depends on it.

Key loss makes disclosures unrecoverable. Key compromise requires immediate rotation, re-encryption, access review, and incident response.

## Consent and Revocation

Acceptance requires a manually entered PHONE, WHATSAPP, or EMAIL value and literal `consent: true`. Login `User.email` is never queried, copied, or prefilled. PHONE and WHATSAPP require canonical E.164. EMAIL is limited to 254 characters, valid syntax, and no control characters.

Revocation is terminal for the MVP. It erases ciphertext, IV, and tag while retaining channel, key version, consent time, and revocation time. Future retrieval is blocked. Previously copied information and historical backups cannot be remotely erased.

Legacy accepted requests without a disclosure remain undisclosed. D2 does not provide a legacy-sharing or replacement-sharing endpoint.

## API Contracts

### Decision

`PATCH /api/contact-requests/[id]`

```json
{
  "status": "ACCEPTED",
  "disclosure": {
    "channel": "WHATSAPP",
    "value": "+919876543210",
    "consent": true
  }
}
```

or:

```json
{ "status": "REJECTED" }
```

Acceptance is seller-only, PENDING-only, and ACTIVE-SALE-only. Request update and disclosure creation are atomic under Serializable isolation. Responses contain metadata only.

### Reveal

`GET /api/contact-requests/[id]/contact-disclosure`

- authenticated buyer or seller only;
- ACCEPTED and non-REMOVED only;
- active non-revoked disclosure only;
- per-user persistent rate limit;
- `Cache-Control: no-store`;
- returns `{ channel, value, href, consentedAt }`.

Safe links are `tel:+...`, `https://wa.me/<digits>`, and encoded `mailto:` links.

### Revoke

`DELETE /api/contact-requests/[id]/contact-disclosure`

Seller-only and idempotent. Sets `revokedAt`, erases encrypted payload fields, and returns metadata only.

## Listing Lifecycle

- ACTIVE + PENDING: accept with consent or reject.
- SOLD + PENDING: reject only.
- REMOVED + PENDING: no decision.
- SOLD + ACCEPTED: disclosure stays accessible until revoked.
- REMOVED + ACCEPTED: listing removal atomically revokes and erases active disclosures.

## Data Retention

The active database retains consent/revocation metadata for request audit and erases the encrypted payload on revocation. A production retention period is not yet approved. Backups may retain old ciphertext until backup expiration and must remain protected by retained key versions. Account/listing deletion cascades disclosure deletion through the request relationship.

## Migration and Rollback Precautions

Apply only after snapshotting a PostgreSQL/Neon branch. Use the unpooled `DIRECT_URL`, review SQL, inspect existing terminal rows, and run live constraint/concurrency tests. Do not backfill legacy consent or `decidedAt`.

### Safe Production Migration Order

1. Provision and verify production keys in an approved managed KMS or secrets manager (`CONTACT_DISCLOSURE_KEYS`, `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION`).
2. Take a verified database snapshot / point-in-time backup prior to schema mutation.
3. Run `npx prisma migrate deploy` using unpooled `DIRECT_URL` **before** rolling out the new application revision (so the new table and nullable `decidedAt` exist first).
4. Verify `/api/health` and run a smoke check on encrypted disclosure read/write behavior in staging.
5. Roll out the new application build. During any brief dual-version staging window, old app instances ignore `contact_disclosures` and `decidedAt` (though they could accept legacy requests without disclosures, so keep the rollout window short).
6. Run the live concurrency, revocation, and clock-skew tests documented below.

### Clock-Skew & Rollback Notes

- **Monotonic Revocation Timestamps:** PostgreSQL enforces `CHECK ("revokedAt" IS NULL OR "revokedAt" >= "consentedAt")`. `revokeContactDisclosure()` in `src/lib/services/contact-requests.ts` clamps `revokedAt` monotonically (`max(now, consentedAt)`), whereas bulk listing-removal revocation in `src/lib/services/listings.ts` still supplies `new Date()`. Keep server clocks NTP-synchronized and verify multi-instance behavior (or consider SQL `GREATEST(NOW(), "consentedAt")`) before production activation.
- **Application Rollback vs. Database Rollback:** Rolling back application code is non-destructive because older revisions ignore the additive table and nullable column. Dropping `contact_disclosures` destroys encrypted payloads and consent/revocation audit history; prefer forward fixes once live disclosures exist, and never destroy key versions still needed by retained rows or backups.

## Required Live Integration Tests

- Migration up/down rehearsal on disposable data.
- Trigger behavior under direct SQL and concurrent parent/disclosure changes.
- Simultaneous accept/reject and accept/remove races.
- Transaction rollback when disclosure insert fails after request update.
- Concurrent duplicate acceptance and revocation.
- Listing-removal ciphertext erasure.
- Persistent access rate limiting.
- Ciphertext/IV/tag length checks and revoked-payload check.
- Key rotation, old-key decryption, missing-key failure, and backup recovery.
- Verification that logs, traces, analytics, HTML, and RSC payloads contain no plaintext or ciphertext.

Automated tests mock Prisma concurrency boundaries; they do not prove PostgreSQL locking or rollback behavior.

## Production Activation Requirements

1. Approve managed KMS/secrets provider and least-privilege access policy.
2. Approve rotation, recovery, retention, backup-expiration, and incident-response procedures.
3. Apply and verify the migration on a disposable Neon branch.
4. Complete the required live integration tests.
5. Complete the manual two-account browser accessibility/security checklist below.
6. Review privacy copy and operational monitoring without sensitive-value capture.

## Phase D3 Frontend Implementation

- Seller acceptance now requires a manually selected channel, a blank-by-default contact input, channel-specific validation, and an explicit unchecked consent checkbox. Changing the channel or contact value resets consent. Authentication email is never read or prefilled.
- Acceptance sends the D2 disclosure payload exactly; rejection still sends only `{ "status": "REJECTED" }`. A successful-looking ACCEPTED response is not reported as confirmed unless metadata also reports `AVAILABLE` with `canRevealContact: true`.
- Ambiguous decision failures perform one read-only state recovery. They never retry the mutation. An opposite terminal status is shown as the actual outcome, and an accepted request without active disclosure metadata is shown as unconfirmed contact sharing.
- Dashboard cards and listing detail initially receive metadata only. Plaintext is fetched from the dedicated no-store endpoint only after `Reveal Contact` is pressed. Returned values and links are revalidated before any `tel:`, `https://wa.me/`, or `mailto:` action is rendered.
- Revealed values live only in component memory. They are removed on Hide, confirmed revocation, lifecycle-key changes, or component unmount. In-flight reveal requests are aborted and generation-checked so late responses cannot restore cleared plaintext. No local/session storage, URL parameter, analytics, or logging persistence was added.
- Sellers see channel, consent time, active status, optional reveal, and a permanent revocation dialog. Confirmed revocation clears plaintext, refreshes server state, and explains both active ciphertext erasure and the impossibility of remotely erasing previously copied data.
- The UI renders PENDING, REQUEST_REJECTED, AVAILABLE, REVOKED, and LEGACY_ACCEPTED_NO_CONSENT using the backend DTO states. SOLD listings retain existing active disclosure access; REMOVED listings never offer reveal.

Automated component and backend tests use SSR and mocked Prisma/fetch boundaries. They verify the absence of plaintext and automatic reveal calls in initial output, plus deterministic clock-skew clamping and crypto tampering rejection, but do not constitute live browser, PostgreSQL locking, focus-management, clipboard, or external-link testing.
The complete local automated suite passes 269 tests across 21 test files (re-verify exact test counts per CI output).

## Manual Two-Account Test Checklist

Use disposable buyer and seller accounts and non-sensitive test contact values on a development database only.

1. As the buyer, open an ACTIVE SALE listing owned by the seller and create one contact request. Confirm the listing page and Sent dashboard show PENDING with no contact value or reveal action.
2. As the seller, open Incoming requests. Confirm the acceptance dialog identifies the correct listing and buyer, starts with a blank contact input and unchecked consent, and never contains either account login email.
3. Try blank, malformed E.164, and malformed email values. Confirm acceptance remains disabled. Enter a valid value, check consent, then change the value and channel; confirm consent resets each time.
4. Accept with a disposable WhatsApp value. Confirm one PATCH is sent with the exact consent payload, success appears only after AVAILABLE metadata returns, and repeated clicks do not create a duplicate mutation.
5. Repeat on separate disposable requests for PHONE and EMAIL. Confirm the dashboard initially shows only channel and consent time and that page source/RSC payloads contain neither plaintext nor ciphertext.
6. As the buyer, press Reveal Contact intentionally. Verify the value appears only then, Copy works, Hide removes it, and the channel action uses exactly `https://wa.me/<digits>`, `tel:+...`, or encoded `mailto:` as appropriate.
7. Throttle or interrupt the reveal request, press Hide or navigate away, then allow the response to finish. Confirm no late response restores the value. Verify clear, bounded 429 retry feedback and sanitized server-error feedback.
8. Confirm a third account receives no metadata or plaintext from participant-only request/disclosure endpoints. Confirm the buyer cannot revoke.
9. As the seller, optionally reveal the shared value, then open Revoke Access. Verify keyboard focus containment, Escape/Cancel behavior, the permanent-revocation copy, and duplicate-submit protection. Confirm revocation clears any visible value.
10. As both participants, refresh. Confirm REVOKED is terminal, reveal is absent, and the endpoint no longer returns plaintext. Confirm previously copied information is explicitly described as not remotely erasable.
11. Confirm a legacy ACCEPTED request without disclosure renders LEGACY_ACCEPTED_NO_CONSENT and cannot reveal. Confirm a REJECTED request never reveals and cannot be resubmitted under the current unique constraint.
12. Confirm an active disclosure remains revealable after the listing becomes SOLD. On a separate case, remove the listing and confirm disclosure access is revoked, active ciphertext is erased, and no new contact action appears.
13. Exercise mobile and desktop layouts, keyboard-only interaction, visible focus, reduced-motion preference, screen-reader labels/status announcements, Back/Forward navigation, and refresh recovery.

Do not send real messages during this checklist. Opening an external channel action should use only disposable test destinations and may be stopped before sending.

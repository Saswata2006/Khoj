# Khoj — In-App Notifications & Derived Activity Feed

**Status:** Marketplace events and Day 6 claim events implemented locally on `feat/day-6-lost-and-found`
**Database Migration Applied:** None (`prisma/schema.prisma` unchanged in Phase E1)
**Feed Mode:** `DERIVED_ACTIVITY` (no persistent `notifications` table or unread state yet)

---

## 1. Architecture Overview

Phase E1 implements a privacy-first, lightweight activity feed derived from existing authorized `ContactRequest` and `ContactDisclosure` records:

- **Derived Events (`CONTACT_REQUEST_RECEIVED`, `CONTACT_REQUEST_ACCEPTED`, `CONTACT_REQUEST_DECLINED`, `CONTACT_DISCLOSURE_REVOKED`)** are synthesized server-side in `src/lib/services/notifications.ts`.
- **Pending Incoming Count (`pendingIncomingCount`)** matches `getContactRequestCounts(userId).incomingPending` (`status = PENDING`, `listing.type = SALE`, owned by viewer).
- **Important Behavioral Distinction:** Because Phase E1 adds zero new tables or `readAt` columns, the navbar badge strictly represents **pending incoming requests awaiting seller action**, NOT an "unread notification count". The UI labels this explicitly across tooltips, `aria-label`, dropdown headers, and `/dashboard/notifications`.

---

## 2. Timestamp Honesty & Deterministic Ordering

- `CONTACT_REQUEST_RECEIVED` uses exact `ContactRequest.createdAt`.
- `CONTACT_REQUEST_ACCEPTED` uses `ContactRequest.decidedAt ?? ContactDisclosure.consentedAt ?? null`. Legacy accepted rows created before `decidedAt` retain `occurredAt: null` and render `"Date unavailable"` rather than inventing timestamps.
- `CONTACT_DISCLOSURE_REVOKED` uses exact `ContactDisclosure.revokedAt` and emits alongside `CONTACT_REQUEST_ACCEPTED` so buyers see the full share-then-revoke sequence.
- `CONTACT_REQUEST_DECLINED` uses `ContactRequest.decidedAt ?? null`.
- Sorting places dated events newest-first (`occurredAt DESC`), followed deterministically by legacy undated events using internal tiebreakers and descending event IDs.

---

## 3. Privacy & Security Controls

- **Strict Server-Only Projection (`NOTIFICATION_CONTACT_REQUEST_SELECT`):** Never selects `User.email`, `Listing.location`, `User.hostelBlock`, `ContactDisclosure.encryptedValue`, `encryptionIv`, `encryptionTag`, or `encryptionKeyVersion`.
- **Minimal Payload:** Activity DTOs carry only event type, actor display name (`name`), listing title/status, safe request status metadata, timestamp, and safe relative deep link (`/dashboard/contact-requests?...`).
- **Strict API Guard (`GET /api/notifications`):**
  - Authenticated via `requireUser()` (`401` on guests).
  - Strict query validation via `listNotificationsQuerySchema.strict()` (`page` `1..1000`, `limit` `1..50`, `category` enum).
  - All API responses return `Cache-Control: no-store`.
- **Bounded History Scan & Pagination Limitation:** To avoid unbounded table scans on derived queries without a dedicated `notifications` table, `getUserNotifications()` caps each source query (`incoming` and `outgoing`) at `MAX_NOTIFICATION_SOURCE_ROWS = 250` rows ordered newest-first (`createdAt DESC` for incoming, `updatedAt DESC` for outgoing decisions). Pagination operates over that bounded recent window (`up to 250 incoming + 250 outgoing rows`). Users seeking older historical requests beyond that window can browse the full server-paginated tabs in `/dashboard/contact-requests`.
- **Cross-Account Client State Isolation:** `NotificationBell` tags cached feed/error state with `ownerUserId === userId` and drops visibility immediately if `userId` changes, while `Navbar` mounts `<NotificationBell key={user.id} ... />` so account changes unmount any prior user's bell state cleanly.
- **No Aggressive Polling:** `NotificationBell` loads once on mount, on dropdown open, and via the explicit Refresh button (no `setInterval` or WebSockets).

---

## 4. Extensibility for Day 6 & Day 7

Shared event registry metadata and domain types live in `src/lib/notifications/registry.ts`:

- **Day 6 (`LOST_AND_FOUND`):** Reserved types `LOST_FOUND_CLAIM_SUBMITTED`, `LOST_FOUND_CLAIM_APPROVED`, `LOST_FOUND_CLAIM_REJECTED`.
- **Day 7 (`MODERATION`):** Reserved types `LISTING_MODERATED`, `REPORT_RESOLVED`.

Future phases can add parallel bounded queries in `getUserNotifications()` and merge entries using the same `NotificationActivityItemDTO` interface and `NotificationFeedList` renderer.

---

## 5. Proposed Future Persistent `Notification` Migration (Unapplied — Review Only)

When Khoj moves beyond an MVP derived activity feed to support persistent per-notification read/unread state (`readAt`), background fan-out, and cross-module retention, an additive migration should be reviewed and approved before modifying `prisma/schema.prisma`:

```sql
-- Proposed additive migration ONLY (NOT APPLIED in Phase E1)
CREATE TYPE "NotificationType" AS ENUM (
  'CONTACT_REQUEST_RECEIVED',
  'CONTACT_REQUEST_ACCEPTED',
  'CONTACT_REQUEST_DECLINED',
  'CONTACT_DISCLOSURE_REVOKED',
  'LOST_FOUND_CLAIM_SUBMITTED',
  'LOST_FOUND_CLAIM_APPROVED',
  'LOST_FOUND_CLAIM_REJECTED',
  'LISTING_MODERATED',
  'REPORT_RESOLVED'
);

CREATE TABLE "notifications" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "type" "NotificationType" NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "listing_id" TEXT,
  "actor_id" TEXT,
  "title" TEXT NOT NULL,
  "href" TEXT NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "read_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notifications_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notifications_listing_id_fkey"
    FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "notifications_actor_id_fkey"
    FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "notifications_user_read_occurred_idx"
  ON "notifications"("user_id", "read_at", "occurred_at" DESC);

CREATE INDEX "notifications_entity_idx"
  ON "notifications"("entity_type", "entity_id");
```

Note: Store zero plaintext contact channels or private emails inside persisted notification rows; keep entity references plus display metadata only.

---

## 6. Day 6 Phase D3 — Ownership Claim Notifications

Phase D3 extends the same `DERIVED_ACTIVITY` feed without adding a notifications table or unread state.

Implemented events and authoritative timestamps:

- `LOST_FOUND_CLAIM_SUBMITTED` → found-item reporter, from `Claim.createdAt`.
- `LOST_FOUND_CLAIM_APPROVED` → approved claimant, from nullable `Claim.decidedAt`.
- `LOST_FOUND_CLAIM_REJECTED` → rejected claimant, from nullable `Claim.decidedAt`; this naturally includes pending competing claims atomically rejected during another approval.
- `LOST_FOUND_CONTACT_SHARED` → approved claimant, from `ClaimDisclosure.consentedAt`. The event can remain in history while `hasActiveDisclosure` becomes false after expiry, revocation, or listing closure.

Historical terminal claims with no `decidedAt` retain `occurredAt: null` and render `Date unavailable`. No `updatedAt` substitution is used.

`LOST_FOUND_CONTACT_REVOKED` remains reserved because the current `revokedAt` represents explicit finder revocation, bounded expiry cleanup, and automatic listing closure; the schema cannot safely attribute all cases to the finder. `LOST_FOUND_ITEM_RESOLVED` remains reserved because `Listing` has no dedicated resolution timestamp and `updatedAt` is not reliable event history.

### Authorization and privacy

- Finder queries are scoped through `listing.userId = viewer` and `listing.type = FOUND`.
- Claimant decision and disclosure queries are scoped through `claimantId = viewer`; unrelated users cannot enter the derived result set.
- Explicit Prisma projections exclude `Claim.proof`, contact plaintext, encrypted payload, IV, authentication tag, key version, authentication email, and private profile fields.
- Claim disclosure activity projects only consent/expiry/revocation metadata and public participant/listing identity. It never projects the contact channel or value.
- API responses remain `Cache-Control: no-store`; bell state remains keyed to the authenticated user and uses abortable requests.

### Counts, UI, and bounded history

The response retains `pendingIncomingCount` for compatibility and adds `pendingActions` with separate `marketplaceContactRequests`, `ownershipClaims`, and combined `total`. Ownership claim actions reuse `getClaimCounts`, so only pending claims on active found listings with no approved claim count as actionable; historical pending claims on closed listings do not.

The bell labels the combined badge as pending actions, links to both contact requests and claims, and includes both domains. `/dashboard/notifications` now has a functional Lost & Found category, event-specific presentation, and safe links into the correct incoming/outgoing `/dashboard/claims` tab.

Each source is independently capped at 250 newest rows. Claim submissions, terminal decisions, and disclosures use separate bounded queries, preventing older records in one source from consuming another source's window. Pagination covers the merged bounded window, not an unbounded historical ledger; use the claims and contact-request dashboards for older records.

### D3 verification (30 November 2026)

Phase D3 initially passed 313 tests across 28 files. Phase E adds two focused security regressions, bringing the suite to 315 tests across the same 28 files. Final isolated build and CI results are recorded in `docs/CODEX_HANDOVER.md`; no database connection, migration, email, message, or upload is part of automated verification.

---

## 7. Day 7 Phase B2 — Moderation Notifications

Phase B2 activates `LISTING_MODERATED` and `REPORT_RESOLVED` inside the same `DERIVED_ACTIVITY` feed without creating a persistent notifications table or unread tracking:

- **`LISTING_MODERATED`:** Derived for the listing owner (`listing.userId = viewer`) from `ModerationAction` rows with `actionType = REMOVE_LISTING`, using database-generated `ModerationAction.createdAt`. Renders a generic community-policy removal notice (`actorName: null`, never exposing `ModerationAction.reason`, `actorId`, `reportId`, `reporterId`, or `Report.description`).
- **`REPORT_RESOLVED`:** Derived for the report submitter (`reporterId = viewer`) from `Report` rows in `REVIEWED` or `DISMISSED` status, using nullable `Report.decidedAt` (preserving `null` as `"Date unavailable"` for historical rows). Distinguishes `"Report reviewed"` vs `"Report dismissed"` in user-facing copy without exposing owner PII or internal admin notes.
- **Pending counts consistency:** `getContactRequestCounts()` now excludes `REMOVED` listings from `incomingPending` while preserving `SOLD` (decline-only) incoming requests and historical `outgoingPending` counts.
- **Bounded scans & privacy:** Each moderation query is independently capped at 250 rows (`MAX_NOTIFICATION_SOURCE_ROWS`) and uses explicit minimal projections. `/dashboard/notifications` now enables the `Moderation` category filter tab.

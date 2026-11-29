# Khoj — Day 5 Phase E1: In-App Notifications & Derived Activity Feed

**Status:** Implemented locally on `feat/day-5-contact-requests`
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

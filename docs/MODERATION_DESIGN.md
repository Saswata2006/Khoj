# Khoj — Day 7 Phase B1: Moderation & Reporting Architecture

**Status:** Phase B2 Implemented Locally & Phase B3 Disposable-Neon Migration Applied/Catalog-Verified (`20261130130000_add_moderation_reports_audit` on `dev-phase-d4-disclosures`)  
**Base Checkpoint:** Branch `feat/day-7-admin-deployment` at commit `432ee61` + Day 7 Phase A–B3 local working tree  
**Scope:** Authenticated listing reporting (Marketplace `SALE` and Lost & Found `LOST` / `FOUND`), server-authorized admin moderation, append-only moderation audit history, atomic disclosure invalidation, derived moderation notifications, and additive migration `20261130130000_add_moderation_reports_audit` (applied only to disposable branch `dev-phase-d4-disclosures`).

---

## 1. Audited Baseline & Constraints

Inspection of the current repository confirms the following verified baseline:

- **`Report` model (`prisma/schema.prisma`)**:
  - Fields: `id` (`cuid`), `listingId` (`Listing` FK, `onDelete: Cascade`), `reporterId` (`User` FK, `onDelete: Cascade`), `reason` (`String` / PostgreSQL `TEXT NOT NULL`), `description` (`String? @db.Text`), `status` (`ReportStatus @default(PENDING)`), `createdAt`, `updatedAt`.
  - Existing enum: `ReportStatus { PENDING, REVIEWED, DISMISSED }`.
  - Existing constraints/indexes: `@@unique([listingId, reporterId])`, `@@index([listingId])`, `@@index([reporterId])`, `@@index([status])`.
  - Missing fields for Phase B moderation: no `ReportReason` enum constraint, no `decidedAt` timestamp, no `decidedById` admin reference, and no append-only moderation audit table.
- **Authorization (`src/lib/authorization.ts`)**:
  - `requireUser()` validates the Better Auth session (`401`).
  - `requireAdmin()` validates the session and re-queries `prisma.user.findUnique({ select: { role: true } })`, failing closed (`401`/`403`) if the user was demoted after session issuance.
- **Admin surface (`src/lib/services/admin.ts`, `src/app/admin/**`)**:
  - Read-only Phase A dashboard and paginated `/admin/users`, `/admin/listings`, `/admin/reports` views already enforce `requireAdmin()` and privacy-minimal projections.
  - **Compatibility note:** `listAdminReports()` currently filters `reason` using `{ reason: { contains: query.q, mode: "insensitive" } }` (`src/lib/services/admin.ts`). Converting `Report.reason` to a PostgreSQL enum requires updating that search filter in Phase B2 to match enum values via `in: matchingReasons`, because Prisma/PostgreSQL does not support `ILIKE` (`contains`) directly on enum columns.
- **Listing closure & disclosure invalidation**:
  - Marketplace (`src/lib/services/listings.ts`, `removeOwnedMarketplaceListing`) atomically sets `Listing.status = 'REMOVED'` inside a `Serializable` transaction and executes bulk SQL erasing `contact_disclosures` (`revokedAt = GREATEST(CURRENT_TIMESTAMP(3), consentedAt)`, nulling `encryptedValue`, `encryptionIv`, `encryptionTag`). `contact_disclosures` has no `listings` status trigger.
  - Lost & Found (`src/lib/services/lost-found.ts`, `markLostFoundPostResolved` & `removeOwnedLostFoundPost`) atomically sets `Listing.status` to `RESOLVED` or `REMOVED` inside a `Serializable` transaction and executes bulk SQL erasing `claim_disclosures`. Migration `20261129210000_add_claim_disclosures` also provides the `listings_claim_disclosure_close_trigger` (`BEFORE UPDATE OF "status" ON "listings"` for `ACTIVE FOUND -> RESOLVED/REMOVED`) and enforces `listing -> claim -> disclosure` lock ordering (`enforce_claim_disclosure_parent`).
- **Pending action counts (`getContactRequestCounts`):**
  - `getClaimCounts()` (`src/lib/services/claims.ts`) and `getAdminDashboard()` (`src/lib/services/admin.ts`) restrict actionable pending counts to `ACTIVE` listings.
  - Phase B2 updated `getContactRequestCounts()` (`src/lib/services/contact-requests.ts`) so `incomingPending` filters `listing: { userId, type: "SALE", status: { not: "REMOVED" } }`—excluding `REMOVED` listings while preserving `ACTIVE` and `SOLD` (decline-only) incoming requests and retaining historical `outgoingPending` counts.

---

## 2. Recommended Report Policies

### 2.1 Eligibility & Target Listings
- **Authentication required:** Only signed-in users (`requireUser()`) may submit a report. Anonymous visitors see a sign-in link (`redirectTo` back to the listing detail page).
- **Supported listing types:** Marketplace (`SALE`) and Lost & Found (`LOST`, `FOUND`).
- **Reportable statuses:** `ACTIVE`, `SOLD` (`SALE`), and `RESOLVED` (`LOST`/`FOUND`) listings are reportable, because `SOLD` and `RESOLVED` posts remain publicly visible and may still contain scams, harassment, prohibited items, or exposed personal data.
- **Removed listings (`REMOVED`):** Treated as non-existent (`404 Not Found`) on report submission so report endpoints never confirm the existence of already-removed listings.
- **Self-report policy:** **Blocked (`400 Bad Request`)** when `listing.userId === reporterId`. Listing owners already have self-service Edit, Mark Sold/Resolved, and Remove actions; blocking self-reports prevents queue noise and aligns with self-contact (`contact-requests.ts`) and self-claim (`claims.ts`) rules.

### 2.2 Supported Report Reasons
Replace free-text `reason` input with a strict canonical `ReportReason` enum covering both Marketplace and Lost & Found abuse modes:

| Enum Value | UI Label | Applicable Scope |
| --- | --- | --- |
| `SCAM_OR_FRAUD` | Scam, fraud, or fake listing | Marketplace & Lost & Found |
| `PROHIBITED_ITEM` | Prohibited or unsafe item | Primarily Marketplace (also L&F) |
| `SPAM_OR_DUPLICATE` | Spam or duplicate post | Marketplace & Lost & Found |
| `MISLEADING_INFO` | Misleading price, condition, or details | Marketplace & Lost & Found |
| `HARASSMENT_OR_ABUSE` | Harassment, hate, or abusive language | Marketplace & Lost & Found |
| `PERSONAL_INFO_EXPOSURE` | Exposes private phone, email, or personal info | Marketplace & Lost & Found |
| `OTHER` | Other policy concern | Marketplace & Lost & Found (requires description) |

### 2.3 Bounded Description & Strict Validation
- `listingId`: Validated with `listingIdSchema` (`8–64` chars, `^[a-zA-Z0-9_-]+$`).
- `reason`: Must be one of the 7 `ReportReason` values.
- `description`:
  - Optional for all reasons except `OTHER`, where a description is **required** (`10–1000` characters) so moderators receive actionable context.
  - Trimmed; whitespace-only input is normalized to `null` (or rejected when `reason === "OTHER"`).
  - Bounded to `1000` characters max (DB `CHECK` constraint + Zod).
  - Rejects unsafe control characters (`[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]`), matching `claimProofSchema`.
- Request parsing: Bounded JSON body (`<= 16 KiB` via `readBoundedRequestBytes`) + Zod `.strict()` schema to reject mass-assignment keys (`status`, `reporterId`, `decidedAt`, `decidedById`).

### 2.4 Duplicate Report Prevention
- Preserve the existing database constraint `@@unique([listingId, reporterId])`.
- One user can file at most **one** report per listing across the listing's lifetime (`PENDING`, `REVIEWED`, or `DISMISSED`).
- Duplicate attempts fail cleanly with `409 Conflict` (`"You have already reported this listing."`) without revealing any moderator decision details or other users' reports.
- Multiple distinct users may report the same listing independently; each gets its own `Report` row.

### 2.5 Persistent Per-User and Per-IP Rate Limits
All report submissions pass through `consumeRateLimit()` (`src/lib/rate-limit.ts`) backed by PostgreSQL `rate_limits` (`INSERT ... ON CONFLICT DO UPDATE`):

| Limiter Key | Window | Limit | Cooldown | Rationale |
| --- | --- | --- | --- | --- |
| `report:create:user:<userId>` | 1 hour | 10 | 30 seconds | Allows legitimate users to flag a cluster of spam posts while stopping rapid double-clicks and single-account griefing/flooding. Matches `CLAIM_CREATE_MAX_PER_HOUR` (10). |
| `report:create:ip:<ip>` | 1 hour | 20 | — | Accommodates shared campus/hostel NAT IPs while throttling multi-account report brigading from a single network source. |

- Blocked calls return `429 Too Many Requests` with `Retry-After` and `Cache-Control: no-store`.
- IP extraction uses `extractContactRequestClientIp` and inherits the Day 7 trusted-proxy verification requirement in the hosting topology.

### 2.6 Reporter Privacy & Retention
- **Strict reporter confidentiality:** Public APIs, SSR pages, listing owner dashboards, and `LISTING_MODERATED` owner notifications **must never** expose `reporterId`, `reporter.name`, `Report.description`, or total report count on a listing.
- On listing detail pages, an authenticated non-owner only sees a boolean/status check for **their own** report (`hasReported: boolean`).
- **Retention:** Reports remain attached to soft-removed (`REMOVED`) listings for moderation auditability and abuse pattern investigation.

---

## 3. Authorization Matrix

| Operation | Anonymous | Authenticated Non-Owner | Listing Owner | `ADMIN` (DB-verified) |
| --- | --- | --- | --- | --- |
| Submit report (`POST /api/reports`) | Deny (`401`) | Allow (if non-`REMOVED`, not duplicate, rate-limited) | Deny (`400` self-report) | Allow on other users' listings (if needed) |
| View own "already reported" status on listing page | Deny (not rendered) | Allow (own boolean only) | Deny (not rendered) | Allow (only via `/admin/**`) |
| List admin reports (`/admin/reports`) | Deny (`401` / redirect) | Deny (`403`) | Deny (`403`) | Allow (metadata projection, no proof/disclosures) |
| View report details & description (`GET /api/admin/reports/[id]`) | Deny (`401`) | Deny (`403`) | Deny (`403`) | Allow (includes `Report.description` & audit log) |
| Decide report / dismiss / remove listing (`PATCH /api/admin/reports/[id]`, `POST /api/admin/listings/[id]/remove`) | Deny (`401`) | Deny (`403`) | Deny (`403`) | Allow (`requireAdmin()` re-reads DB role) |
| View moderation audit history (`GET /api/admin/moderation-actions`) | Deny (`401`) | Deny (`403`) | Deny (`403`) | Allow |
| Access `Claim.proof`, `ContactDisclosure`, `ClaimDisclosure`, user `email`/`hostelBlock` | Deny | Participant-only rules | Participant-only rules | **Deny** (strictly isolated; never exposed to admin DTOs) |

**Scope exclusions (Phase B):** No user suspension, account deletion, role promotion/demotion, or user impersonation.

---

## 4. Report Lifecycle & Moderation Transitions

### 4.1 Report State Machine
Existing `ReportStatus` values (`PENDING`, `REVIEWED`, `DISMISSED`) are preserved for Phase A metric compatibility:

```text
  [User submits report]
           │
           ▼
       (PENDING)
        ├─── Admin dismisses (DISMISS_REPORT) ──────────────► (DISMISSED) [Terminal]
        ├─── Admin resolves without removal (RESOLVE_REPORT) ► (REVIEWED)  [Terminal]
        └─── Admin removes listing (REMOVE_LISTING) ────────► (REVIEWED)  [Terminal]
```

- **Terminal states:** `REVIEWED` and `DISMISSED` are terminal. Reopening (`REVIEWED -> PENDING`, `DISMISSED -> PENDING`, or `DISMISSED <-> REVIEWED`) is forbidden at both service level (`409 Conflict`) and DB trigger level.
- **Sibling pending reports:** When an administrator removes a listing (`REMOVE_LISTING`)—whether from `/admin/reports/[id]` or `/admin/listings`—**every `PENDING` report on that listing** transitions atomically in the same `Serializable` transaction to `REVIEWED` (`decidedAt = dbNow`, `decidedById = admin.id`). This prevents stale `PENDING` counts and duplicate moderation queues for an already-removed listing. Already-`DISMISSED` or already-`REVIEWED` reports on that listing are untouched.

### 4.2 Listing Moderation Transitions

| Current Listing Status | Allowed Admin Moderation Transition | Resulting Status |
| --- | --- | --- |
| `SALE`: `ACTIVE` or `SOLD` | Administrative soft removal (`REMOVE_LISTING`) | `REMOVED` |
| `LOST` / `FOUND`: `ACTIVE` or `RESOLVED` | Administrative soft removal (`REMOVE_LISTING`) | `REMOVED` |
| Any: `REMOVED` | None (reject with `409 Conflict`) | `REMOVED` |

- Admins **cannot** transition listings to `SOLD`, `RESOLVED`, or `ACTIVE`, and **cannot** edit listing prices, titles, descriptions, or images.
- Admins **cannot** mark a report `RESOLVE_REPORT` (keep listing) if the listing is `ACTIVE` and the admin intends to remove it; `RESOLVE_REPORT` is specifically for confirmed/handled cases where the listing remains in its current status (e.g., owner already marked it `SOLD`/`RESOLVED`/`REMOVED`, or a non-removal resolution).

### 4.3 Moderation Workflow & Mandatory Safeguards
1. **Review:** Admin opens `/admin/reports`, inspects metadata, clicks **Review** to fetch `GET /api/admin/reports/[id]` (which loads `Report.description`, listing lifecycle summary, and prior `ModerationAction` history).
2. **Mandatory Moderation Reason:** Every moderation decision (`DISMISS`, `RESOLVE_NO_REMOVAL`, `REMOVE_LISTING`) requires a server-validated `reason` (`10–500` characters, trimmed, control-character free).
   - **Privacy hygiene:** UI helper text reminds admins never to paste contact details, ownership proof, or reporter identity into `reason`.
3. **Explicit Confirmation Before Destructive Action:**
   - `REMOVE_LISTING` requires an explicit confirmation modal checklist + `confirmRemoval: true` literal boolean in the API payload.
   - The modal explicitly informs the admin that removal hides the listing publicly, permanently revokes and erases active contact/recovery disclosures, closes pending reports on the listing, and appends an immutable audit record.
4. **Concurrency Safety:** All mutations run in `Prisma.TransactionIsolationLevel.Serializable`. If another admin concurrently decides the report or removes the listing, the second request fails cleanly with `409 Conflict` (`P2025` / `P2034`).

---

## 5. Proposed Audit Model (`ModerationAction`)

Introduce an append-only `ModerationAction` model mapped to `"moderation_actions"`:

| Column | Type / Constraint | Purpose |
| --- | --- | --- |
| `id` | `String @id @default(cuid())` | Unique audit entry ID |
| `actorId` | `String` (`users.id`, `ON DELETE RESTRICT`) | DB-verified `ADMIN` user ID who acted |
| `reportId` | `String?` (`reports.id`, `ON DELETE RESTRICT`) | Linked report ID (`null` for direct removal from `/admin/listings`) |
| `listingId` | `String` (`listings.id`, `ON DELETE RESTRICT`) | Moderated listing ID |
| `actionType` | `ModerationActionType` (`DISMISS_REPORT`, `RESOLVE_REPORT`, `REMOVE_LISTING`) | Exact moderation action performed |
| `previousListingStatus` | `ListingStatus?` | Listing status before action (`ACTIVE` / `SOLD` / `RESOLVED`; null if listing unchanged) |
| `resultingListingStatus` | `ListingStatus?` | Listing status after action (`REMOVED` when removed; null if unchanged) |
| `previousReportStatus` | `ReportStatus?` | Report status before action (`PENDING` when acting on a report) |
| `resultingReportStatus` | `ReportStatus?` | Report status after action (`DISMISSED` or `REVIEWED`) |
| `reason` | `String @db.Text` (`10–500` chars checked in DB & Zod) | Mandatory admin moderation reason |
| `createdAt` | `DateTime @default(now())` (`DEFAULT CURRENT_TIMESTAMP(3)`) | Database-generated timestamp (no `updatedAt` column) |

### 5.1 Foreign Key & Retention Design
- `actorId -> users(id) ON DELETE RESTRICT`: Prevents accidental deletion of an admin user row from destroying or anonymizing attribution in the audit log.
- `listingId -> listings(id) ON DELETE RESTRICT`: Soft-removed listings remain in `"listings"` (`status = 'REMOVED'`). `RESTRICT` guarantees no accidental hard delete of a moderated listing erases its audit history.
- `reportId -> reports(id) ON DELETE RESTRICT`: Prevents `ON DELETE SET NULL` or `CASCADE` from attempting an `UPDATE` on `"moderation_actions"`, which would conflict with the `BEFORE UPDATE OR DELETE` append-only trigger. All retained audit references are strictly immutable.
- **No sensitive data:** `ModerationAction` never stores `Claim.proof`, contact plaintext, encrypted disclosure bytes (`encryptedValue`, `encryptionIv`, `encryptionTag`), key versions, authentication secrets, user emails, or IP addresses.

### 5.2 Indexes
- `@@index([listingId, createdAt(sort: Desc)])` — Per-listing moderation history in `/admin/listings` and `/admin/reports/[id]`.
- `@@index([reportId, createdAt(sort: Desc)])` — Report-level audit trail.
- `@@index([actorId, createdAt(sort: Desc)])` — Admin activity review.
- `@@index([createdAt(sort: Desc), id(sort: Desc)])` — Deterministic paginated global audit log.

### 5.3 Append-Only Enforcement & Limitations
- **Application layer:** Export only `create` (inside moderation transactions) and read queries (`findMany` / `count`) for `ModerationAction`. Never expose `update`, `upsert`, or `delete` methods.
- **Database trigger defense-in-depth:** A PostgreSQL `BEFORE UPDATE OR DELETE ON "moderation_actions"` trigger (`prevent_moderation_action_mutation()`) aborts any mutation with `ERRCODE = '42501'` (`"moderation_actions is append-only and cannot be updated or deleted"`).
- **Database role least privilege (recommended for production):** Revoke `UPDATE`, `DELETE`, and `TRUNCATE` privileges on `"moderation_actions"` from the application runtime database role.
- **Remaining limitations for privileged database operators:** PostgreSQL superusers, Neon branch owners, or role owners can disable triggers (`ALTER TABLE ... DISABLE TRIGGER`), drop triggers, `TRUNCATE`, or restore older database branches/snapshots. Database triggers provide strong tamper resistance against application bugs and unprivileged SQL, **not** cryptographic immutability against privileged DBAs. Production operations should complement this with Neon audit logs and immutable external log shipping for high-sensitivity compliance.

---

## 6. Transaction & Disclosure Invalidation Strategy

When an administrator removes a listing (`REMOVE_LISTING`), the mutation executes inside one `Prisma.TransactionIsolationLevel.Serializable` transaction following strict invariants:

### 6.1 Lock Order Preservation
1. **Lock `listings` first:**
   ```sql
   SELECT "id", "userId", "type", "status"
   FROM "listings"
   WHERE "id" = $1
   FOR UPDATE OF l;
   ```
   This strictly preserves the existing **`listing -> claim/request -> disclosure`** lock acquisition order established in `20261129210000_add_claim_disclosures` (`enforce_claim_disclosure_parent`), preventing lock-inversion deadlocks with concurrent claim disclosure creation, reveal, or revocation.
2. **Verify listing state:** If missing, throw `404`. If `status === 'REMOVED'`, throw `409 Conflict`.
3. **Update `listings`:** Transition `status` to `'REMOVED'`.
   - For `ACTIVE` `FOUND` posts, the existing DB trigger `listings_claim_disclosure_close_trigger` fires `BEFORE UPDATE OF "status"` and atomically revokes/erases active `claim_disclosures`.
4. **Atomic disclosure invalidation & ciphertext erasure (both domains):**
   - **If `listing.type === 'SALE'`:** Execute explicit database-time bulk revocation on `contact_disclosures` (matching `removeOwnedMarketplaceListing`):
     ```sql
     UPDATE "contact_disclosures" d
     SET "revokedAt" = GREATEST(CURRENT_TIMESTAMP(3), d."consentedAt"),
         "encryptedValue" = NULL,
         "encryptionIv" = NULL,
         "encryptionTag" = NULL,
         "updatedAt" = CURRENT_TIMESTAMP(3)
     FROM "contact_requests" r
     WHERE r."id" = d."requestId"
       AND r."listingId" = ${listing.id}
       AND r."status" = 'ACCEPTED'::"ContactStatus"
       AND d."revokedAt" IS NULL;
     ```
   - **If `listing.type === 'FOUND'`:** Execute explicit database-time bulk revocation on `claim_disclosures` (matching `removeOwnedLostFoundPost`) as defense-in-depth alongside the trigger:
     ```sql
     UPDATE "claim_disclosures" d
     SET "revokedAt" = GREATEST(CURRENT_TIMESTAMP(3), d."consentedAt"),
         "encryptedValue" = NULL,
         "encryptionIv" = NULL,
         "encryptionTag" = NULL,
         "updatedAt" = CURRENT_TIMESTAMP(3)
     FROM "claims" c
     WHERE c."id" = d."claimId"
       AND c."listingId" = ${listing.id}
       AND d."revokedAt" IS NULL;
     ```
5. **Impact on related entities:**
   - **Marketplace `ContactRequest`:** `PENDING` requests remain `PENDING` in DB (never fabricated as `REJECTED`); `decideContactRequest()` blocks further decisions (`409`), and `getContactRequestCounts()` (after Phase B2 fix) excludes non-`ACTIVE` listings from pending counts. `ACCEPTED` requests retain `ACCEPTED` status (`prevent_disclosed_request_status_change` trigger satisfied) with `ContactDisclosureStatus` reporting `REVOKED` (`canRevealContact: false`, `410` on reveal).
   - **Lost & Found `Claim`:** `PENDING` claims remain `PENDING` (rendered as `CLOSED_POST_HISTORICAL_PENDING`), `decideOwnershipClaim()` blocks decisions (`409`), and `getClaimCounts()` excludes closed posts. `APPROVED` claims retain `APPROVED` status (`prevent_disclosed_claim_status_change` trigger satisfied) with `ClaimDisclosureMetadataDTO` reporting `CLOSED` (`canReveal: false`, `410` on reveal).
   - **Public visibility:** `getPublicMarketplaceListing*`, `getPublicLostFoundPost*`, and `getClaimantClaimForFoundPost` all exclude `REMOVED` listings (`404` on public detail routes).
   - **Cloudinary assets:** **Not deleted** during report dismissal or administrative soft removal. Retaining `ListingImage` rows and Cloudinary assets avoids external network partial-failure inside DB transactions and preserves evidence for abuse/appeal review. Asset deletion remains restricted to owner image deletion or an explicit future hard-purge job.
6. **Transition reports & append audit record:**
   - If invoked via `PATCH /api/admin/reports/[id]`, verify the target report exists and is `PENDING` (`409` otherwise).
   - Update all `PENDING` reports for `listing.id` (`status = 'REVIEWED'`, `decidedAt = dbNow`, `decidedById = admin.id`).
   - Insert one `ModerationAction` row (`actionType: 'REMOVE_LISTING'`, `reportId` set if triggered from a specific report or `null` if triggered from `/admin/listings`, `previousListingStatus`, `resultingListingStatus: 'REMOVED'`, `previousReportStatus` / `resultingReportStatus`, `reason`, DB `createdAt`).
7. **Admin privacy boundary:** Never decrypt, select, or return `Claim.proof`, `ContactDisclosure`, or `ClaimDisclosure` fields anywhere in admin moderation services or responses.

---

## 7. API & UI Contracts

All new endpoints set `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`, enforce bounded JSON payloads, use strict Zod schemas, and return sanitized errors.

### 7.1 `POST /api/reports` — Submit Listing Report
- **Auth:** `requireUser()` (`401`).
- **Rate limits:** Per-user (`10/hr`, `30s` cooldown) + per-IP (`20/hr`).
- **Request Body (`.strict()`):**
  ```json
  {
    "listingId": "cm...",
    "reason": "SCAM_OR_FRAUD",
    "description": "Optional context up to 1000 chars (required >= 10 chars if OTHER)"
  }
  ```
- **Responses:**
  - `201 Created`: `{ "report": { "id": "...", "listingId": "...", "reason": "SCAM_OR_FRAUD", "status": "PENDING", "createdAt": "..." } }`
  - `400 Bad Request`: Validation failure or self-report.
  - `404 Not Found`: Listing missing or `REMOVED`.
  - `409 Conflict`: Current user already reported this listing.
  - `429 Too Many Requests` (+ `Retry-After`): Rate limit exceeded.

### 7.2 `GET /api/admin/reports/[id]` — Admin Report Detail
- **Auth:** `requireAdmin()` (`401`/`403`).
- **Response (`200 OK`):**
  ```json
  {
    "report": {
      "id": "...",
      "reason": "SCAM_OR_FRAUD",
      "description": "...",
      "status": "PENDING",
      "createdAt": "...",
      "updatedAt": "...",
      "decidedAt": null,
      "decidedBy": null
    },
    "reporter": { "id": "...", "name": "Community Member" },
    "listing": {
      "id": "...",
      "title": "...",
      "type": "SALE",
      "status": "ACTIVE",
      "category": "ELECTRONICS",
      "createdAt": "...",
      "owner": { "id": "...", "name": "Seller Name" },
      "counts": { "reports": 2, "pendingReports": 2, "claims": 0, "contactRequests": 3 }
    },
    "auditHistory": [ ... ]
  }
  ```
  *Explicitly omits `Claim.proof`, disclosures, user emails, `hostelBlock`, and profile locations.*

### 7.3 `PATCH /api/admin/reports/[id]` — Admin Review Decision
- **Auth:** `requireAdmin()`.
- **Request Body (`.strict()` discriminated union):**
  - Dismiss: `{ "action": "DISMISS", "reason": "<10-500 chars>" }`
  - Resolve without removing listing: `{ "action": "RESOLVE_NO_REMOVAL", "reason": "<10-500 chars>" }`
  - Remove listing & resolve pending reports: `{ "action": "REMOVE_LISTING", "reason": "<10-500 chars>", "confirmRemoval": true }`
- **Responses:** `200 OK` (`{ report, listing, moderationAction, resolvedPendingReportsCount }`), `400`, `401`/`403`, `404`, `409` (report already decided, listing already `REMOVED`, or concurrent `P2034`).

### 7.4 `POST /api/admin/listings/[id]/remove` — Direct Admin Listing Removal
- **Auth:** `requireAdmin()`.
- **Request Body (`.strict()`):** `{ "reason": "<10-500 chars>", "confirmRemoval": true }`
- **Responses:** `200 OK` (`{ listing, moderationAction, resolvedPendingReportsCount }`), `400`, `401`/`403`, `404`, `409` (already `REMOVED` or concurrent `P2034`).

### 7.5 `GET /api/admin/moderation-actions` — Audit History Query
- **Auth:** `requireAdmin()`.
- **Query (`.strict()`):** `listingId?`, `reportId?`, `actorId?`, `actionType?`, `q?` (`max 80`), `page` (`1–10000`), `limit` (`1–50`, default `20`).
- **Response (`200 OK`):** Paginated `{ actions: ModerationActionDTO[], pagination }` ordered `createdAt DESC, id DESC`.

### 7.6 UI Integration (Premium Dark V2)
Reuse existing UI primitives (`Dialog`, `Badge`, `Button`, `Card`, `Input`, `StatePanel`, `Skeleton`) and `#111113` / `#18181B` / `#27272A` / `#10B981` / `#F59E0B` / `#EF4444` styling:
- **Marketplace (`/marketplace/[id]`) & Lost & Found (`/lost-found/[id]`):**
  - Add a subtle **"Report listing" / "Report post"** button for non-owners (`ACTIVE`, `SOLD`, `RESOLVED`).
  - Unauthenticated users get a link to `/login?redirectTo=<currentPath>`.
  - Users who already reported see a neutral `"Reported"` status badge/caption (derived from safe SSR `hasUserReportedListing(listing.id, user.id)` boolean) without revealing others' reports.
  - Clicking opens `ReportListingDialog`: reason select, optional bounded textarea (`maxLength={1000}` + live counter; mandatory if `OTHER`), duplicate-submit disabled state, sanitized `400`/`409`/`429` feedback, and success state.
- **`/admin/reports`:**
  - Add a **Review** button per table row opening `AdminReportReviewDialog`.
  - Shows loading skeleton while fetching `GET /api/admin/reports/[id]`, sanitized error panel with retry on failure, full `Report.description`, listing metadata, and prior `ModerationAction` entries.
  - Provides reason input (`10–500` chars), **Dismiss**, **Mark Reviewed (Keep Listing)**, and **Remove Listing** (which reveals an explicit confirmation checkbox + impact warning before submitting). Calls `router.refresh()` on success.
- **`/admin/listings`:**
  - Add a **Moderate / Audit** button per row opening `AdminListingModerationDialog`, displaying `GET /api/admin/moderation-actions?listingId=...` history and (when `status !== "REMOVED"`) the mandatory-reason + confirmation-checkbox removal workflow.

---

## 8. Notification Integration

`src/lib/notifications/registry.ts` reserves `LISTING_MODERATED` and `REPORT_RESOLVED` under domain `"MODERATION"`, and `src/lib/validators/notification.ts` already supports `category=MODERATION`. No persistent notification table is added.

- **`LISTING_MODERATED` (for listing owner `listing.userId`):**
  - Derived from `ModerationAction` rows where `actionType = 'REMOVE_LISTING'` and `listing.userId = viewerId`.
  - Reliable timestamp: `ModerationAction.createdAt` (DB-generated, non-null).
  - Privacy: `actorName` is `null` (displayed as `"Khoj Moderation"`). **Never** exposes `reporterId`, `reporter.name`, `Report.description`, or report counts.
  - Deep link: `/dashboard/listings` (for `SALE`) or `/dashboard/lost-found` (for `LOST`/`FOUND`).
- **`REPORT_RESOLVED` (for reporter `report.reporterId`):**
  - Derived from `Report` rows where `reporterId = viewerId`, `status IN ('REVIEWED', 'DISMISSED')`, `decidedAt IS NOT NULL`, and `listing.userId !== viewerId`.
  - Reliable timestamp: `Report.decidedAt` (nullable for legacy rows, consistent with `Claim.decidedAt` and `ContactRequest.decidedAt`).
  - Privacy: Neutral status label (`"Report reviewed"` / `"Report dismissed"`), never exposing listing owner PII, other reporters, or internal admin notes.
- **Disclosure revocation notifications:** Continue to omit `LOST_FOUND_CONTACT_REVOKED` (and do not emit separate revocation events on admin removal unless revocation cause is explicitly modeled), consistent with Day 6 D3 rules.
- **Bounded scans:** Each moderation source query in `getUserNotifications()` uses explicit minimal projections and `take: 250` (`MAX_NOTIFICATION_SOURCE_ROWS`).

---

## 9. Implemented Schema Changes & Migration (`20261130130000_add_moderation_reports_audit`)

> **Applied only to disposable Neon branch `dev-phase-d4-disclosures` (`khoj`).** Production and the original development branch remain untouched.

### 9.1 Prisma Schema & Trigger Design
- Added enums `ReportReason` and `ModerationActionType`.
- Updated `Report`:
  - `reason ReportReason`
  - `legacyReason String? @db.Text` (losslessly preserves unrecognized legacy free-text reasons without modifying or truncating `description`)
  - `decidedAt DateTime?`
  - `decidedById String?` (`User` relation `"DecidedReports"`, `onDelete: SetNull`)
  - `moderationActions ModerationAction[]`
  - New indexes: `@@index([status, createdAt])`, `@@index([listingId, status])`, `@@index([decidedById])`.
- Replaced `NOT VALID` description check with `reports_description_length_trigger` (`BEFORE INSERT OR UPDATE OF "description"`, calling `enforce_report_description_length()`) so legacy reports with descriptions >1000 chars can still be moderated (`status`/`decidedAt`/`decidedById`) without truncation or `23514` failure.
- Expanded `reports_terminal_status_trigger` (`BEFORE UPDATE ON "reports"`, calling `prevent_terminal_report_status_change()`) to forbid modifying `status`, `decidedAt`, `reason`, `legacyReason`, `description`, `listingId`, `reporterId`, `createdAt`, or `decidedById` on `REVIEWED`/`DISMISSED` rows (allowing only `decidedById -> NULL` for `ON DELETE SET NULL`).
- Added `ModerationAction` (`@@map("moderation_actions")`) with `ON DELETE RESTRICT` on `actorId`, `reportId`, and `listingId` and the `BEFORE UPDATE OR DELETE` append-only trigger (`moderation_actions_append_only_trigger` / `prevent_moderation_action_mutation()`).

### 9.2 Phase B3 Disposable-Neon Verification & Remaining Live Tests
- **Catalog-verified on `dev-phase-d4-disclosures` (30 November 2026):** `npx prisma migrate deploy` applied `20261130130000_add_moderation_reports_audit` (checksum `018f7c6a182310c946b1db74985c7ea30fe74a874491f06689b69b4d2e5821aa`); all 5 migrations report finished with historical checksums intact; `reports` count remained `0` (no data lost). Catalog confirmed `moderation_actions`, `ReportReason` (7 values), `ModerationActionType` (3 values), `legacyReason`/`decidedAt`/`decidedById`, all triggers/functions, `RESTRICT` audit FKs, unique constraint, indexes, and intact `contact_disclosures`/`claim_disclosures`.
- **Phase E1 rollback-only live verification (`PASSED`, 30 Nov 2026 on `dev-phase-d4-disclosures`):** Verified duplicate report rejection (`23505` on `(listingId, reporterId)`), `moderation_actions_append_only_trigger` rejection of both `UPDATE` and `DELETE`, and full transaction rollback (`moderationActions: 0`, `reports: 0`).
- **Remaining write-based live tests (`NOT RUN` — require separate disposable child branch):** committed `moderation_actions` audit fixture (`ON DELETE RESTRICT`), concurrent admin report decisions, and pending action count consistency.

---

## 10. Verification & Phase B2 Status

- **Automated suite:** 335 mocked Vitest cases across 30 files passed (including `src/__tests__/moderation.test.ts` and updated `admin.test.ts` / `notifications.test.ts`), alongside `prisma validate`, `prisma generate`, `tsc --noEmit`, `eslint`, and `git diff --check`.
- **Production build:** Turbopack hit the known sandbox CSS worker process/port restriction (`globals.css.css`). Webpack fallback (`npx next build --webpack` with placeholder env vars) compiled cleanly, passed generated route checks, and generated 39/39 pages.
- **Deferred (Phase B3 / Phase E):** Real PostgreSQL migration execution, triggers, `Serializable` concurrency, trusted proxy IP verification, and multi-account browser/accessibility QA remain pending.

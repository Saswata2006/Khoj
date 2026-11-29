# Khoj — Day 5 Contact Requests Handoff (`Phase A`)

This document specifies the consent-based private buyer-seller contact request backend (`type: "SALE"`) implemented on branch `feat/day-5-contact-requests`.

---

## 1. Existing Schema Audit (`prisma/schema.prisma`)

Inspection of `ContactRequest`, `ContactStatus`, `User`, and `Listing` confirmed:

1. **Supported Columns on `ContactRequest` (`contact_requests`):**
   - `id` (`cuid()`), `listingId`, `requesterId`, `status` (`ContactStatus`: `"PENDING" | "ACCEPTED" | "REJECTED"`), `createdAt`, `updatedAt`.
   - Constraint: `@@unique([listingId, requesterId])` plus single-column indexes on `listingId`, `requesterId`, `status`.
2. **Identified Schema Gaps (Unapplied — Requires Future Additive Migration):**
   - **No Contact-Sharing Consent or Channel Fields:** Neither `User` nor `ContactRequest` currently stores an explicit contact-sharing opt-in boolean (e.g. `shareContactWithAcceptedBuyers`), dedicated non-login contact fields (`contactPhone`, `contactEmail`), or `respondedAt`. `User.email` is exclusively the authentication/OTP login identifier.
   - **No `message` Column:** `ContactRequest` has no optional intro-note/message column.
   - **No `CANCELLED` Status:** `ContactStatus` has only `PENDING`, `ACCEPTED`, and `REJECTED`.
   - **Single-Row Uniqueness Limitation:** `@@unique([listingId, requesterId])` enforces at most one `ContactRequest` row per `(listingId, requesterId)` regardless of status, preventing a second row after `REJECTED` unless migrated later to a partial unique index `WHERE "status" = 'PENDING'`.

---

## 2. Business Rules & Status Transitions

- **Initiation (`(none) -> PENDING`):**
  - Strictly requires authenticated user (`requireUser() -> 401`).
  - `buyerId` is taken strictly from `session.user.id`; seller ownership is derived strictly from `listing.userId`.
  - Target listing must satisfy `type === "SALE"` (`LOST` / `FOUND` / missing / `REMOVED` -> `404`), `status === "ACTIVE"` (`SOLD` -> `409`), and `listing.userId !== buyerId` (self-contact -> `400`).
  - Request payload is strictly `.strict()` (`createContactRequestSchema = z.object({}).strict()`); arbitrary keys (including `status`, `requesterId`, `listingId`, or unsupported `message`) fail cleanly with `400`, and payloads exceeding `64 KiB` return `413`.
- **Seller Decisions (`PENDING -> ACCEPTED | REJECTED`):**
  - Strictly seller-only (`listing.userId === sellerId`, else `403`). Buyers and third parties cannot accept/reject requests.
  - `PENDING -> ACCEPTED` requires underlying listing to still have `type === "SALE"` and `status === "ACTIVE"` (`409` if `SOLD` or `REMOVED`).
  - `PENDING -> REJECTED` is allowed for `ACTIVE` or `SOLD` listings (letting sellers dismiss pending inbox items), and blocked (`409`) for `REMOVED` listings.
  - `ACCEPTED` and `REJECTED` are **terminal** states; subsequent transitions return `409 Conflict`.
- **Listing Lifecycle Interaction (`SOLD` / `REMOVED`):**
  - Existing listing lifecycle transitions (`markMarketplaceListingSold`, `removeOwnedMarketplaceListing`) are left untouched.
  - Existing `ContactRequest` rows remain readable to the buyer and seller (carrying `listing.status` for `"Sold"` / `"Removed"` context badges), while new requests and pending acceptances are rejected cleanly (`409` / `404`).

---

## 3. Contact Information Privacy & Consent Policy

- **Public Listings:** Public browse and detail payloads never include seller `email`, `emailVerified`, `role`, profile `location`, or `hostelBlock`.
- **Before Acceptance (`PENDING` / `REJECTED`):** Only participants (`requesterId` or `listing.userId`) may inspect the request; third parties receive `403`. Both participants project strictly `{ id, name, image }` (`CONTACT_REQUEST_SELECT` never queries `email`, `location`, `hostelBlock`, sessions, or accounts).
- **After Acceptance (`ACCEPTED`):** Because the current Prisma schema lacks explicit contact-sharing consent columns or dedicated non-login contact channels, **login `User.email` is NOT disclosed automatically upon acceptance**. Each DTO includes:
  ```json
  "contactDisclosure": {
    "canRevealContact": false,
    "consentRecorded": false,
    "status": "DEFERRED_CONSENT_SCHEMA_REQUIRED",
    "message": "Seller accepted this request. Direct email/phone sharing remains disabled until an explicit consent-sharing schema migration is applied."
  }
  ```

---

## 4. Rate Limiting Strategy (`src/lib/rate-limit.ts`)

Backed by atomic PostgreSQL `INSERT ... ON CONFLICT ("key") DO UPDATE ... WHERE ... RETURNING` (`rate_limits` table):
- **Per-Buyer User Limit (`checkContactRequestUserRateLimit`):** `10` requests per hour (`CONTACT_REQUEST_MAX_PER_HOUR`) plus `10`-second burst cooldown (`CONTACT_REQUEST_COOLDOWN_SECONDS`), key `contact:req:user:<userId>`.
- **Per-IP Limit (`checkContactRequestIpRateLimit`):** `25` requests per hour (`CONTACT_REQUEST_IP_MAX_PER_HOUR`), key `contact:req:ip:<ip>`.
- Exceeded limits return `429 Too Many Requests` with `Retry-After` seconds and `Cache-Control: no-store`.

---

## 5. Service Layer & API Endpoints

### Server-Only Service Functions (`src/lib/services/contact-requests.ts`)
- `createContactRequest(rawListingId, buyerId, rawBody?, clientIp?)`
- `getIncomingContactRequests(sellerId, rawQuery?)`
- `getOutgoingContactRequests(buyerId, rawQuery?)`
- `getContactRequestById(rawRequestId, actorUserId)`
- `decideContactRequest(rawRequestId, sellerId, rawInput)`
- `getContactRequestCounts(userId)` (`incomingPending`, `incomingTotal`, `outgoingPending`, `outgoingAccepted`, `outgoingTotal`, `total`)

### Dashboard Summary Integration (`src/lib/profile.ts`)
- Updated `getDashboardSummary(userId)` `counts.contactRequests` filter to scope accurately to BOTH sent requests (`requesterId: userId`) and incoming marketplace seller requests (`listing: { userId, type: "SALE" }`).

### REST Endpoints (`Cache-Control: no-store` on every response)

| Method & Path | Auth | Behavior & Validation | Responses |
| :--- | :--- | :--- | :--- |
| `POST /api/listings/[id]/contact-requests` | `requireUser()` | Empty JSON `{}` (`.strict()`); creates `PENDING` request for `ACTIVE` `SALE` listing | `201`: `{ contactRequest }` \| `400`, `401`, `404`, `409`, `413`, `429`, `500` |
| `GET /api/contact-requests/incoming` | `requireUser()` | Seller inbox (`status?`, `page=1..1000`, `limit=1..50`) | `200`: `{ contactRequests, pagination }` \| `400`, `401`, `500` |
| `GET /api/contact-requests/outgoing` | `requireUser()` | Buyer sent requests (`status?`, `page=1..1000`, `limit=1..50`) | `200`: `{ contactRequests, pagination }` \| `400`, `401`, `500` |
| `GET /api/contact-requests/[id]` | `requireUser()` + Participant | Returns single request for buyer or seller only | `200`: `{ contactRequest }` \| `400`, `401`, `403`, `404`, `500` |
| `PATCH /api/contact-requests/[id]` | `requireUser()` + Seller | `.strict()` `{ status: "ACCEPTED" \| "REJECTED" }` atomic update from `PENDING` | `200`: `{ contactRequest }` \| `400`, `401`, `403`, `404`, `409`, `413`, `500` |

---

## 6. Concurrency Protection & Remaining Limitations

- **Atomic Concurrency Guards:** Creation runs in `Serializable` transaction + PostgreSQL `@@unique([listingId, requesterId])` (`P2002` / `P2034` -> `409`). Decisions run in `Serializable` transaction + filtered `update({ where: { id, status: "PENDING", listing: { userId, type: "SALE", ... } } })` (`P2025` / `P2034` -> `409`).
- **Mocked Test Boundary:** Automated tests in `src/__tests__/contact-requests.test.ts` mock Prisma transactions and PostgreSQL `P2002`/`P2025` error codes; real Neon concurrency & `rate_limits` row locking remain pending live DB testing.
- **Proposed Future Migration (Not Applied):**
  ```sql
  -- Add optional buyer inquiry note & explicit seller contact-sharing consent
  ALTER TABLE "contact_requests"
    ADD COLUMN "message" TEXT,
    ADD COLUMN "sellerSharedContact" TEXT,
    ADD COLUMN "sellerConsentAt" TIMESTAMP(3),
    ADD COLUMN "respondedAt" TIMESTAMP(3);

  -- Optional partial unique index (replaces @@unique([listingId, requesterId]) only if re-requesting after REJECTED is desired):
  -- CREATE UNIQUE INDEX "contact_requests_pending_unique_idx"
  --   ON "contact_requests" ("listingId", "requesterId") WHERE "status" = 'PENDING';
  ```

---

## 7. Phase B: Contact Seller UI Architecture (Implemented)

### Server-Side Buyer Request State (`src/lib/services/contact-requests.ts`)
- Added `getBuyerContactRequestForListing(rawListingId, buyerId)`:
  - Scoped strictly to `@@unique([listingId, requesterId])` using `CONTACT_REQUEST_SELECT` (never queries `email`, `location`, `hostelBlock`, `sessions`, or `accounts`).
  - Only invoked in [marketplace/[id]/page.tsx](file:///Users/Saswata007/Developer/Khoj/src/app/marketplace/[id]/page.tsx) when an authenticated non-owner views the listing—skipping unnecessary DB queries for anonymous visitors and listing owners.
  - Runs dynamically inside the `<Suspense>` boundary without caching private per-user state.

### Client UI & Confirmation Flow (`src/components/marketplace/ContactSellerAction.tsx`, `src/lib/contact-request-ui.ts`)
- **State Matrix on `/marketplace/[id]`:**
  - **Listing Owner:** Contact Seller UI is hidden; existing owner edit/manage controls remain intact.
  - **SOLD / REMOVED (no prior request):** New contact requests are blocked (`Sold — Item No Longer Available`).
  - **Anonymous Visitor (`ACTIVE` listing):** Renders `Sign in to contact seller` linking to `/login?redirectTo=%2Fmarketplace%2F<id>` validated via `sanitizeRedirectPath`.
  - **Authenticated Buyer (`ACTIVE` listing, no request):** Renders `Request Contact` CTA opening the dark Base UI `Dialog` displaying listing title, formatted INR price, seller display name/initials, and explicit non-disclosure consent notice (no unsupported message input).
  - **`PENDING`:** Renders `Request Sent — Awaiting Response` (`Pending` badge).
  - **`ACCEPTED`:** Renders `Request Accepted` with explicit disclosure notice clarifying that direct email/phone sharing is not yet available until a future consent-sharing schema migration.
  - **`REJECTED`:** Renders `Request Declined` (`Declined` badge) without allowing duplicate submissions.
- **API Integration & Recovery:**
  - Calls `POST /api/listings/[id]/contact-requests` with strict `{}` body and a synchronous `inFlightRef` double-submit guard.
  - Explicitly handles `201`, `400`, `401` (re-auth link), `403`, `404`, `409`, `429` (`Retry-After` cooldown feedback), and `500` sanitized errors.
  - On ambiguous network failures or `409` conflicts, `recoverExistingBuyerContactRequest` queries the scoped `GET /api/listings/[id]/contact-requests` endpoint and triggers `router.refresh()` before permitting another submission.

---

## 8. Instructions for Phase C Frontend Implementation (Incoming & Outgoing Dashboard)

1. Promote the `Contact Requests` slot in [WorkspaceShell.tsx](file:///Users/Saswata007/Developer/Khoj/src/components/layout/WorkspaceShell.tsx) to `/dashboard/contact-requests` and link the `/dashboard` Contact Requests summary card to it.
2. Build the authenticated inbox/sent tabs consuming `getIncomingContactRequests`, `getOutgoingContactRequests`, and `getContactRequestCounts`.
3. Render status badges (`Pending`, `Accepted`, `Declined`), seller **Accept** / **Decline** confirmation dialogs (`PATCH /api/contact-requests/[id]`), listing availability context (`Sold` / `Removed`), and clear consent-deferred messaging when `contactDisclosure.canRevealContact === false`.

---

## 9. Phase C: Contact Requests Dashboard (Implemented)

### Protected Dashboard & URL State

- Added `/dashboard/contact-requests` using the existing request-time `getCurrentUser()` authorization pattern inside a Suspense boundary. Anonymous visitors are redirected to `/login?redirectTo=/dashboard/contact-requests`.
- Incoming and Sent views use URL state (`tab=incoming|sent`, `status=PENDING|ACCEPTED|REJECTED`, `page=1..1000`) parsed by `src/lib/contact-request-dashboard.ts`. Defaults are canonical (`incoming`, `ALL`, page `1`) and filter/tab changes reset pagination.
- Server Components call `getIncomingContactRequests`, `getOutgoingContactRequests`, and `getContactRequestCounts` directly. Private session-dependent results are not cached.
- Added responsive inbox cards, loading skeletons, empty/error states, bounded pagination, listing availability context, and accessible tab/filter navigation.

### Incoming & Sent Request Presentation

- Incoming cards show the listing thumbnail, title, INR price, public buyer display identity, request date, status, listing availability, permitted listing link, and seller-only actions.
- Sent cards show the same listing context with the public seller identity. Accepted rows repeat the consent-deferred disclosure message; no email or phone data is queried or rendered.
- Status presentation maps `PENDING -> Pending` (amber), `ACCEPTED -> Accepted` (emerald), and `REJECTED -> Declined` (muted red). Removed listings do not link to the public detail route.

### Seller Decision Workflow

- `ContactRequestDecisionActions.tsx` uses Base UI confirmation dialogs, a synchronous `inFlightRef` duplicate guard, disabled/loading states, sanitized response messages, and `router.refresh()` after server-confirmed changes.
- Explicit handling covers `401`, `403`, `404`, `409`, `500`, and ambiguous network failures. A conflict or interrupted PATCH performs the participant-scoped `GET /api/contact-requests/[id]`; a terminal server state is treated as recovered success, while a still-pending request remains retryable.
- `ACTIVE` pending requests may be accepted or declined. `SOLD` pending requests expose Decline only. Removed requests expose no mutation controls. Backend seller ownership and atomic transition checks remain authoritative.

### Scoped Phase B Recovery Fix

- Added authenticated `GET /api/listings/[id]/contact-requests`, which calls `getBuyerContactRequestForListing(id, session.user.id)` and returns only that buyer+listing row (or `null`) with `Cache-Control: no-store`.
- `recoverExistingBuyerContactRequest` now uses this endpoint instead of fetching the first 50 outgoing records. Recovery is constant-scope, cannot miss older requests, and never enumerates unrelated request records.

### Navigation & Counts

- Activated Contact Requests in `WorkspaceShell`, `WorkspaceNav`, authenticated Navbar navigation/account menu, and mobile navigation.
- Added an incoming-pending badge distinct from total incoming and outgoing counts. The dashboard overview now links to the inbox and shows incoming requests awaiting response plus sent pending/accepted totals.
- Phase B listing states link directly to the corresponding Sent request status view.

### Phase C Regression Coverage

- Added `src/__tests__/contact-requests-dashboard.test.ts` and extended Phase A/B tests for protected access, scoped incoming/sent filters and pagination, count distinctions, seller-only controls, decision success/recovery, duplicate guards, scoped buyer recovery, privacy, navigation, loading, empty, and sanitized error states.

---

## 10. Phase D Prerequisites

Phase C intentionally does not change the database or reveal direct contact channels. Before a future contact-sharing Phase D:

1. Approve and apply an additive consent schema design (dedicated seller-approved contact channel/value, consent timestamp, response timestamp, and retention/revocation policy). Never repurpose the Better Auth login email implicitly.
2. Define whether rejected buyers may submit a later request. Supporting that behavior requires replacing `@@unique([listingId, requesterId])` with an approved pending-only uniqueness strategy.
3. Run live Neon concurrency checks for simultaneous create/decision operations and rate-limit row locking; automated tests currently mock those boundaries.
4. Complete browser E2E coverage for dialog focus management, keyboard operation, responsive layouts, refresh recovery, and Back/Forward URL state.
5. Decide whether notifications are in scope and, if so, add them through an explicit queued delivery design without placing credentials or external calls in render paths.

---

## 11. Phase D2: Secure Contact Disclosure Backend (Implemented Locally)

- Added the review-only additive migration `20261128210000_add_contact_disclosures` with `ContactChannel`, nullable legacy-compatible `decidedAt`, and a one-to-one encrypted `ContactDisclosure` record. The migration has not been applied to Neon or any database.
- New acceptance requires strict `{ status: "ACCEPTED", disclosure: { channel, value, consent: true } }`; rejection remains `{ status: "REJECTED" }` and forbids disclosure fields.
- Acceptance updates the request and creates AES-256-GCM ciphertext in one Serializable transaction. Ordinary request projections select disclosure metadata only and never select ciphertext or plaintext.
- Added participant-only, rate-limited `GET /api/contact-requests/[id]/contact-disclosure` and seller-only idempotent `DELETE` revocation. Revocation sets `revokedAt` and erases ciphertext, IV, and authentication tag.
- Removing a listing revokes and erases all active disclosures in the same listing-removal transaction. SOLD listings retain access until seller revocation; REMOVED listings never disclose.
- Legacy accepted requests remain accepted but undisclosed (`LEGACY_ACCEPTED_NO_CONSENT`); no historical consent or exact decision timestamps are invented.
- Fixed ambiguous decision recovery so an opposite terminal state is `CONFIRMED_OPPOSITE`, never successful confirmation of the requested action.
- Production activation is blocked pending managed secret/key strategy approval and live PostgreSQL migration/concurrency verification. See `docs/CONTACT_DISCLOSURE_SECURITY.md`.

---

## 12. Phase D3: Secure Contact Sharing UI (Implemented Locally)

### Seller Consent and Decision Recovery

- `ContactRequestDecisionActions.tsx` now presents the intended buyer and listing, a PHONE/WHATSAPP/EMAIL selector, a blank manual-entry field, channel-specific validation, privacy explanation, and an explicit unchecked consent checkbox. The authentication email is never queried or prefilled.
- Consent resets whenever the channel or value changes. `Accept & Share Contact` remains disabled until the value validates and consent is checked. The dialog explains that later revocation cannot remotely erase information already copied or saved.
- Acceptance sends `{ status: "ACCEPTED", disclosure: { channel, value, consent: true } }`; rejection sends only `{ status: "REJECTED" }`. The synchronous duplicate guard remains in place.
- A successful acceptance requires both `status: "ACCEPTED"` and active disclosure metadata (`AVAILABLE`, `canRevealContact: true`). Ambiguous failures perform a read-only participant-scoped recovery without retrying the PATCH. Opposite terminal states and accepted-without-active-disclosure states are errors, never false success.

### Intentional Reveal and Temporary Plaintext

- `ContactDisclosurePanel.tsx` is shared by accepted dashboard cards and the buyer’s listing-detail state. Initial server/SSR props contain metadata only: channel, consent/revocation state, timestamps, and safe copy.
- Plaintext is requested only after an intentional `Reveal Contact` click through `GET /api/contact-requests/[id]/contact-disclosure` with `cache: "no-store"`. Response channel/value/href fields are validated together before a clickable action is rendered.
- Revealed information exists only in transient component state. Hide, confirmed revocation, lifecycle state changes, navigation/unmount, and removed listings clear it. AbortController plus a generation guard prevents a late response from repopulating cleared data.
- Buyer and seller can copy the value or use the exact channel action: WhatsApp HTTPS, telephone, or encoded mailto. Nothing is written to browser storage, route/query state, logs, analytics, or unrelated DTOs.

### Seller Revocation and Lifecycle States

- Sellers with AVAILABLE disclosure see the shared channel, consent timestamp, active status, optional reveal, and a guarded `Revoke Access` action.
- The accessible confirmation states that future Khoj access is blocked, active encrypted payload bytes are erased, prior copies cannot be remotely erased, and revocation is permanent for the MVP.
- A confirmed DELETE clears any revealed value and refreshes request-time server state. Ambiguous failures recover only when the ordinary request DTO confirms REVOKED.
- AVAILABLE, REVOKED, LEGACY_ACCEPTED_NO_CONSENT, REQUEST_REJECTED, and PENDING seller-response states use backend enum/DTO contracts. SOLD preserves active accepted disclosure; REMOVED never reveals.

### Phase D3 Regression Coverage and Verification Boundary

- Added focused frontend tests for blank/manual input, channel validation, explicit/resetting consent, exact accept/reject payloads, active-disclosure confirmation, opposite-terminal recovery, explicit no-store reveal, no automatic plaintext fetch, safe links, rate-limit/sanitized errors, revocation/recovery, legacy/revoked presentation, SSR privacy, and client-memory/race guards.
- Existing backend tests continue to cover participant authorization, third-party denial, buyer revocation denial, atomic acceptance/revocation, persistent reveal rate limits, removed listings, and legacy accepted records.
- The complete local suite now passes 259 tests across 20 test files.
- Automated SSR and mocked-fetch coverage is not live browser proof. The complete two-account keyboard, focus, clipboard, external-link, lifecycle, and response-race checklist is maintained in `docs/CONTACT_DISCLOSURE_SECURITY.md`.
- Phase D4 successfully applied the `20261128210000_add_contact_disclosures` migration to the isolated Neon testing branch (`dev-phase-d4-disclosures`), leaving production activation blocked on managed KMS/secret policy, PostgreSQL concurrency verification, and manual two-account browser QA.

---

## 13. Phase E1: In-App Notifications & Derived Activity Feed (Implemented Locally)

- Added a server-only derived activity feed service (`src/lib/services/notifications.ts`) backed exclusively by `ContactRequest` and `ContactDisclosure` projections without altering `prisma/schema.prisma`.
- Exposed authenticated, non-cached `GET /api/notifications` (`src/app/api/notifications/route.ts`) returning derived events (`CONTACT_REQUEST_RECEIVED`, `CONTACT_REQUEST_ACCEPTED`, `CONTACT_REQUEST_DECLINED`, `CONTACT_DISCLOSURE_REVOKED`), `pendingIncomingCount`, counts, and bounded pagination.
- Added `NotificationBell` (`src/components/notifications/NotificationBell.tsx`) to `Navbar.tsx` with a strictly labeled pending-incoming badge, explicit refresh, Escape/outside-click handling, and loading/empty/error states without interval polling.
- Added `/dashboard/notifications` (`src/app/dashboard/notifications/page.tsx`) inside `WorkspaceShell` (`active="notifications"`) and wired `Notifications` into `WorkspaceShell`, `WorkspaceNav`, the account dropdown, and the mobile navigation drawer.
- Documented the architecture, bounded `250`-row-per-side source scan window, and proposed future persistent `notifications` SQL migration in `docs/NOTIFICATIONS_HANDOFF.md`.

---

## 14. Phase E2 & E3: Final Security Review, Hardening & Closure

- Audited Day 5 authentication/authorization, participant scoping, rate limiting, atomic acceptance/revocation, AES-256-GCM key validation and AAD binding, plaintext isolation, safe contact URLs, notification scoping, and ambiguous network failure recovery.
- Hardened two confirmed gaps during final audit:
  1. Added `ownerUserId` state scoping in `NotificationBell.tsx` plus `key={user.id}` in `Navbar.tsx` so rapid account transitions never retain or display another user's notification activity or pending counts.
  2. Added monotonic `revokedAt >= consentedAt` timestamp clamping inside `revokeContactDisclosure()` (`src/lib/services/contact-requests.ts`) to prevent PostgreSQL check constraint `23514` errors under minor multi-instance clock skew (while keeping `listings.ts` removal clock-skew documented cleanly in `docs/CONTACT_DISCLOSURE_SECURITY.md`).
- Verified all 21 Vitest files (269 mocked automated tests), Prisma schema validation, TypeScript strict checking, ESLint, and Next.js 16 Turbopack build cleanly using isolated CI placeholders.
- Consolidated Day 7 live QA prerequisites into `docs/DAY7_MANUAL_QA_CHECKLIST.md` and Day 6 preparation handoff into `docs/DAY6_LOST_FOUND_HANDOFF.md`.

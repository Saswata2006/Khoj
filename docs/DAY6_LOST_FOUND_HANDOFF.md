# Khoj — Day 6 Preparation Handoff: Lost & Found & Ownership Claims

This handoff captures the architectural contracts and extension seams verified in the repository at the close of Day 5 so Day 6 can implement Lost & Found and ownership claims cleanly without breaking Marketplace isolation or privacy guarantees.

---

## 1. Existing Schema Foundations (`prisma/schema.prisma`)

- **Listing Types (`ListingType`):** `SALE`, `LOST`, `FOUND`. Marketplace services (`src/lib/services/listings.ts`, `src/lib/services/contact-requests.ts`) strictly scope to `type: "SALE"`, keeping `LOST` and `FOUND` completely isolated today.
- **Listing Statuses (`ListingStatus`):** `ACTIVE`, `SOLD`, `RESOLVED`, `REMOVED`. Lost & Found flows will transition active posts (`ACTIVE`) to `RESOLVED` upon verified handoff/recovery (or `REMOVED` on owner/admin deletion).
- **Nullable Price (`Listing.price Decimal?`):** Day 6 schemas and services MUST enforce `price: null` (or omit price) for `LOST` and `FOUND` items rather than accepting/rendering INR marketplace pricing.
- **Claim Model (`Claim` + `ClaimStatus`):**
  - Fields: `id`, `listingId`, `claimantId`, `proof` (`@db.Text`), `status` (`PENDING` | `APPROVED` | `REJECTED`), `createdAt`, `updatedAt`.
  - Constraint: `@@unique([listingId, claimantId])` prevents duplicate ownership claims by the same user on one listing.

---

## 2. Implementation Plan Across Required Workflows

1. **Lost Item Posts (`type: "LOST"`) & Found Item Posts (`type: "FOUND"`)**
   - Create dedicated Zod schemas (`src/lib/validators/lost-found.ts` with `.strict()`) requiring `title`, `description`, `category`, `location` (last seen / recovery location), optional `condition` for `FOUND`, and forbidding positive `price`.
   - Create `src/lib/services/lost-found.ts` (`import "server-only"`) enforcing `type: { in: ["LOST", "FOUND"] }` so Marketplace `SALE` listings cannot be mutated via Lost & Found endpoints and vice versa.
   - Expose `/lost-and-found`, `/lost-and-found/create`, `/lost-and-found/[id]`, and API routes under `/api/lost-found/**` wrapped in `<Suspense>` + `getCurrentUser()` / `requireUser()`.
2. **Image Uploads**
   - Reuse the existing bounded streaming ingestion, `sharp` decompression bomb protection (`25 MP`), EXIF stripping, and environment-scoped Cloudinary signed uploader (`src/lib/services/listing-images.ts`, `src/lib/cloudinary.ts`, `khoj/<env>/listings/<listingId>`), relaxing only the `type === "SALE"` guard cleanly via parameterized allowed listing types for authorized owners.
3. **Search & Filters**
   - Reuse the URL-synchronized filter architecture (`q`, `type=ALL|LOST|FOUND`, `category`, `location`, `sort=newest|oldest`, bounded `page`/`limit`) without price range controls (`minPrice`/`maxPrice`). Use lightweight public card projections omitting private poster `email` and `hostelBlock`.
4. **Ownership Claim Submission (`POST /api/lost-found/[id]/claims`)**
   - Require `requireUser()`, block self-claims (`listing.userId === claimantId`), require `listing.status === "ACTIVE"` and `type` in `["LOST", "FOUND"]`, validate concise non-empty `proof`, enforce rate limits via `src/lib/rate-limit.ts`, and handle `@@unique([listingId, claimantId])` conflicts cleanly (`409`). Keep claimant `proof` private between claimant and listing owner!
5. **Claim Review & Decisions (`PATCH /api/claims/[id]`)**
   - Strictly listing-owner-only inside `Serializable` transactions transitioning `PENDING -> APPROVED | REJECTED`.
   - Decide explicitly whether approving one claim automatically transitions/rejects competing `PENDING` claims or requires an explicit resolution step, and whether contact sharing after approval reuses an encrypted/consented channel pattern similar to `ContactDisclosure`.
6. **Item Resolution (`PATCH /api/lost-found/[id]`)**
   - Allow listing owner (`ACTIVE -> RESOLVED`) once the item is reclaimed/returned, blocking new claims (`409`) while preserving historical claim outcomes for auditability.
7. **Claim Notification Events (`src/lib/notifications/registry.ts`)**
   - Day 5 Phase E1 already reserved `LOST_FOUND_CLAIM_SUBMITTED`, `LOST_FOUND_CLAIM_APPROVED`, and `LOST_FOUND_CLAIM_REJECTED` under domain `LOST_AND_FOUND` plus category filter `"LOST_AND_FOUND"`.
   - Plug a `getClaimNotifications(userId)` helper into `src/lib/services/notifications.ts` querying bounded recent `Claim` records with safe projections (never exposing claimant `proof` text, emails, or encrypted fields), and add corresponding icon/copy mappings in `NotificationFeedList.tsx` and `notifications-ui.ts`.

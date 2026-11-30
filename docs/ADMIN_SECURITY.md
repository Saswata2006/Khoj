# Khoj admin security and metric definitions

## Phase A boundary

Day 7 Phase A is a read-only administration surface. It adds no schema, migration, API, role-management action, report transition, listing moderation mutation, disclosure reveal, or ownership-proof access.

The `/admin` layout calls `requireAdmin()` before rendering protected navigation. Every exported admin data-access function independently calls `requireAdmin()` before querying Prisma. `requireAdmin()` first validates the Better Auth session and then reads the user's current role from the database by session user ID. The database role is authoritative, so a stale session claiming `ADMIN` loses access immediately after database demotion. There is no client-controlled role input and no Phase A administrator-promotion path.

Admin data access is implemented in the server-only `src/lib/services/admin.ts` data layer. Pages call it directly from React Server Components, so no public read API was required. Queries are request-scoped through session headers and are not placed in a shared application cache.

## Privacy-minimal projections

The management views intentionally exclude:

- user email addresses, hostel/location fields, images, sessions, tokens, accounts, OTP/verification records and authentication-provider fields;
- listing descriptions, locations, images and disclosure relationships;
- claim ownership proof and all claim disclosure payload/metadata;
- Marketplace contact values and encrypted disclosure payload/metadata;
- report descriptions, which remain reserved for the explicitly designed Phase B review workflow.

The user list exposes display name, role, email-verification boolean, creation date and aggregate participation counts. The listing list exposes lifecycle metadata, owner display name and relation counts. The report queue exposes reason, status, submission date, reporter display name and minimal listing identity. Empty names use a neutral label and are never replaced with an email address.

## Metric definitions

| Metric | Definition |
| --- | --- |
| Registered users | Count of all `User` rows. |
| Verified users | Users with `emailVerified = true`. This is a boolean aggregate; email addresses are not selected. |
| Marketplace status | `Listing.type = SALE`, grouped by actual `ListingStatus`; the UI reports ACTIVE, SOLD and REMOVED. |
| Lost & Found status | `Listing.type IN (LOST, FOUND)`, grouped by actual status; the UI reports ACTIVE, RESOLVED and REMOVED. |
| Actionable contact requests | PENDING requests whose parent is an ACTIVE SALE listing. |
| Actionable claims | PENDING claims on an ACTIVE LOST/FOUND listing where no APPROVED claim exists. |
| Reports | Counts grouped by PENDING, REVIEWED and DISMISSED. No unsupported moderation state is invented. |
| Seven-day activity | UTC day buckets derived only from reliable `createdAt` columns for users, SALE listings, LOST/FOUND posts, contact requests, claims and reports. Status changes are not presented as creation activity. |

The seven-day query uses PostgreSQL database time and the schema's UTC timestamp storage convention. It produces seven deterministic day buckets, including zero-activity days.

## Search, filtering and pagination

All service inputs are parsed by strict Zod schemas. Search is trimmed and capped at 80 characters. Pages are bounded to 1–10,000 and page size to 1–50, with a Phase A UI default of 20. Results use deterministic `createdAt DESC, id DESC` ordering.

- Users: display-name search, role filter and verification filter.
- Listings: title search, type filter and status filter.
- Reports: reason/listing-title search and report-status filter.

Invalid or duplicate URL values are normalized to safe defaults before the strict service boundary. Database errors are represented by generic UI copy; raw errors and query details are not sent to the browser.

## Verification limits

Automated tests mock Prisma and authentication. They verify current-role authorization, stale-session demotion protection, aggregate mapping, actionable definitions, bounded pagination, deterministic sorting and privacy projections. They do not establish production database performance, role-change behavior across multiple deployed instances, real PostgreSQL aggregate correctness, browser accessibility, or live authorization behavior.

The Phase A isolated suite passed 324 tests across 29 files. Prisma generation/validation, TypeScript, ESLint, Turbopack production compilation, generated route checks, all 37 page-generation steps and `git diff --check` also passed with inert placeholders and no project `.env`. These results do not close any live database or browser checklist item.

## Phase B implementation status

Phase B2 implements authenticated listing reporting, protected report review/decision APIs, direct administrative listing removal, append-only `ModerationAction` audit logging, atomic disclosure invalidation, and derived moderation notifications (see [MODERATION_DESIGN.md](MODERATION_DESIGN.md)).

- Summary tables (`/admin/reports`, `/admin/listings`) retain strict privacy-minimal projections; report `description` and `legacyReason` are loaded only intentionally via `GET /api/admin/reports/[id]`.
- `listAdminReports()` uses enum-safe matching (`matchReportReasonsForSearch`) alongside `legacyReason` and `listing.title` searches.
- Administrators remain strictly isolated from `Claim.proof` (including Phase C2 `encryptedProof` / key metadata), `ContactDisclosure`, and `ClaimDisclosure` plaintext/ciphertext payloads and user authentication emails/locations. `ADMIN` role alone grants zero access to ownership evidence (`403` on non-participant `GET /api/claims/[id]`).
- Migration `20261130130000_add_moderation_reports_audit` was applied and catalog-verified on 30 November 2026 exclusively on disposable Neon branch `dev-phase-d4-disclosures` (`khoj`); production remains untouched. Catalog checks confirmed `moderation_actions`, `ReportReason`, `ModerationActionType`, `reports_description_length_trigger`, `reports_terminal_status_trigger`, `moderation_actions_append_only_trigger`, restrictive audit FKs, indexes, and intact disclosure tables. Write-based live concurrency/trigger/rollback tests remain pending separate approval.

# Khoj — 7-Day Implementation Roadmap

> **Tagline:** Find it. Sell it. Reclaim it.
> **Scope:** Community marketplace and lost & found platform open to anyone with a valid email address (supporting local neighborhoods and campus communities).

---

## Roadmap Overview

```mermaid
flowchart TD
    Day1["Day 1: Foundation & DB (Completed)"]
    Day2["Day 2: Better Auth OTP, Dashboard & Profile (Completed)"]
    Day3["Day 3: Marketplace CRUD, Cloudinary & UI (Implemented; Live Tests Deferred)"]
    Day4["Day 4: Advanced Search, Filters, Optimization & CI (Implemented; Index Approval Pending)"]
    Day5["Day 5: Contact Requests, Encrypted Disclosures, Dark V2 UI & Notifications (Implemented; Live QA Deferred)"]
    Day6["Day 6: Lost & Found & Ownership Claims (Code Complete)"]
    Day7["Day 7: Admin Moderation, Live Testing & Deployment (Planned)"]

    Day1 --> Day2
    Day2 --> Day3
    Day3 --> Day4
    Day4 --> Day5
    Day5 --> Day6
    Day6 --> Day7
```

---

## Daily Schedule & Deliverables

### Day 1: Project Foundation & Database Integration (COMPLETED)
- [x] Initialized Next.js 16 (Turbopack, Cache Components) with TypeScript and Tailwind CSS v4.
- [x] Configured Prisma ORM (v7.10.1) with `@prisma/adapter-neon` singleton (`src/lib/prisma.ts`).
- [x] Designed business models (`Listing`, `ListingImage`, `Claim`, `ContactRequest`, `Report`) and applied initial migration `20261126212211_init`.
- [x] Built `/api/health` (`SELECT 1`) and responsive branded landing page.

---

### Day 2: Public Email OTP Authentication, Dashboard & Profile (COMPLETED)
- [x] Integrated Better Auth (`1.7.28`) with the `emailOTP` plugin (6-digit OTP, 5-minute expiry, max 3 attempts, `resendStrategy: "rotate"`, keyed HMAC-SHA256 OTP hashing via `OTP_HASH_SECRET`).
- [x] Configured Nodemailer Gmail SMTP transporter (`port 587`, `requireTLS: true`) — *live OTP delivery pending end-to-end verification*.
- [x] Implemented persistent atomic PostgreSQL rate limiting (`60s` cooldown, `5/hr/email`, `10/hr/IP` send, `20/hr/IP` verify).
- [x] Applied migration `20261127110932_add_authentication` (`Session`, `Account`, `Verification`, `RateLimit`, `USER` role default, boolean `emailVerified`, `location`).
- [x] Implemented `/login` and `/verify` passwordless UI, `/dashboard`, `/profile`, `/api/profile`, protected `/admin`, and session-aware `Navbar`.
- [x] Rebranded landing page and docs for public community use (retaining campus communities as an optional use case).

---

### Day 3: Marketplace Buy & Sell Engine (IMPLEMENTED — Live Integration Deferred)
- [x] Marketplace REST CRUD APIs & service layer (`SALE`-scoped, `Serializable` ownership & status guards, seller privacy projections).
- [x] Cloudinary signed upload & deletion pipeline with `sharp` pixel decoding, decompression bomb cap (`25 MP`), metadata stripping, bounded streaming (`3 MiB`), and environment namespace isolation (`khoj/development|preview|production`).
- [x] Protected Create/Edit UI (`/marketplace/create`, `/marketplace/[id]/edit`), public browse (`/marketplace`), product details (`/marketplace/[id]`), and protected `/dashboard/listings`.
- [ ] Manual end-to-end verification against live Neon DB & Cloudinary (`docs/DAY3_TESTING_CHECKLIST.md`).

---

### Day 4: Advanced Search, Filters, Optimization & CI (IMPLEMENTED — Index Approval & Remote CI Pending)
- [x] **Phase A — Search Backend:** Strict `.strict()` Zod query validation (`q`, `category`, `condition`, `minPrice`, `maxPrice`, `location`, `sort`, `page`, `limit`) and deterministic tie-breaker sorting (`newest`, `oldest`, `price_asc`, `price_desc`).
- [x] **Phase B — Search & Filter UI:** Responsive `/marketplace` search bar (`400ms` debounce + `Enter`/Clear), Desktop left sidebar & Mobile Base UI `Sheet` filter drawer, applied filter chips, sorting selector, URL query synchronization, and footer category links.
- [x] **Phase C — Database Audit & Optimization:** Added lightweight card projection (`getPublicMarketplaceListingCards`), deterministic `getUserMarketplaceListings` ordering, benchmarking plan, and review-only index proposal (`docs/DAY4_INDEX_MIGRATION_PROPOSAL.sql`).
- [x] **Phase D — GitHub Actions CI:** Added `.github/workflows/ci.yml` (`Khoj CI`) with Node `22.14.0`, `npm ci`, `prisma generate`, `prisma validate`, `tsc --noEmit`, `lint`, `test`, and `build`.
- [ ] Approve and benchmark proposed PostgreSQL composite/`pg_trgm` indexes on Neon development branch, and verify first remote GitHub Actions CI run after push.

---

### Day 5: Private Contact Requests, Consented Disclosures & Notifications (IMPLEMENTED — Live QA & Production KMS Deferred)
- [x] **Phase A & B — Contact Request Backend & Listing CTA:** Scoped buyer initiation (`ACTIVE` `SALE` listings), PostgreSQL IP/user rate limits, duplicate blocking, and safe login return-URL handling.
- [x] **Premium Dark V2 Redesign:** Elevated visual design system (`docs/DESIGN_SYSTEM.md`), `WorkspaceShell`, and responsive components across all routes.
- [x] **Phase C & D1–D4 — Dashboard, AES-256-GCM Disclosure & Revocation:** Incoming/Sent dashboard, explicit seller consent dialog, versioned AES-256-GCM encryption with AAD participant binding, `no-store` intentional reveal into component memory, terminal revocation with ciphertext erasure, atomic listing-removal disclosure cleanup, and migration `20261128210000_add_contact_disclosures` applied to disposable Neon branch `dev-phase-d4-disclosures`.
- [x] **Phase E1–E3 — Derived Notifications, Security Audit & Closure:** Pending-incoming `NotificationBell`, `/dashboard/notifications` activity feed, account-switch state isolation, database-time monotonic revocation, and 315 mocked automated tests across 28 files.
- [ ] Complete KMS provisioning, production `contact_disclosures` migration, and consolidated browser/PostgreSQL QA (`docs/DAY7_MANUAL_QA_CHECKLIST.md`).

---

### Day 6: Lost & Found, Ownership Claims & Recovery Coordination (CODE COMPLETE — Production Verification Deferred)
- [x] Dedicated LOST/FOUND creation, discovery, owner lifecycle, image pipeline, and dashboards isolated from SALE Marketplace behavior.
- [x] Private ownership claims with self/duplicate prevention, participant-only evidence retrieval, reporter-only decisions, atomic competing rejection, and actionable counts.
- [x] Additive `ClaimDisclosure` migration with nullable `Claim.decidedAt`, one-approved-claim index, integrity triggers, seven-day AES-256-GCM contact sharing, revocation/expiry/closure erasure, and bounded cleanup target.
- [x] Claims dashboard, account-isolated client state, ambiguous-response recovery, and Marketplace/Lost & Found derived notifications.
- [x] Disposable-Neon migration rehearsal and catalog verification for all four migrations.
- [ ] Encrypt/backfill/erase plaintext ownership proof and complete live PostgreSQL, browser, key-management, cleanup-scheduler, retention, and backup verification before production.

---

### Day 7: Admin Moderation, Live Testing & Deployment (PLANNED)
- [ ] Implement the phased admin, reporting, proof-encryption, cleanup, production-readiness, and deployment sequence in `docs/DAY7_ADMIN_DEPLOYMENT_HANDOFF.md`.
- [ ] Execute `docs/DAY7_MANUAL_QA_CHECKLIST.md` against disposable services before any production approval.

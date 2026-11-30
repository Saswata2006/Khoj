# Khoj

[![Khoj CI](https://github.com/Saswata2006/Khoj/actions/workflows/ci.yml/badge.svg)](https://github.com/Saswata2006/Khoj/actions/workflows/ci.yml)

> **Find it. Sell it. Reclaim it.**

A community marketplace to buy and sell pre-owned items, report lost belongings, and reconnect people with what matters.

---

## 1. Project Overview

**Khoj** replaces chaotic group chats and unstructured classifieds with a dedicated marketplace and lost & found web application open to anyone with a valid email address (including local neighborhoods and college campuses).

What users can do across implemented and planned modules:
- **Sign in passwordlessly (Implemented)** using any valid personal or institutional email via a 6-digit email OTP.
- **Manage profile & dashboard (Implemented)** with display name, general location, and optional campus/hostel info.
- **Buy, sell, and discover pre-owned items (Implemented)** with `/marketplace` keyword search (`q`), category/condition/INR price/location filters, server sorting, Cloudinary signed image uploads, `/marketplace/[id]` details, and `/dashboard/listings` owner controls (*live Neon/Cloudinary E2E testing deferred*).
- **Automated CI Quality Gates (Implemented)** via GitHub Actions ([Khoj CI](file:///Users/Saswata007/Developer/Khoj/.github/workflows/ci.yml)) running schema, TypeScript, ESLint, Vitest, and Next.js production builds on pull requests and branch pushes (*remote workflow status reflects runs once pushed to GitHub*).
- **Private buyer-seller contact requests & consented disclosure (Implemented)** via `/marketplace/[id]` inquiry actions, `/dashboard/contact-requests` inbox/sent tabs, AES-256-GCM encrypted `ContactDisclosure` sharing (`PHONE`, `WHATSAPP`, `EMAIL`), explicit revocation, and listing-removal erasure (*live Neon race tests, KMS setup, and two-account browser QA deferred*).
- **Derived in-app notifications (Implemented)** via the authenticated `NotificationBell` (accurate pending-action badge, explicit refresh, loading/empty/error states) and `/dashboard/notifications` for Marketplace and Lost & Found claim activity (*no persistent unread table*).
- **Lost & Found, ownership claims, and encrypted recovery coordination (Implemented — Day 6)** with isolated LOST/FOUND workflows, participant-only encrypted evidence review, atomic claim decisions, optional finder-consented seven-day AES-256-GCM contact sharing, terminal revocation/closure erasure, and a protected claims dashboard (*production key management and remaining browser/rehearsal gates are documented in the release checklist*).
- **Admin moderation and scheduled security maintenance (Implemented — Day 7)** with database-authoritative admin access, append-only moderation audit records, bounded cleanup, and a protected cron endpoint. Production release remains blocked by the unchecked [release checklist](docs/PRODUCTION_RELEASE_CHECKLIST.md) gates.

> **Trust note:** Email OTP verification confirms control of an email inbox and enables account accountability, **not** personal identity verification or transaction guarantees.

---

## 2. Architecture

```mermaid
flowchart TD
    subgraph Client["Client Tier (Next.js App Router — Premium Dark V2)"]
        Landing["Public Pages & Search (/marketplace, /marketplace/[id], /login, /verify)"]
        ProtectedUI["Protected Workspace (/dashboard, /dashboard/listings, /dashboard/contact-requests, /dashboard/notifications, /profile, /admin)"]
        BellUI["NotificationBell & Disclosure Reveal (in-memory only)"]
        AuthClient["Better Auth Client (src/lib/auth-client.ts)"]
    end

    subgraph Server["Application Server (Next.js 16 + Cache Components)"]
        AuthAPI["Better Auth Handler (/api/auth/[...all])"]
        MarketplaceAPI["Marketplace Search & Image APIs (/api/listings, /api/listings/[id]/images)"]
        ContactAPI["Contact Request & Disclosure APIs (/api/listings/[id]/contact-requests, /api/contact-requests/**)"]
        NotifAPI["Derived Notifications API (/api/notifications)"]
        ProfileAPI["Protected Profile API (/api/profile)"]
        HealthAPI["Health Check API (/api/health)"]
        AuthZ["Server Authorization (src/lib/authorization.ts)"]
        CryptoMod["AES-256-GCM Disclosure Crypto (src/lib/contact-disclosure-crypto.ts)"]
        ImageSanitizer["Sharp Decoder & Cloudinary Signer (src/lib/image-sanitizer.ts, cloudinary.ts)"]
        EmailSvc["Nodemailer STARTTLS Service (src/lib/email.ts)"]
        RateLimiter["Atomic PostgreSQL Rate Limiter (src/lib/rate-limit.ts)"]
    end

    subgraph Persistence["External & Data Tier"]
        DB[("Neon PostgreSQL (users, sessions, verifications, rate_limits, listings, listing_images, contact_requests, contact_disclosures, claims, reports)")]
        CDN["Cloudinary CDN (khoj/<env>/listings/*)"]
    end

    Landing --> AuthClient
    Landing --> MarketplaceAPI
    ProtectedUI --> AuthZ
    ProtectedUI --> ProfileAPI
    ProtectedUI --> MarketplaceAPI
    ProtectedUI --> ContactAPI
    ProtectedUI --> NotifAPI
    BellUI --> NotifAPI
    BellUI --> ContactAPI
    AuthClient --> AuthAPI
    AuthAPI --> RateLimiter
    AuthAPI --> EmailSvc
    AuthAPI --> DB
    MarketplaceAPI --> AuthZ
    MarketplaceAPI --> ImageSanitizer
    ImageSanitizer --> CDN
    MarketplaceAPI --> DB
    ContactAPI --> AuthZ
    ContactAPI --> RateLimiter
    ContactAPI --> CryptoMod
    ContactAPI --> DB
    NotifAPI --> AuthZ
    NotifAPI --> DB
    ProfileAPI --> AuthZ
    ProfileAPI --> DB
    HealthAPI --> DB
```

---

## 3. Current Implementation Status (Day 1 – Day 7 Code Complete)

| Component / Feature | Status | Notes |
| :--- | :--- | :--- |
| **Next.js 16 (Turbopack, Cache Components) & React 19** | Implemented | App Router, `<Suspense>` streaming, `next/image` scoped Cloudinary `remotePatterns` |
| **Premium Dark V2 Design System (Tailwind CSS v4)** | Implemented | `#09090B` canvas, `#111113` cards, `#10B981` emerald accent, shadcn/ui + Base UI + Motion |
| **Prisma 7 & Neon Driver Adapter** | Implemented | `@prisma/adapter-neon` singleton (`DATABASE_URL` runtime, `DIRECT_URL` CLI) |
| **Database Schema & Migrations** | Disposable Branch Applied | Seven migrations through `20261130180000_enforce_encrypted_claim_proof` applied and catalog-verified only on `dev-phase-d4-disclosures`; production unmigrated |
| **Better Auth + 6-Digit Email OTP** | Implemented | Passwordless only, HMAC-SHA256 keyed OTP storage, 5-min expiry, max 3 attempts |
| **PostgreSQL Atomic Rate Limiting** | Implemented | Auth OTP limits, contact-request IP/user limits, and contact-disclosure reveal limits |
| **Gmail SMTP Transport (STARTTLS 587)** | Implemented | Live email delivery pending manual verification |
| **Marketplace CRUD, Search, Filters & Cloudinary** | Implemented | `SALE`-scoped APIs, `sharp` 25 MP validation/EXIF strip, URL-synced search & filters |
| **Private Contact Requests & Encrypted Disclosure** | Implemented | Explicit consent dialog, AES-256-GCM AAD encryption, no-store reveal, terminal revocation & listing-removal erasure |
| **Derived In-App Notifications & Bell** | Implemented | Marketplace and claim events, separate pending-action counts, and independently bounded 250-row source scans |
| **Lost & Found, Claims & Recovery Coordination** | Implemented | LOST/FOUND CRUD/images, private claims, one approved claim, encrypted optional recovery contact, claims dashboard, closure invalidation |
| **PostgreSQL Search Index Proposal & Benchmarks** | Proposal Only | Review-only SQL in `docs/DAY4_INDEX_MIGRATION_PROPOSAL.sql`; benchmarking & approval pending |
| **GitHub Actions CI (`.github/workflows/ci.yml`)** | Configured | Sequential schema/type/lint/test/build workflow with non-sensitive CI placeholders |
| **Automated Test Suite (Vitest)** | Passing (Mocked) | 33 test files, 362 tests mocking Prisma, Better Auth, Nodemailer, Cloudinary (`sharp` on synthetic buffers) |
| **Live Integration, KMS & Two-Account QA** | Deferred | Consolidated in [Day 7 Manual QA Checklist](file:///Users/Saswata007/Developer/Khoj/docs/DAY7_MANUAL_QA_CHECKLIST.md) |
| **Day 6: Lost & Found & Ownership Claims** | Code Complete | Security-reviewed implementation documented in [Day 6 Handoff](file:///Users/Saswata007/Developer/Khoj/docs/DAY6_LOST_FOUND_HANDOFF.md) |
| **Day 7: Admin Moderation & Release Hardening** | Implemented / Release Blocked | Admin views, moderation, encrypted proof lifecycle, cleanup, and release guards implemented; manual QA and operational gates remain open |

---

## 4. Known Technical Limitations & Deferred Verification

- **Live End-to-End Integration & Production Blockers:** Automated tests mock PostgreSQL, Better Auth, SMTP, and Cloudinary. Live OTP email delivery, real Cloudinary uploads/deletions, PostgreSQL `Serializable` lock/rollback/trigger races, two-account contact-disclosure QA, and production KMS key management remain unverified/unapproved; follow [Day 7 Manual QA Checklist](file:///Users/Saswata007/Developer/Khoj/docs/DAY7_MANUAL_QA_CHECKLIST.md) before launch.
- **Database Index Approval & Benchmarking Pending:** [DAY4_INDEX_MIGRATION_PROPOSAL.sql](file:///Users/Saswata007/Developer/Khoj/docs/DAY4_INDEX_MIGRATION_PROPOSAL.sql) proposes partial composite B-tree and `pg_trgm` GIN indexes for active marketplace queries. No live `EXPLAIN (ANALYZE, BUFFERS)` benchmarks or DDL changes have been run or approved yet.
- **Notification Feed History Window:** Derived notifications use independent 250-row windows for incoming/outgoing Marketplace requests, claim submissions, claim decisions, and claim disclosures without durable unread tracking.
- **Sensitive Evidence and Key Management:** New ownership proofs use an enforced AES-256-GCM envelope and the disposable database has no legacy plaintext rows. Existing non-empty databases still require the reviewed transitional migration/backfill procedure. Development/testing keys are not production keys; managed key purposes, rotation/recovery, retention, and backup approval remain mandatory.
- **Concurrent Prisma Queries:** `Promise.all([findMany, count])` overlaps two separate Prisma/Neon queries concurrently to reduce wall-clock wait time vs sequential execution, rather than executing as a single combined SQL round trip.
- **Duplicate Listings & Refresh Recovery:** Client `inFlightRef`, `createdListingId` state, and tab-scoped `sessionStorage` recovery prevent double clicks and single-tab refresh duplicates during partial image upload failures, while durable cross-device idempotency requires a future `idempotencyKey` migration.
- **Orphan Remote Assets & Partial Visibility:** Listings become `ACTIVE` before image uploads finish (no `DRAFT` state yet), and transient Cloudinary delete failures require periodic asset reconciliation.

---

## 5. Technology Stack

- **Runtime:** Node.js `22.x` (`>=22.12.0 <23` via `package.json` `engines`, pinned `22.14.0` in CI)
- **Framework:** Next.js 16.4.6 (App Router, Turbopack, Cache Components)
- **Language:** TypeScript 5 (strict)
- **Auth:** Better Auth 1.7.28 (`emailOTP` plugin, HMAC-SHA256 OTP hashing, `prismaAdapter`, `nextCookies`)
- **Email:** Nodemailer (SMTP port 587 STARTTLS)
- **Media & Image Processing:** Cloudinary Node.js SDK + `sharp` (`0.35.5` runtime dependency)
- **Styling:** Tailwind CSS 4 + shadcn/ui + Base UI + Lucide React
- **Database:** Neon PostgreSQL + Prisma 7.10.1 + `@prisma/adapter-neon`
- **Validation & Testing:** Zod 4.6, Vitest 5.1

---

## 6. Continuous Integration (GitHub Actions)

The CI workflow is defined in [ci.yml](file:///Users/Saswata007/Developer/Khoj/.github/workflows/ci.yml) (`Khoj CI`).

### Triggers & Guardrails
- **Triggers:** `push` to `main`, `feat/**`, `fix/**`, and `chore/**`; `pull_request` targeting `main`.
- **Runner & Security:** `ubuntu-latest`, Node.js `22.14.0` with `actions/setup-node@v4` (`cache: "npm"`), `permissions: { contents: read }`, concurrency cancellation per ref, `timeout-minutes: 15`, and no deployment jobs or privileged `pull_request_target` triggers.

### Quality Gates (Strict Sequential Fail-Fast)
1. `npm ci` — clean deterministic dependency install (including Linux native `sharp` binaries via `package-lock.json`)
2. `npx prisma generate` — generates Prisma Client cleanly from `prisma/schema.prisma`
3. `npx prisma validate` — checks Prisma schema validity
4. `npx tsc --noEmit` — verifies strict TypeScript compilation
5. `npm run lint` — runs ESLint (`eslint-config-next`)
6. `npm run test` — runs Vitest unit, API contract, search UI, and SSR suites (including real `sharp` image buffer tests)
7. `npm run build` — validates full Next.js 16 production compilation and route generation

### Safe CI Environment Strategy
- CI runs with **non-sensitive placeholder variables only** (`DATABASE_URL`, `DIRECT_URL` pointing to `127.0.0.1:5432`, non-secret `BETTER_AUTH_SECRET` and 32+ char `OTP_HASH_SECRET` strings, `localhost` app URLs, `NEXT_TELEMETRY_DISABLED=1`).
- No `.env` file, Neon credentials, Gmail SMTP passwords, Cloudinary API keys, or production secrets exist in workflow files, and `NODE_ENV` is left unset at job level so `npm ci` installs `devDependencies`.
- **Note on remote status:** Local CI simulation passes, while GitHub Actions badge/status must be confirmed on GitHub after pushing this branch.

### Diagnosing Failing Checks
- **Prisma generate/validate fails:** Run `npx prisma validate` locally; verify `DIRECT_URL` placeholder format and check `prisma/schema.prisma` formatting.
- **Typecheck or ESLint fails:** Run `npx tsc --noEmit` and `npm run lint`; watch React 19 hook rules (`react-hooks/set-state-in-effect`) and Next.js 16 `<Suspense>` requirements.
- **Vitest fails:** Run `npm run test`; confirm tests remain self-contained with mocked Prisma/Auth/SMTP/Cloudinary and do not depend on private `.env` values.
- **Next.js build fails:** Run `npm run build` locally with clean `.next`; check that server-only modules keep `import "server-only"`, client components under `useSearchParams` or dynamic data sit inside `<Suspense>`, and outbound Google Fonts requests are reachable.

---

## 7. Local Setup & Verification Commands

```bash
git clone https://github.com/Saswata2006/Khoj.git
cd Khoj
npm ci
cp .env.example .env
```

Configure `.env` with your Neon PostgreSQL (`DATABASE_URL`, `DIRECT_URL`), Better Auth (`BETTER_AUTH_SECRET`, `OTP_HASH_SECRET`, `BETTER_AUTH_URL`), Gmail SMTP (`SMTP_*`, `EMAIL_FROM`), and Cloudinary (`CLOUDINARY_*`) development credentials before running live dev operations.

```bash
npx prisma migrate deploy
npx prisma generate
npm run dev
```

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts local Next.js dev server |
| `npx prisma generate` | Generates Prisma Client |
| `npx prisma validate` | Validates Prisma schema |
| `npx tsc --noEmit` | Runs TypeScript type check |
| `npm run lint` | Runs ESLint |
| `npm run test` | Runs Vitest suite |
| `npm run build` | Builds production bundle |
| `git diff --check` | Checks whitespace/conflict markers |

---

## 8. Documentation

- [System Architecture](file:///Users/Saswata007/Developer/Khoj/docs/ARCHITECTURE.md)
- [Premium Dark V2 Design System](file:///Users/Saswata007/Developer/Khoj/docs/DESIGN_SYSTEM.md)
- [Database Schema & Migrations](file:///Users/Saswata007/Developer/Khoj/docs/DATABASE.md)
- [Implementation Roadmap](file:///Users/Saswata007/Developer/Khoj/docs/ROADMAP.md)
- [Day 2 Backend Handoff](file:///Users/Saswata007/Developer/Khoj/docs/DAY2_BACKEND_HANDOFF.md)
- [Day 3 Marketplace Handoff](file:///Users/Saswata007/Developer/Khoj/docs/DAY3_MARKETPLACE_HANDOFF.md)
- [Day 4 Search, Optimization & CI Handoff](file:///Users/Saswata007/Developer/Khoj/docs/DAY4_SEARCH_HANDOFF.md)
- [Day 5 Contact Requests & Disclosure Handoff](file:///Users/Saswata007/Developer/Khoj/docs/DAY5_CONTACT_REQUESTS_HANDOFF.md)
- [Contact Disclosure Security Architecture](file:///Users/Saswata007/Developer/Khoj/docs/CONTACT_DISCLOSURE_SECURITY.md)
- [Derived Notifications Handoff](file:///Users/Saswata007/Developer/Khoj/docs/NOTIFICATIONS_HANDOFF.md)
- [Day 6 Lost & Found Preparation Handoff](file:///Users/Saswata007/Developer/Khoj/docs/DAY6_LOST_FOUND_HANDOFF.md)
- [Day 7 Admin & Deployment Handoff](docs/DAY7_ADMIN_DEPLOYMENT_HANDOFF.md)
- [Day 7 Consolidated Manual QA Checklist](file:///Users/Saswata007/Developer/Khoj/docs/DAY7_MANUAL_QA_CHECKLIST.md)

<div align="center">
  <img src="public/khoj-logo.svg" alt="Khoj" width="180" />

  # Khoj

  **Find it. Sell it. Reclaim it.**

  A privacy-conscious community marketplace and Lost & Found platform built with a security-first full-stack architecture.

  [Overview](#overview) · [Features](#features) · [Architecture](#architecture) · [Security](#security-architecture) · [Setup](#getting-started) · [API](#api-overview) · [Release status](#release-status)

  [![Khoj CI](https://github.com/Saswata2006/Khoj/actions/workflows/ci.yml/badge.svg)](https://github.com/Saswata2006/Khoj/actions/workflows/ci.yml)
  ![Next.js 16.4.6](https://img.shields.io/badge/Next.js-16.4.6-111113?logo=nextdotjs&logoColor=white)
  ![TypeScript 5.9.3](https://img.shields.io/badge/TypeScript-5.9.3-3178C6?logo=typescript&logoColor=white)
  ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon-4169E1?logo=postgresql&logoColor=white)
  ![Prisma 7.10.1](https://img.shields.io/badge/Prisma-7.10.1-2D3748?logo=prisma&logoColor=white)
  ![Tailwind CSS 4.3.3](https://img.shields.io/badge/Tailwind_CSS-4.3.3-06B6D4?logo=tailwindcss&logoColor=white)
  ![Better Auth 1.7.28](https://img.shields.io/badge/Better_Auth-1.7.28-10B981)
  ![Vitest 5.1.2](https://img.shields.io/badge/Vitest-5.1.2-6E9F18?logo=vitest&logoColor=white)
</div>

---

## Overview

Community selling and item recovery often happen across disconnected group chats, spreadsheets, and social posts. Listings are difficult to search, ownership claims expose sensitive evidence, and buyers and sellers must share personal contact details before trust is established.

Khoj brings these workflows into one application:

- a searchable marketplace for pre-owned goods;
- dedicated Lost & Found reporting and discovery;
- private ownership-claim review;
- consent-based contact sharing after approval; and
- server-authoritative administration and moderation.

Authentication supports valid personal and institutional email addresses; Khoj is suitable for neighborhoods and campus communities without being campus-exclusive. It is a portfolio project under active release hardening—not a claim of production adoption or traffic.

## Engineering snapshot

| Recorded verification | Result |
| --- | ---: |
| Automated tests | **362 passed across 33 files** |
| Prisma migrations | **7 rehearsed and catalog-verified** on a disposable Neon branch |
| Next.js Webpack build | **40/40** page-generation steps |
| Dependency audit | **0 reported vulnerabilities** in both recorded npm audits |
| Encryption domains | **3 independent AES-256-GCM purposes** |

These are results recorded on 30 November 2026, not permanent guarantees. See the [release checklist](docs/PRODUCTION_RELEASE_CHECKLIST.md) for the current verification boundary and open gates.

## Features

### Authentication and user management

- Passwordless six-digit email OTP with five-minute expiry, attempt limits, and keyed OTP hashing.
- Seven-day database-backed sessions with cookie caching disabled for immediate server-side invalidation.
- Persistent PostgreSQL rate limits for OTP and abuse-sensitive workflows.
- Profile management with strict input validation.
- `USER` and `ADMIN` roles, with administrator permissions re-read from the database on every protected entry point.

### Marketplace

- Create, browse, edit, sell, and remove product listings.
- Signed Cloudinary uploads with binary validation, 25 MP bounds, EXIF stripping, and environment-separated folders.
- Keyword search, category, condition, price, location, and sorting filters.
- Private buyer-to-seller contact requests with duplicate protection and lifecycle-aware decisions.
- Explicit seller consent, manual contact entry, encrypted disclosure, participant-only reveal, and terminal revocation.

### Lost & Found

- Separate LOST and FOUND listing workflows with owner-controlled resolution.
- Private ownership claims whose summaries never include evidence.
- AES-256-GCM encrypted ownership evidence with participant-only, on-demand review.
- Reporter-only claim decisions, atomic competing-claim rejection, and one approved claim per listing.
- Optional, encrypted recovery contact sharing with seven-day expiry and revocation.
- Immediate access denial and evidence erasure when a listing closes.

### Administrator dashboard

- Real database metrics and seven-day activity summaries.
- Bounded, searchable, filterable user, listing, and report views.
- Report review and listing moderation with mandatory reasons.
- Database-authoritative authorization; an `ADMIN` role does not grant ownership-evidence access.
- Append-only moderation audit history protected by database triggers and restrictive foreign keys.

### Security and maintenance

- Versioned, domain-separated application encryption for marketplace contact, recovery contact, and ownership evidence.
- Database constraints prohibit plaintext ownership evidence in the final schema state.
- Retention deadlines, closure triggers, ciphertext erasure, and bounded cleanup workers.
- Authenticated maintenance endpoint with advisory locking, `SKIP LOCKED`, execution budgets, and statement timeouts.
- Runtime/CLI database target separation and hosted production/preview isolation checks.
- Locked dependency graph with recorded zero-vulnerability full and production-only audits.

Features are implemented locally; production keys, monitoring, hosted QA, and deployment approval remain separate release activities.

## Architecture

Khoj is a modular Next.js application. Browser-facing routes delegate sensitive work to route handlers and server-only services; Prisma and PostgreSQL enforce relational and transactional invariants.

```mermaid
flowchart TB
    Browser[Browser<br/>React client and server-rendered UI]

    subgraph Next[Next.js 16 App Router]
        Pages[Server Components and client components]
        Routes[API route handlers]
        Auth[Better Auth<br/>email OTP and sessions]
        Guard[Authorization and Zod validation]
        Services[Server-only service layer]
        Crypto[Domain-separated<br/>AES-256-GCM services]
        Media[Sharp validation and<br/>Cloudinary signing]
        Mail[Nodemailer SMTP adapter]
        Maintenance[Bounded maintenance runner]
    end

    Cron[Vercel Cron<br/>configured, not activated]
    Prisma[Prisma ORM and Neon adapter]
    Neon[(Neon PostgreSQL)]
    Gmail[Gmail SMTP]
    Cloudinary[Cloudinary]

    Browser --> Pages
    Browser --> Routes
    Pages --> Auth
    Routes --> Auth
    Routes --> Guard
    Guard --> Services
    Services --> Crypto
    Services --> Media
    Services --> Mail
    Services --> Prisma
    Auth --> Prisma
    Crypto --> Prisma
    Media --> Cloudinary
    Mail --> Gmail
    Cron -. authenticated GET .-> Maintenance
    Maintenance --> Prisma
    Prisma --> Neon
```

Private pages and APIs are not cached. Public shells use the App Router and Cache Components while request-specific authentication executes at request time. See [System Architecture](docs/ARCHITECTURE.md) and the [Premium Dark V2 design system](docs/DESIGN_SYSTEM.md).

## Security architecture

Khoj uses server-side authorized decryption; it does **not** claim end-to-end encryption.

- **Server-authoritative access:** services enforce ownership, participant, and administrator boundaries independently of the UI.
- **Authenticated encryption:** AES-256-GCM binds ciphertext to record-specific authenticated additional data (AAD), so ciphertext substitution fails closed.
- **Purpose separation:** marketplace contact, recovery contact, and claim evidence use separate key maps, versions, and protocol domains.
- **Consent and minimization:** contact data is manually entered for one approved participant relationship and omitted from summaries, logs, analytics, and unrelated responses.
- **Transactional integrity:** sensitive mutations use PostgreSQL `Serializable` transactions, deterministic locks, unique indexes, constraints, and triggers.
- **Retention and erasure:** expiry and listing closure deny access immediately; cleanup nulls live ciphertext while retaining non-sensitive history.
- **Auditable moderation:** moderation records are append-only at the database layer.
- **Cron protection:** cleanup requires a constant-time-checked bearer secret and ignores client parameters.

### Data-protection matrix

| Data | Authorized access | Cryptographic context | Retention / revocation |
| --- | --- | --- | --- |
| Marketplace contact | Seller and the request's buyer after acceptance | `khoj-contact-disclosure-v1`; request, channel, buyer, seller AAD | Seller revocation or listing removal erases payload |
| Recovery contact | Finder and approved claimant | `khoj-claim-disclosure-v1`; claim, channel, finder, claimant AAD | Seven-day expiry, revoke, resolution, or removal |
| Ownership evidence | Claimant and found-item reporter; not generic admins | `khoj-claim-proof-v1`; claim, listing, claimant, finder AAD | 30-day pending cap; terminal cap of seven days; closure erasure |

### Encrypted ownership-claim flow

```mermaid
sequenceDiagram
    actor Claimant
    participant API as Next.js claim API
    participant Service as Claim service
    participant Crypto as Claim-proof crypto
    participant DB as PostgreSQL
    actor Reporter

    Claimant->>API: Submit claim and private evidence
    API->>Service: Validated authenticated request
    Service->>Crypto: Encrypt with fresh IV and claim-specific AAD
    Crypto-->>Service: Ciphertext, tag, key version
    Service->>DB: Serializable insert; plaintext is NULL
    DB-->>Claimant: Proof-free claim summary
    Reporter->>API: Request claim detail
    API->>Service: Participant-authorized lookup
    Service->>DB: Load active encrypted envelope
    Service->>Crypto: Authenticate and decrypt
    Crypto-->>Reporter: Evidence for in-memory review only
    Reporter->>API: Approve or reject
    API->>Service: Reporter-only decision
    Service->>DB: Lock, verify evidence integrity, update atomically
```

Live-table erasure cannot remotely purge historical database backups; retained backups remain dependent on protected historical key versions. The cron credential is reusable rather than a one-time signed token, so rotation and infrastructure access controls remain important. Detailed threat boundaries and operational procedures are documented in:

- [Ownership proof security](docs/CLAIM_PROOF_SECURITY.md)
- [Claim recovery disclosure security](docs/CLAIM_DISCLOSURE_SECURITY.md)
- [Marketplace contact disclosure security](docs/CONTACT_DISCLOSURE_SECURITY.md)
- [Moderation design](docs/MODERATION_DESIGN.md)
- [Maintenance security](docs/MAINTENANCE_SECURITY.md)

## Technology stack

| Layer | Technology | Role |
| --- | --- | --- |
| Frontend | React 19, Next.js 16 App Router, Tailwind CSS 4, Base UI, shadcn, Lucide | Responsive Premium Dark V2 interface, streaming, and accessible primitives |
| Backend | Next.js route handlers, server components, server-only TypeScript services, Zod | HTTP contracts, validation, authorization, and business rules |
| Database | Neon PostgreSQL, Prisma 7, Neon serverless adapter | Relational integrity, migrations, transactions, locks, and query access |
| Authentication | Better Auth email OTP | Passwordless identity and database-backed sessions |
| Security | Node.js `crypto`, AES-256-GCM, PostgreSQL constraints/triggers | Authenticated encryption and defense-in-depth invariants |
| Media | Sharp, Cloudinary | Image validation, sanitization, signed storage, and delivery |
| Email | Nodemailer, Gmail SMTP/STARTTLS | OTP transport |
| Testing | Vitest, happy-dom | Service, API-contract, UI-interaction, and privacy regression tests |
| CI/CD | GitHub Actions, npm clean installs | Schema, type, lint, test, and production-build gates |
| Deployment target | Vercel + Neon | Intended hosted runtime; production activation is not approved |

## Product showcase

No approved screenshots are currently committed. A privacy-safe capture plan, required views, naming convention, and review checklist are in [README Assets Guide](docs/README_ASSETS_GUIDE.md). The README intentionally contains no fabricated or empty image placeholders.

## Getting started

### Prerequisites

- Node.js `>=22.12.0 <23`
- npm
- PostgreSQL/Neon database access
- SMTP and Cloudinary accounts for their respective integration paths

### Local setup

```bash
git clone https://github.com/Saswata2006/Khoj.git
cd Khoj
npm ci
cp .env.example .env
```

Populate `.env` with development-only resources. Keep `DATABASE_URL` pooled, `DIRECT_URL` non-pooled, and all encryption purposes independently keyed. Never commit the file.

```bash
npx prisma generate
npx prisma validate
npx prisma migrate status
npm run dev
```

Open `http://localhost:3000`.

### Database migration safety

For a confirmed empty database, review the migration target and then use the normal Prisma deployment workflow. **Do not blindly deploy all seven migrations to a non-empty database containing historical ownership evidence.** Such databases require the staged transitional artifact, bounded verified backfill, zero-plaintext confirmation, retirement of legacy writers, and only then final plaintext prohibition. Follow [Ownership Proof Security](docs/CLAIM_PROOF_SECURITY.md#5-backfill-cleanup-key-management-rollout) and the [Production Release Checklist](docs/PRODUCTION_RELEASE_CHECKLIST.md#4-transitional-migration-artifact-deployment-rollback-prerequisites).

## Environment variables

Use [.env.example](.env.example) as the canonical template. Values below are placeholders only.

| Group | Variables | Exposure / purpose |
| --- | --- | --- |
| Application | `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_CAMPUS_NAME`, optional `NEXT_PUBLIC_SUPPORT_EMAIL` | Public browser configuration |
| Database | `DATABASE_URL`, `DIRECT_URL` | Server-only pooled runtime and non-pooled migration URLs |
| Authentication | `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `OTP_HASH_SECRET` | Public origin plus server-only session/OTP secrets |
| SMTP | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Server-only OTP delivery configuration |
| Cloudinary | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Server-only signed media operations |
| Marketplace encryption | `CONTACT_DISCLOSURE_KEYS`, `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION` | Server-only versioned AES-256-GCM keys |
| Recovery encryption | `CLAIM_DISCLOSURE_KEYS`, `CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION` | Independent server-only key purpose |
| Evidence encryption | `CLAIM_PROOF_KEYS`, `CLAIM_PROOF_ACTIVE_KEY_VERSION` | Independent server-only key purpose |
| Maintenance | `CRON_SECRET` | Server-only reusable cleanup bearer credential |
| Production safeguards | `PRODUCTION_DATABASE_HOST` | Server-only explicit non-pooled production target binding |

Production and preview resources must be isolated. Public variables are not secrets; every other credential belongs in the deployment platform's protected environment configuration.

## Testing and quality

```bash
npx prisma generate        # Generate Prisma Client
npx prisma validate        # Validate schema and Prisma configuration
npx tsc --noEmit           # Type-check without emitting files
npm run lint               # ESLint
npm run test               # Vitest suite
npm audit                  # Full dependency advisory check
npm audit --omit=dev       # Runtime dependency advisory check
npx next build --webpack   # Verified production-build path
git diff --check           # Whitespace integrity
```

Most automated tests mock Prisma, Better Auth, SMTP, and Cloudinary to keep CI deterministic. Separate disposable-Neon rehearsals verified all seven migrations, constraints, triggers, encrypted-proof behavior, cleanup, locking, and selected concurrency paths. This is not a claim of complete coverage: hosted two-account QA, committed moderation-audit fixtures, eligible-row concurrent backfill, and external-service delivery/upload checks remain release gates.

## Repository structure

```text
Khoj/
├── .github/workflows/       # CI quality gates
├── docs/                    # Architecture, security, handoffs, release procedures
├── prisma/
│   ├── migrations/          # Seven ordered PostgreSQL migrations
│   └── schema.prisma        # Relational data model
├── public/                  # Logo and public assets
├── src/
│   ├── app/                 # App Router pages, layouts, and API routes
│   ├── components/          # Reusable and feature UI
│   ├── features/            # Feature-scoped client logic
│   ├── lib/
│   │   ├── services/        # Server-only business and data-access layer
│   │   └── validators/      # Strict request schemas
│   └── __tests__/           # Automated regression suite
└── tests/                   # Additional unit, integration, and E2E organization
```

Authentication, cryptography, rate limiting, production validation, media sanitization, and Prisma access live under `src/lib`; browser components do not access database or encryption keys directly.

## API overview

| Area | Routes and methods |
| --- | --- |
| Authentication | `GET/POST /api/auth/[...all]` |
| Profile | `GET/PATCH /api/profile` |
| Marketplace | `GET/POST /api/listings`, `GET/PATCH/DELETE /api/listings/[id]`, `GET /api/listings/me` |
| Marketplace images | `POST /api/listings/[id]/images`, `DELETE /api/listings/[id]/images/[imageId]` |
| Contact requests | `GET/POST /api/listings/[id]/contact-requests`, incoming/outgoing `GET`, decision `GET/PATCH` |
| Marketplace disclosure | `GET/DELETE /api/contact-requests/[id]/contact-disclosure` |
| Lost & Found | `GET/POST /api/lost-found`, `GET/PATCH/DELETE /api/lost-found/[id]`, `GET /api/lost-found/me` |
| Lost & Found images | `POST /api/lost-found/[id]/images`, `DELETE /api/lost-found/[id]/images/[imageId]` |
| Ownership claims | `GET/POST /api/lost-found/[id]/claims`, incoming/outgoing `GET`, detail/decision `GET/PATCH /api/claims/[id]` |
| Recovery disclosure | `GET/POST/DELETE /api/claims/[id]/contact-disclosure` |
| Reports and moderation | `POST /api/reports`, `GET/PATCH /api/admin/reports/[id]`, `POST /api/admin/listings/[id]/remove`, `GET /api/admin/moderation-actions` |
| Activity | `GET /api/notifications` |
| Operations | `GET /api/health`, authenticated `GET /api/cron/cleanup` |

Sensitive detail and mutation endpoints require authenticated, resource-specific server authorization. See the linked security documents for request and privacy contracts.

## Engineering decisions

- **Passwordless authentication:** avoids storing application passwords while retaining inbox-based accountability and revocable sessions.
- **PostgreSQL + Prisma:** provides a typed application model alongside database-native unique constraints, partial indexes, triggers, and Serializable transactions.
- **Application-level authenticated encryption:** keeps sensitive fields encrypted at rest while binding every payload to its business context through AAD.
- **Explicit participant authorization:** roles alone never imply access to a buyer/seller conversation or ownership evidence.
- **Lifecycle states instead of destructive deletion:** `ACTIVE`, `SOLD`, `RESOLVED`, and `REMOVED` preserve history and drive disclosure invalidation.
- **Append-only moderation:** creates tamper-resistant accountability for administrator actions.
- **Idempotent bounded maintenance:** advisory locks, `SKIP LOCKED`, caps, and database time make cleanup safe to retry in serverless environments.
- **Staged migrations:** legacy plaintext is backfilled and verified before the database permanently rejects it.

## Release status

| Stage | Status |
| --- | --- |
| Feature implementation | Complete for the documented Day 1–7 scope |
| Local automated verification | Passed at the recorded 362-test baseline |
| Disposable database rehearsal | Seven migrations and targeted security behavior verified |
| Hosted Vercel preview | **Not ready**—isolated preview configuration and remaining QA are pending |
| Production deployment | **NO-GO**—not approved or deployed |

Remaining gates include corrected direct-database routing, production database and key provisioning, credential rotation, hosted proxy verification, browser/accessibility and external-service QA, two outstanding disposable-branch rehearsals, monitoring, alerting, and backup/restore validation. Follow the [Production Release Checklist](docs/PRODUCTION_RELEASE_CHECKLIST.md); there is intentionally no fake live-demo link.

## Documentation

- [System architecture](docs/ARCHITECTURE.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [Administrator security](docs/ADMIN_SECURITY.md)
- [Ownership proof security](docs/CLAIM_PROOF_SECURITY.md)
- [Contact disclosure security](docs/CONTACT_DISCLOSURE_SECURITY.md)
- [Claim recovery disclosure security](docs/CLAIM_DISCLOSURE_SECURITY.md)
- [Moderation design](docs/MODERATION_DESIGN.md)
- [Maintenance security](docs/MAINTENANCE_SECURITY.md)
- [Manual QA checklist](docs/DAY7_MANUAL_QA_CHECKLIST.md)
- [Production release checklist](docs/PRODUCTION_RELEASE_CHECKLIST.md)

## Contributing and security

This repository does not yet publish a formal contribution policy. Before proposing a change:

1. Open an issue describing the problem, expected behavior, and security/privacy impact.
2. Keep changes focused and preserve server-side authorization and data-minimization boundaries.
3. Run the quality commands above and document any deferred live verification.
4. Never commit `.env` files, credentials, real contact information, or ownership evidence.

Do not disclose a suspected vulnerability in a public issue. Use GitHub's private vulnerability reporting if it is enabled for the repository; otherwise use a private contact method published by the maintainer's GitHub profile. No dedicated `SECURITY.md` or public security email is currently committed.

## Maintainer

Maintained by [Saswata2006](https://github.com/Saswata2006), based on the repository's Git author and remote metadata.

No license file is currently present. Until a license is added, no open-source license is asserted by this README.

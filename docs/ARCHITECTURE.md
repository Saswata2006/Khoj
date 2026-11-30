# Khoj — System Architecture

## 1. Architectural Overview

**Khoj** is a modular full-stack web application built with Next.js 16 (App Router, Turbopack, Cache Components), React 19, TypeScript, Better Auth, and Neon PostgreSQL via Prisma 7. It serves a public community marketplace and lost & found platform (supporting local neighborhoods and campus communities) styled with Khoj's **Premium Dark V2** design system (`docs/DESIGN_SYSTEM.md`).

```mermaid
flowchart TD
    subgraph Client["Client Tier (Premium Dark V2)"]
        PublicUI["Public Routes (/marketplace, /lost-found, item details, /login, /verify)"]
        ProtectedUI["Workspace Routes (/dashboard/**, /profile, /admin)"]
        BellUI["NotificationBell & Disclosure Panels (in-memory reveal only)"]
        AuthClient["Better Auth Client (src/lib/auth-client.ts)"]
    end

    subgraph AppServer["Application Tier (Next.js 16 App Router)"]
        AuthRoutes["Better Auth Handler (/api/auth/[...all])"]
        MarketplaceAPI["Marketplace & Image APIs (/api/listings, /api/listings/[id]/images)"]
        ContactAPI["Contact Request & Disclosure APIs (/api/listings/[id]/contact-requests, /api/contact-requests/**)"]
        ClaimAPI["Lost & Found, Claim & Recovery APIs (/api/lost-found/**, /api/claims/**)"]
        NotifAPI["Derived Notifications API (/api/notifications)"]
        ProfileAPI["Protected Profile API (/api/profile)"]
        HealthAPI["Health Check API (/api/health)"]
        AuthZ["Authorization Helpers (src/lib/authorization.ts)"]
        CryptoMod["Domain-separated Marketplace & Claim AES-256-GCM Crypto"]
        ImageSanitizer["Sharp Decoder & Cloudinary Signer"]
        RateLimit["Atomic PostgreSQL Rate Limiter (src/lib/rate-limit.ts)"]
        EmailSvc["Nodemailer STARTTLS Service (src/lib/email.ts)"]
    end

    subgraph DataAccess["Data Access Tier (Server-Only)"]
        PrismaClient["Prisma Singleton (src/lib/prisma.ts)"]
        NeonAdapter["Neon Serverless Adapter (@prisma/adapter-neon)"]
    end

    subgraph Persistence["Persistence & Media Tier"]
        NeonPooler["Neon Pooled Connection (DATABASE_URL)"]
        NeonDirect["Neon Direct Connection (DIRECT_URL)"]
        PostgresTables[("users, auth, rate limits, listings/images, requests/disclosures, claims/claim_disclosures, reports")]
        CDN["Cloudinary CDN (khoj/<env>/listings/*)"]
    end

    PublicUI --> AuthClient
    PublicUI --> MarketplaceAPI
    ProtectedUI --> AuthZ
    ProtectedUI --> ContactAPI
    ProtectedUI --> ClaimAPI
    ProtectedUI --> NotifAPI
    BellUI --> NotifAPI
    BellUI --> ContactAPI
    AuthClient --> AuthRoutes
    AuthRoutes --> RateLimit
    AuthRoutes --> EmailSvc
    AuthRoutes --> PrismaClient
    MarketplaceAPI --> AuthZ
    MarketplaceAPI --> ImageSanitizer
    ImageSanitizer --> CDN
    MarketplaceAPI --> PrismaClient
    ContactAPI --> AuthZ
    ContactAPI --> RateLimit
    ContactAPI --> CryptoMod
    ContactAPI --> PrismaClient
    ClaimAPI --> AuthZ
    ClaimAPI --> RateLimit
    ClaimAPI --> CryptoMod
    ClaimAPI --> PrismaClient
    NotifAPI --> AuthZ
    NotifAPI --> PrismaClient
    ProfileAPI --> AuthZ
    ProfileAPI --> PrismaClient
    HealthAPI --> PrismaClient
    PrismaClient --> NeonAdapter
    NeonAdapter --> NeonPooler
    NeonPooler --> PostgresTables
    AppServer -.-> NeonDirect
```

---

## 2. Layered Architecture

### 2.1 Presentation, Premium Dark V2 & Cache Components (`src/components`, `src/app`)
- **Next.js 16 Cache Components:** Static shells prerender cleanly while request-time session checks (`headers()` via `getCurrentUser()` / `requireAdmin()`) run strictly inside `<Suspense>` boundaries on `/login`, `/verify`, `/dashboard`, `/dashboard/listings`, `/dashboard/contact-requests`, `/dashboard/notifications`, `/profile`, `/admin`, and auth-aware marketplace views.
- **No Private Data Caching:** Private dashboards, contact requests, contact disclosures, and derived notifications never use `"use cache"`, and all sensitive endpoints emit strict `Cache-Control: no-store` headers.
- **Premium Dark V2 Design System (`docs/DESIGN_SYSTEM.md`):** Built with Tailwind CSS v4 tokens (canvas `#09090B`, card `#111113`, surface `#141418`, elevated `#18181B`, border `#27272A`, emerald accent `#10B981` / `#34D399`, amber `#F59E0B`, crimson `#EF4444`, `.surface-specular`, `.price-tabular`), `Plus Jakarta Sans` / `Inter` / `JetBrains Mono` typography, shadcn/ui, Base UI, Motion, and Lucide icons.
- **Workspace Navigation (`WorkspaceShell` & `WorkspaceNav`):** Responsive navigation across Marketplace listings, Lost & Found reports, ownership claims, contact requests, notifications, profile, and protected admin entry points, paired with the account-isolated `NotificationBell`.

### 2.2 Authentication & Authorization (`src/lib/auth.ts`, `src/lib/authorization.ts`)
- **Passwordless Email OTP:** Better Auth (`1.7.28`) with the `emailOTP` plugin (`otpLength: 6`, `expiresIn: 300`, `allowedAttempts: 3`, `storeOTP: "hashed"`, `resendStrategy: "rotate"`).
- **Sessions:** 7-day PostgreSQL database-backed sessions (`sessions` table) with `cookieCache` disabled so sign-out invalidates sessions immediately.
- **Authorization Helpers (`server-only`):** `getCurrentUser()`, `requireUser()` (`401`), and `requireAdmin()` (`401`/`403`). `User.role` has `input: false` in Better Auth and is blocked from `/api/profile` mass-assignment via Zod `.strict()`.
- **Open Redirect Prevention:** `sanitizeRedirectPath()` in `src/lib/auth-ui.ts` permits only safe relative paths.

### 2.3 Rate Limiting & Email (`src/lib/rate-limit.ts`, `src/lib/email.ts`)
- **Persistent Atomic Rate Limiting:** Uses PostgreSQL `INSERT ... ON CONFLICT ("key") DO UPDATE ... WHERE ... RETURNING` on `rate_limits` for auth OTP send/verify, IP/user contact-request throttling, and contact-disclosure reveal limits.
- **Email Delivery:** Nodemailer configured for Gmail SMTP on port `587` (`secure: false`, `requireTLS: true`). Live SMTP OTP delivery remains deferred pending manual verification.

### 2.4 Data Access Tier (`src/lib/prisma.ts`, `prisma/`)
- **Server-Only Isolation:** Guarded by `import "server-only"`.
- **Dual-URL Config:** `DATABASE_URL` (pooled runtime queries) in `src/lib/prisma.ts`; `DIRECT_URL` (CLI migrations) in `prisma.config.ts`.
- **Applied Migrations (Disposable Neon Branch):** All four migrations through `20261129210000_add_claim_disclosures` are applied and catalog-verified on `dev-phase-d4-disclosures`. Production remains unmigrated pending security and QA prerequisites.

### 2.5 Marketplace & Cloudinary Pipeline (`src/lib/services/listings.ts`, `src/lib/services/listing-images.ts`, `src/lib/image-sanitizer.ts`, `src/lib/cloudinary.ts`)
- **Type Separation & Privacy:** Marketplace services enforce `type: "SALE"` (isolating `LOST`/`FOUND` for Day 6) and project strictly public seller attributes (`id`, `name`, `image`).
- **Transactional Concurrency:** Mutations run under PostgreSQL `Serializable` isolation; removing an active listing also atomically revokes and erases active `ContactDisclosure` payloads in the same transaction.
- **Bounded Ingestion & Image Sanitization:** Streaming request caps, binary magic-byte checks, `25 MP` pixel bounds, EXIF stripping via `sharp`, and environment-isolated Cloudinary folders (`khoj/development|preview|production/listings/<listingId>`).

### 2.6 Privacy-First Contact Requests, Encrypted Disclosures & Derived Notifications
- **Contact Requests (`src/lib/services/contact-requests.ts`):** Seller-only/buyer-only scoped access, `PENDING`-only `Serializable` decision transitions, duplicate suppression via `@@unique([listingId, requesterId])`, and read-only client state recovery on ambiguous network errors (`submitContactRequest`, `submitContactDecision`, `revokeContactDisclosureAccess`).
- **AES-256-GCM Disclosure (`src/lib/contact-disclosure-crypto.ts`):** Versioned 32-byte keys (`CONTACT_DISCLOSURE_KEYS` + `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION`), random 12-byte IV, 16-byte tag, and AAD binding `[protocolVersion, requestId, channel, buyerId, sellerId]`. Plaintext is decrypted only via `GET /api/contact-requests/[id]/contact-disclosure` (`no-store`) into transient React component memory and wiped on Hide, unmount, or revocation. Revocation monotonically clamps `revokedAt >= consentedAt` and nulls `encryptedValue`/`encryptionIv`/`encryptionTag`.
- **Derived In-App Notifications (`src/lib/services/notifications.ts`, `NotificationBell.tsx`):** Synthesizes Marketplace and claim lifecycle activity without persistent unread state, uses separate pending-action counts, independently bounds each source at 250 rows, and scopes client state strictly to the authenticated account.

### 2.7 Lost & Found, Ownership Claims & Encrypted Recovery
- **Lost & Found (`src/lib/services/lost-found.ts`):** Strict LOST/FOUND validation and SALE isolation, public privacy projections, owner-only active edits, explicit RESOLVED/REMOVED transitions, and shared sanitized Cloudinary image controls.
- **Claims (`src/lib/services/claims.ts`):** Summary DTOs exclude evidence; only participant-authorized detail reads return `Claim.proof`. Reporter-only Serializable decisions populate nullable `decidedAt`, reject competing pending claims atomically, and rely on the database partial unique index for one approval per listing.
- **Recovery (`src/lib/services/claim-disclosures.ts`):** Finder-only optional consent, separate versioned claim keys and AAD domain, participant-only reveal, seven-day database-time expiry, one-shot semantics, terminal erasure, and bounded `FOR UPDATE SKIP LOCKED` cleanup. Listing/claim/disclosure mutation paths use reviewed lock ordering.
- **Production blocker:** `Claim.proof` remains plaintext at the database-column level. Day 7 must implement a separately keyed staged encryption/backfill/plaintext-erasure process before real evidence is collected.

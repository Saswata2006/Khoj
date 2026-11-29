# Khoj — System Architecture

## 1. Architectural Overview

**Khoj** is a modular full-stack web application built with Next.js 16 (App Router, Turbopack, Cache Components), React 19, TypeScript, Better Auth, and Neon PostgreSQL via Prisma 7. It serves a public community marketplace and lost & found platform (supporting local neighborhoods and campus communities) styled with Khoj's **Premium Dark V2** design system (`docs/DESIGN_SYSTEM.md`).

```mermaid
flowchart TD
    subgraph Client["Client Tier (Premium Dark V2)"]
        PublicUI["Public Routes (/marketplace, /marketplace/[id], /login, /verify)"]
        ProtectedUI["Workspace Routes (/dashboard, /dashboard/listings, /dashboard/contact-requests, /dashboard/notifications, /profile, /admin)"]
        BellUI["NotificationBell & Contact Disclosure Panels (in-memory reveal only)"]
        AuthClient["Better Auth Client (src/lib/auth-client.ts)"]
    end

    subgraph AppServer["Application Tier (Next.js 16 App Router)"]
        AuthRoutes["Better Auth Handler (/api/auth/[...all])"]
        MarketplaceAPI["Marketplace & Image APIs (/api/listings, /api/listings/[id]/images)"]
        ContactAPI["Contact Request & Disclosure APIs (/api/listings/[id]/contact-requests, /api/contact-requests/**)"]
        NotifAPI["Derived Notifications API (/api/notifications)"]
        ProfileAPI["Protected Profile API (/api/profile)"]
        HealthAPI["Health Check API (/api/health)"]
        AuthZ["Authorization Helpers (src/lib/authorization.ts)"]
        CryptoMod["AES-256-GCM Disclosure Crypto (src/lib/contact-disclosure-crypto.ts)"]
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
        PostgresTables[("users, sessions, accounts, verifications, rate_limits, listings, listing_images, contact_requests, contact_disclosures, claims, reports")]
        CDN["Cloudinary CDN (khoj/<env>/listings/*)"]
    end

    PublicUI --> AuthClient
    PublicUI --> MarketplaceAPI
    ProtectedUI --> AuthZ
    ProtectedUI --> ContactAPI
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
- **Workspace Navigation (`WorkspaceShell` & `WorkspaceNav`):** Persistent responsive navigation across `overview`, `listings`, `contact-requests` (with live `incomingPendingCount`), `notifications`, `profile`, and `admin`, paired with the global `Navbar` account menu and `NotificationBell`.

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
- **Applied Migrations (Development Neon Branch):** `20261126212211_init`, `20261127110932_add_authentication`, and `20261128210000_add_contact_disclosures` (verified on disposable branch `dev-phase-d4-disclosures`; production DB remains unmigrated pending KMS & QA prerequisites).

### 2.5 Marketplace & Cloudinary Pipeline (`src/lib/services/listings.ts`, `src/lib/services/listing-images.ts`, `src/lib/image-sanitizer.ts`, `src/lib/cloudinary.ts`)
- **Type Separation & Privacy:** Marketplace services enforce `type: "SALE"` (isolating `LOST`/`FOUND` for Day 6) and project strictly public seller attributes (`id`, `name`, `image`).
- **Transactional Concurrency:** Mutations run under PostgreSQL `Serializable` isolation; removing an active listing also atomically revokes and erases active `ContactDisclosure` payloads in the same transaction.
- **Bounded Ingestion & Image Sanitization:** Streaming request caps, binary magic-byte checks, `25 MP` pixel bounds, EXIF stripping via `sharp`, and environment-isolated Cloudinary folders (`khoj/development|preview|production/listings/<listingId>`).

### 2.6 Privacy-First Contact Requests, Encrypted Disclosures & Derived Notifications
- **Contact Requests (`src/lib/services/contact-requests.ts`):** Seller-only/buyer-only scoped access, `PENDING`-only `Serializable` decision transitions, duplicate suppression via `@@unique([listingId, requesterId])`, and read-only client state recovery on ambiguous network errors (`submitContactRequest`, `submitContactDecision`, `revokeContactDisclosureAccess`).
- **AES-256-GCM Disclosure (`src/lib/contact-disclosure-crypto.ts`):** Versioned 32-byte keys (`CONTACT_DISCLOSURE_KEYS` + `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION`), random 12-byte IV, 16-byte tag, and AAD binding `[protocolVersion, requestId, channel, buyerId, sellerId]`. Plaintext is decrypted only via `GET /api/contact-requests/[id]/contact-disclosure` (`no-store`) into transient React component memory and wiped on Hide, unmount, or revocation. Revocation monotonically clamps `revokedAt >= consentedAt` and nulls `encryptedValue`/`encryptionIv`/`encryptionTag`.
- **Derived In-App Notifications (`src/lib/services/notifications.ts`, `NotificationBell.tsx`):** Synthesizes recent contact-request lifecycle events without adding persistent unread read-state columns; bounds source queries at 250 rows per direction, uses pending incoming request count as the bell badge, and scopes client bell state strictly by `ownerUserId === userId` (`key={user.id}`).

# Khoj — Day 7 Consolidated Manual QA & Live Verification Checklist

Run this checklist exclusively against a disposable Neon development branch, test Cloudinary namespace (`khoj/development`), and non-sensitive disposable test accounts/destinations before any production deployment.

---

## 1. Environment, Database & Migration Safety

1. Verify `DATABASE_URL` (pooled) and `DIRECT_URL` (unpooled) target the expected development branch endpoints; confirm `.env` is ignored by Git.
2. Run `npx prisma migrate status` against the development branch and confirm `20261126212211_init`, `20261127110932_add_authentication`, and `20261128210000_add_contact_disclosures` are applied with zero drift.
3. Review `docs/DAY4_INDEX_MIGRATION_PROPOSAL.sql`; run `EXPLAIN (ANALYZE, BUFFERS)` benchmarks on seeded listings before approving any index DDL.
4. For production readiness, verify KMS/secrets provisioning for `CONTACT_DISCLOSURE_KEYS` + `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION`, key rotation/recovery drills, and data retention approvals (`docs/CONTACT_DISCLOSURE_SECURITY.md`).

---

## 2. Authentication, OTP & Profile Boundaries

1. Request sign-in OTP at `/login` with a real disposable inbox; confirm Gmail STARTTLS email delivery, 6-digit hashed OTP verification at `/verify`, and automatic redirect back via sanitized `redirectTo`.
2. Exercise OTP resend cooldown (`60s`), `3`-attempt expiry enforcement, and rate limits (`429` + `Retry-After`) in `rate_limits`.
3. Update profile fields (`name`, `location`, `hostelBlock`) at `/profile`; verify `User.email` stays read-only and attempts to inject `role: "ADMIN"` fail with HTTP `400`.
4. Confirm anonymous users cannot access `/dashboard`, `/dashboard/listings`, `/dashboard/contact-requests`, `/dashboard/notifications`, `/profile`, or `/admin`, and non-admin `USER` accounts receive `403` on admin endpoints.

---

## 3. Marketplace CRUD, Cloudinary & Search

1. Create `SALE` listings via `/marketplace/create`, upload multiple JPEG/PNG/WebP images, confirm `sharp` strips EXIF/GPS metadata, verify signed assets land in `khoj/development/listings/<listingId>`, and confirm oversize (> 3 MiB) or > 25 MP payloads reject cleanly (`413` / `400`).
2. Edit listing price/details and delete one image; verify remote Cloudinary asset deletion and `Serializable` status guards once a listing is marked `SOLD` or `REMOVED`.
3. Exercise `/marketplace` keyword search (`q`), category/condition/INR price range/location filters, sorting (`newest`, `oldest`, `price_asc`, `price_desc`), pagination, mobile drawer filters, and Back/Forward browser history synchronization.
4. Verify HTML source and React Server Component payloads of public `/marketplace` and `/marketplace/[id]` never expose seller `email` or `hostelBlock`.

---

## 4. Private Contact Requests, AES-256-GCM Disclosure & Concurrency

1. **Inquiry Flow:** As disposable Buyer A, submit a contact request on an `ACTIVE` listing by Seller B. Confirm `/marketplace/[id]` and `/dashboard/contact-requests?tab=sent` show `PENDING` with zero contact details. Confirm self-contact and duplicate submission (`409`) are rejected.
2. **Consent & Validation:** As Seller B, open Incoming requests, test blank/malformed phone/WhatsApp E.164 and email values, confirm consent resets whenever channel/value changes, confirm `User.email` is never prefilled, and accept one request per channel (`WHATSAPP`, `PHONE`, `EMAIL`).
3. **Intentional Reveal & Safe Links:** Inspect initial SSR HTML / RSC payloads to confirm zero plaintext or ciphertext leakage. Press `Reveal Contact` as Buyer A; test `Copy`, `Hide`, `https://wa.me/<digits>`, `tel:+...`, encoded `mailto:`, `AbortController` navigation cleanup, and persistent `429` reveal cooldown.
4. **Participant Isolation & Revocation:** Confirm a third User C gets `403` on request/disclosure APIs and Buyer A cannot call `DELETE .../contact-disclosure`. As Seller B, revoke access; verify dialog focus trap, ciphertext erasure in PostgreSQL (`encryptedValue`, `encryptionIv`, `encryptionTag` become `NULL`), and terminal `REVOKED` (`410`) behavior on refresh.
5. **Listing Lifecycle & Clock Skew:** Verify `SOLD` listings retain active disclosures until revoked, while removing a listing atomically revokes and erases all active disclosures. Verify `revokedAt >= consentedAt` under simulated rapid revoke/remove sequences.
6. **Live PostgreSQL Race Tests:** Run concurrent transactions for accept-vs-reject, accept-vs-listing-removal, duplicate acceptance, concurrent revocation, and direct-SQL trigger checks (`enforce_contact_disclosure_accepted_request`, `prevent_disclosed_request_status_change`).
7. **Key Rotation Drill:** Add key version `2`, flip `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION=2`, confirm new disclosures encrypt under v2 while v1 disclosures decrypt cleanly, and verify fail-closed errors when a required key version is absent.

---

## 5. Notifications Bell & `/dashboard/notifications`

1. Verify guest Navbar renders no notification bell or `/dashboard/notifications` link.
2. Sign in as Seller B with pending incoming requests: confirm bell badge shows pending incoming count (explicitly labeled as pending incoming requests, never unread). Open dropdown, inspect links into `/dashboard/contact-requests?...`, click Refresh, and test `Escape` + outside click.
3. Accept, decline, and revoke disclosures; verify Buyer A sees `CONTACT_REQUEST_ACCEPTED`, `CONTACT_REQUEST_DECLINED`, and `CONTACT_DISCLOSURE_REVOKED` events with truthful timestamps (`"Date unavailable"` on any null `decidedAt` row) and pagination on `/dashboard/notifications`.
4. Sign out and sign in as another user in the same browser session; confirm zero activity items or pending counts from the previous account remain visible.

---

## 6. Accessibility & Responsive Polish

- Test keyboard-only tabbing, visible focus rings, `prefers-reduced-motion`, mobile drawer & sheet controls across `375px`, `768px`, and `1440px` viewports, and zero console/hydration warnings.

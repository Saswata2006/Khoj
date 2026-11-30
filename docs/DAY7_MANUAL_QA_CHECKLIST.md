# Khoj — Day 7 Consolidated Manual QA & Live Verification Checklist

Run this checklist exclusively against a disposable Neon development branch, test Cloudinary namespace (`khoj/development`), and non-sensitive disposable test accounts/destinations before any production deployment.

---

## 1. Environment, Database & Migration Safety

1. Verify `DATABASE_URL` (pooled) and `DIRECT_URL` (unpooled) target the expected development branch endpoints; confirm `.env` is ignored by Git.
2. Run `npx prisma migrate status` against the development branch and confirm the three existing migrations are applied with zero drift. Review `20261129210000_add_claim_disclosures` separately and follow `docs/CLAIM_DISCLOSURE_SECURITY.md` before applying it to this disposable branch.
3. Review `docs/DAY4_INDEX_MIGRATION_PROPOSAL.sql`; run `EXPLAIN (ANALYZE, BUFFERS)` benchmarks on seeded listings before approving any index DDL.
4. For production readiness, verify KMS/secrets provisioning for `CONTACT_DISCLOSURE_KEYS` + `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION`, key rotation/recovery drills, and data retention approvals (`docs/CONTACT_DISCLOSURE_SECURITY.md`).

**D2C status (30 November 2026):** `20261129210000_add_claim_disclosures` was applied and catalog-verified only on `dev-phase-d4-disclosures`; all four migrations are applied there. Schema/catalog verification passed, but claim keys and every write-based race/rollback/application test below remain pending.

---

## 2. Authentication, OTP & Profile Boundaries

1. Request sign-in OTP at `/login` with a real disposable inbox; confirm Gmail STARTTLS email delivery, 6-digit hashed OTP verification at `/verify`, and automatic redirect back via sanitized `redirectTo`.
2. Exercise OTP resend cooldown (`60s`), `3`-attempt expiry enforcement, and rate limits (`429` + `Retry-After`) in `rate_limits`.
3. Update profile fields (`name`, `location`, `hostelBlock`) at `/profile`; verify `User.email` stays read-only and attempts to inject `role: "ADMIN"` fail with HTTP `400`.
4. Confirm anonymous users cannot access `/dashboard`, `/dashboard/listings`, `/dashboard/contact-requests`, `/dashboard/notifications`, `/profile`, `/dashboard/claims`, or `/admin`, and non-admin `USER` accounts receive `403` on admin endpoints.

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
5. **Listing Lifecycle & Clock Skew:** Verify `SOLD` listings retain active disclosures until revoked, while removing a listing atomically revokes and erases all active disclosures using database time. Verify `revokedAt >= consentedAt` under rapid revoke/remove and multi-instance sequences.
6. **Live PostgreSQL Race Tests:** Run concurrent transactions for accept-vs-reject, accept-vs-listing-removal, duplicate acceptance, concurrent revocation, and direct-SQL trigger checks (`enforce_contact_disclosure_accepted_request`, `prevent_disclosed_request_status_change`).
7. **Key Rotation Drill:** Add key version `2`, flip `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION=2`, confirm new disclosures encrypt under v2 while v1 disclosures decrypt cleanly, and verify fail-closed errors when a required key version is absent.

---

## 5. Notifications Bell & `/dashboard/notifications`

1. Verify guest Navbar renders no notification bell or `/dashboard/notifications` link.
2. Sign in as Seller B with pending incoming requests: confirm bell badge shows pending incoming count (explicitly labeled as pending incoming requests, never unread). Open dropdown, inspect links into `/dashboard/contact-requests?...`, click Refresh, and test `Escape` + outside click.
3. Accept, decline, and revoke disclosures; verify Buyer A sees `CONTACT_REQUEST_ACCEPTED`, `CONTACT_REQUEST_DECLINED`, and `CONTACT_DISCLOSURE_REVOKED` events with truthful timestamps (`"Date unavailable"` on any null `decidedAt` row) and pagination on `/dashboard/notifications`.
4. Sign out and sign in as another user in the same browser session; confirm zero activity items or pending counts from the previous account remain visible.
5. Submit claims from two disposable claimants on one active found item. Confirm the finder sees both `LOST_FOUND_CLAIM_SUBMITTED` entries, only currently actionable claims contribute to the claim-action count, and the bell labels the combined total as pending actions rather than unread.
6. Approve one claimant. Confirm the approved claimant sees `LOST_FOUND_CLAIM_APPROVED`, the competing claimant sees `LOST_FOUND_CLAIM_REJECTED`, and each link opens the outgoing claim tab/status. Verify a legacy terminal row with null `decidedAt` displays `Date unavailable`.
7. Share recovery contact with the approved claimant. Confirm `LOST_FOUND_CONTACT_SHARED` appears only for that claimant and contains no proof, channel, plaintext, ciphertext, IV, tag, key version, email, or private profile fields in HTML/RSC/API payloads.
8. Revoke, expire, resolve, and remove disposable disclosure cases. Confirm historical shared activity may remain but never claims contact is currently available. Do not expect a separate revoke notification until revocation cause is modeled reliably.
9. Filter the notification dashboard by Lost & Found and test deterministic ordering, pagination, empty states, incoming/outgoing deep links, refresh, Escape/outside-click behavior, mobile width, and cross-account isolation.

---

## 6. Lost & Found (Day 6 Phases A & B Live QA)

1. Browse `/lost-found` anonymously; test All/Lost/Found tabs, keyword search, category, location, Active/Resolved switch, sorting, mobile filter Sheet, and Back/Forward URL sync. Confirm zero prices, contact actions, or `REMOVED`/`SALE` posts appear.
2. Open `/lost-found/create?type=FOUND` while logged out; confirm safe redirect back after OTP sign-in. Create `LOST` and `FOUND` posts with optional condition, upload photos, confirm EXIF stripping & `khoj/development/listings/<postId>` storage, and verify partial image upload failure draft recovery (`sessionStorage`).
3. Verify `/api/lost-found/[id]/images` rejects `SALE` listings (`404`), `RESOLVED`/`REMOVED` posts (`409`), >3 MiB files (`413`), and non-owners (`403`). Verify deleting a photo removes the DB row and remote Cloudinary asset.
4. Open `/lost-found/[id]` for `ACTIVE LOST`, `ACTIVE FOUND`, `RESOLVED`, and `REMOVED`: confirm reporter email never renders, only eligible non-reporters see the ownership claim action on ACTIVE FOUND posts, and `REMOVED` returns 404.
5. Open `/lost-found/[id]/edit` as non-owner (`Permission denied`) and on `RESOLVED` (`locked`); confirm post `type` cannot be modified.
6. In `/dashboard/lost-found`, mark a post `RESOLVED` and remove another post via confirmation dialogs; verify `/dashboard` shows separated Marketplace vs. Lost & Found counts.

---

## 7. Ownership Claims (Day 6 Phase C Live QA)

1. Confirm unauthenticated `GET`/`POST /api/lost-found/[id]/claims`, `/api/claims/incoming`, `/api/claims/outgoing`, and `GET`/`PATCH /api/claims/[id]` all return `401` with `Cache-Control: no-store`.
2. As Claimant A on Finder B's `ACTIVE FOUND` post, test proof bounds (`<20` and `>2000` chars rejected `400`), valid claim creation (`201`), duplicate claim rejection (`409`), self-claim rejection (`400`), `LOST`/`SALE` listing rejection (`404`), and `429` rate limits (`Retry-After`).
3. Verify `Claim.proof` never appears in public `/lost-found` HTML/RSC payloads, `/api/lost-found/**`, `/api/notifications`, or third-party `GET /api/claims/[id]` requests (`403`).
4. As Claimant A and Claimant C, submit pending claims on the same `ACTIVE FOUND` post. As Finder B, approve Claimant A's claim: confirm Claimant A transitions to `APPROVED`, Claimant C atomically transitions to `REJECTED`, the post remains `ACTIVE` (not auto-`RESOLVED`), and new claims from Claimant D reject (`409`).
5. Run concurrent database `Serializable` approval races (approving Claimant A and Claimant C simultaneously) and verify one succeeds while the other receives `409` without allowing two `APPROVED` claims.
6. Confirm resolving or removing the `FOUND` post blocks decisions on any remaining historical pending claims (`409`) and verify `getClaimCounts` excludes closed posts from `incomingPending`.

## 8. Secure claim recovery disclosure (Day 6 D2B — live verification pending)

- [ ] Provision disposable claim-disclosure keys under a separate test purpose. Confirm Marketplace keys cannot decrypt claim ciphertext and vice versa.
- [ ] Run the exact disposable-Neon migration, trigger, rollback, and concurrency checklist in `docs/CLAIM_DISCLOSURE_SECURITY.md`; preserve logs without contact values or ciphertext.
- [ ] Confirm the migration aborts safely when seeded duplicate APPROVED claims exist, then succeeds after removing the disposable conflict. Verify historical `decidedAt` remains null.
- [ ] As Finder B, approve Claimant A without sharing. Confirm approval succeeds and no contact exists. Then share each channel with a blank-by-default input and unchecked consent; confirm login email is never shown or selected.
- [ ] Confirm claimant, finder, rejected claimant, and unrelated-user authorization for metadata, reveal, create, and revoke exactly matches the security matrix.
- [ ] Inspect initial HTML/RSC/API responses and browser storage for a distinctive contact marker. It must appear only after intentional reveal and disappear on Hide, revocation, close, account change, and navigation.
- [ ] Delay reveal, switch accounts, and finish the response. Confirm abort/generation isolation prevents stale plaintext restoration. Interrupt create/delete responses and verify read-only authoritative recovery without duplicate mutation.
- [ ] Verify safe `tel:`, `wa.me`, and encoded `mailto:` links, clipboard failure copy, keyboard/focus behavior, public-place handover guidance, seven-day copy, and prior-copy warning.
- [ ] Advance database time/test expiry boundary: reveal must fail immediately before cleanup. Run overlapping bounded cleanup batches and verify ciphertext/IV/tag erasure and idempotency.
- [ ] Race create/create, approve/create, create/resolve, create/remove, reveal/revoke, duplicate revoke, and two approvals. Confirm one approved claim, terminal one-shot sharing, database-time monotonic timestamps, and complete rollback on forced errors.
- [ ] Confirm RESOLVED and REMOVED transitions erase active claim disclosure payloads. Confirm no renewal or reactivation path exists.
- [ ] Do not approve production while `Claim.proof` remains plaintext. Complete the separate proof encryption/backfill/erasure/retention/restore checklist first.

---

## 9. Accessibility & Responsive Polish

- Test keyboard-only tabbing, visible focus rings, `prefers-reduced-motion`, mobile drawer & sheet controls across `375px`, `768px`, and `1440px` viewports, and zero console/hydration warnings.

## 10. Ownership claim frontend verification (pending)

- [ ] From a signed-out FOUND page, sign in and return to the same item. Check self-claim restrictions, resolved posts, and existing pending, approved and rejected claims.
- [ ] Submit disposable evidence using a keyboard. Check the 20 and 2000 character boundaries, whitespace, privacy warning, counter, double-click protection, focus return and mobile dialog scrolling.
- [ ] Open both mailbox tabs and filter by each status. Follow pagination and browser history. Compare actionable pending and total counts on the mailbox and overview.
- [ ] Inspect HTML, RSC, list, lookup and mutation responses for a distinctive dummy proof. Only the authorized detail GET should return it. Check Cache-Control, logging, instrumentation and browser storage.
- [ ] Delay the detail GET, close the dialog, switch accounts in another tab and navigate back. Verify previously visible evidence disappears and a delayed response cannot restore it. Check outsider access and claimant decision denial.
- [ ] Cancel a decision, then approve one of two competing claims. Check the confirmation, actual result, refreshed counts and competing rejection. Interrupt the PATCH response and verify recovery through one GET.
- [ ] Verify the approved post stays active before return. Exercise resolved and removed approved states, historical pending decisions, legacy null decision times, and the working secure recovery panel.

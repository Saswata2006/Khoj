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

---

## 11. Day 7 Phase B2 & B3 — Moderation Migration & Live QA (catalog verified; write tests pending)

- [x] **Disposable-Neon Migration & Catalog Verification (`20261130130000_add_moderation_reports_audit`, 30 Nov 2026):** Applied exclusively to `dev-phase-d4-disclosures` (`khoj`); confirmed all 5 migrations applied with intact checksums, `moderation_actions`, `ReportReason` (7), `ModerationActionType` (3), `legacyReason`/`decidedAt`/`decidedById`, triggers (`reports_description_length_trigger`, `reports_terminal_status_trigger`, `moderation_actions_append_only_trigger`), `RESTRICT` audit FKs, indexes, and intact disclosure structures (`0` historical reports on branch).
- [ ] **Legacy Report Moderation & Triggers (write test pending):** Seed legacy free-text `Report.reason`, oversized `description` (>1000 chars), and legacy null-`decidedAt` terminal reports; confirm `legacyReason` preservation, moderating oversized `PENDING` reports succeeds without truncation, `UPDATE`/`DELETE` on `moderation_actions` fails (`42501`), `DELETE` on referenced `User`/`Listing`/`Report` fails FK restrict, and mutating terminal `reports` fails (`23514`).
- [ ] **Live Concurrency Races (write test pending):** Run concurrent report submission, concurrent report decisions, listing removal vs disclosure creation, atomic disclosure erasure (`ContactDisclosure` & `ClaimDisclosure`), and forced moderation rollback on disposable PostgreSQL data.
- [ ] **Reporting & Privacy QA (pending):** Verify non-owners can report `ACTIVE`/`SOLD`/`RESOLVED` posts across Marketplace and Lost & Found, self-reporting (`400`), duplicates (`409`), `OTHER` description requirement, and `429` rate limits (`Retry-After`). Confirm SSR/HTML/notifications never expose reporter identity or internal moderation reasons to listing owners.
- [ ] **Admin Moderation & Pending Action Counts QA (pending):** Verify non-admin `403`, stale demoted-admin `403`, mandatory moderation reason + `confirmRemoval` dialog, unchanged Cloudinary assets, and immediate `incomingPending` bell count reduction on listing removal (while preserving `SOLD` decline-only counts and historical `outgoingPending`).

---

## 12. Day 7 Phase C2–C4A — Ownership Proof Encryption & Live Rehearsal

- [x] **Disposable-Neon Migration & Catalog Verification (`20261130160000_add_claim_proof_encryption`, 30 Nov 2026):** Confirmed independent 32-byte v1 keys across all 3 purposes (`CONTACT_DISCLOSURE`, `CLAIM_DISCLOSURE`, `CLAIM_PROOF`) and `0` existing claims on `dev-phase-d4-disclosures`; applied migration via `DIRECT_URL`, confirmed all 6 migrations applied with intact checksums, nullable `proof`, encrypted/lifecycle columns, 3-state `claims_proof_envelope_state_check`, timestamp/key checks, partial indexes, `listings_claim_proof_close_trigger`, and intact disclosure/moderation structures.
- [x] **Legacy Backfill & DB Constraints (`PASSED`, 30 Nov 2026 on `dev-phase-d4-disclosures`):** Seeded 4 synthetic `c4a_%` legacy claims; verified encryption, authenticated decryption equality, idempotency (`4` -> `0`), failed-verification rollback, null `decidedAt` preservation, post-cutoff `createdAt` clamp fix, and `23514` rejection of all 8 invalid DB envelope/timestamp states.
- [x] **Live Retention, Cleanup, Key Rotation & Concurrency (`PASSED`, 30 Nov 2026 on `dev-phase-d4-disclosures`):** Verified `cleanupExpiredClaimProofs` (`1` -> `0`, unexpired untouched), `listings_claim_proof_close_trigger` on owner `RESOLVED`/`REMOVED`, admin removal + `moderation_actions` in rolled-back tx, multi-connection `SKIP LOCKED` and `Serializable` (`40001`) conflict handling, in-memory `v1`/`v2` key rotation + fail-closed tampering/AAD checks, and full `c4a_%` cleanup back to baseline (`claims: 0, legacyPlaintextClaims: 0`).
- [ ] **Committed Admin Moderation Audit Test (`NOT RUN` on `dev-phase-d4-disclosures`):** Committed `moderation_actions` rows are append-only (`RESTRICT` FKs); run only on a separate disposable child branch.
- [ ] **Concurrent Multi-Worker Backfill on Eligible Plaintext Rows (`NOT RUN`):** C4A tested concurrent backfill workers on an already-migrated queue (`0`); multi-worker contention against active `proof IS NOT NULL` rows remains to be tested on a disposable child branch.
- [x] **Final Plaintext Elimination (`20261130180000_enforce_encrypted_claim_proof`, C4C `PASSED` on `dev-phase-d4-disclosures`, 30 Nov 2026):** Applied 7th migration (`0dcff9d4827abdb808d80a50339503f63ccdf628b571abd153279ea9d4ce6b8c`), verified `claims_proof_final_state_check` (`"proof" IS NULL`), verified live `23514` rejections across all 9 invalid plaintext/envelope/update/key-version/erasure cases + valid encrypted/erased/cleanup/closure-trigger acceptances inside a rollback-only transaction, and confirmed exact baseline (`totalClaims: 0, legacyPlaintextClaims: 0`). Physical `"proof"` column drop remains deferred until after production backup/restore drills.

---

## 13. Day 7 Phase D — Authenticated Scheduled Security Maintenance

- [x] **Live Cron Auth, Advisory-Lock, Cleanup & Timeout Verification (`PASSED`, 30 Nov 2026 on `dev-phase-d4-disclosures`):** Verified `GET /api/cron/cleanup` (`401`/`405`/`503`/`200` `no-store`) locally against `next start`, live bounded cleanup of expired proofs (`1` + `1` -> `0`) & claim disclosures (`1` -> `0`) with unexpired/erased/revoked rows untouched, `pg_try_advisory_xact_lock` `SKIPPED` contention & release, `FOR UPDATE SKIP LOCKED`, `57014` `statement_timeout`, `40001` SSI conflict, live AES-256-GCM approval integrity checks, rollback-only duplicate report (`23505`) & `moderation_actions_append_only_trigger` (`UPDATE`/`DELETE` rejection), and exact `e1_%` cleanup back to baseline (`totalClaims: 0, claimDisclosures: 0, users: 1, listings: 0, reports: 0, moderationActions: 0`).
- [ ] **Committed Moderation Audit & Eligible-Row Concurrent Backfill (`NOT RUN`):** Require separate disposable child branches (and 6-migration transitional state for legacy plaintext backfill).
- [ ] **Phase E2–F Release Gates (`NOT RUN`):** Credential rotation, external alerting, two-account browser QA, SMTP/Cloudinary live QA, and production activation approval (tracked in [PRODUCTION_RELEASE_CHECKLIST.md](PRODUCTION_RELEASE_CHECKLIST.md)).

---

## 14. Day 7 Phase E3A–E3B — Service Readiness & Ordered Two-Account Manual QA

### E3A Readiness Results (30 November 2026)
- [x] **Neon `SELECT 1` (`PASSED`):** Connected to `dev-phase-d4-disclosures` (`khoj`), `7/7` migrations applied. *(Note: local `.env` `DIRECT_URL` currently uses `-pooler` hostname — flag for `.env` fix before local migrations.)*
- [x] **SMTP `transporter.verify()` (`PASSED` — Auth Only):** Authenticated cleanly; actual OTP email delivery remains `NOT RUN` (Test 1 below).
- [x] **Cloudinary `api.ping()` (`PASSED` — Auth Only):** Authenticated cleanly (`status: "ok"`); actual image upload/delete permissions remain `NOT RUN` (Test 3 below).
- [x] **Local App HTTP Routes (`PASSED` on `http://localhost:3005`):** Port `3000` was occupied by an older stale `next dev` process (left untouched); `npx next start -p 3005` serves `/`, `/api/health` (`{"status":"ok","database":"connected"}`), `/login`, `/marketplace`, `/lost-found` (`200`), and `/api/admin/*` (`401`).
- [ ] **Automated Browser Smoke Checks (`NOT RUN` — Chrome DevTools unavailable):** `DevToolsActivePort` not found in `/Users/Saswata007/Library/Application Support/Google/Chrome/DevToolsActivePort`; manual desktop/mobile smoke & console checks remain open for Phase E3B.

### Ordered Two-Account Manual QA Checklist (`NOT RUN` — Execute in Phase E3B)
Use synthetic listing titles, fictional phone/email contacts, and fictional ownership evidence. Use **Account A** (Seller / Finder / Reporter) and **Account B** (Buyer / Claimant / Second User).

1. **Real email OTP authentication (`NOT RUN`):**
   - *Account / Route:* Account A & Account B on `/login` -> `/verify`.
   - *Action:* Request OTP for two real test inboxes and complete verification.
   - *Expected / DB:* Real OTP email received; `users` (`emailVerified = true`), `sessions` created; `OTP_HASH_SECRET` hashes verified.
   - *Pass/Fail:* Pass if both accounts sign in without console errors; fail on delivery/verification error.
2. **Profile completion (`NOT RUN`):**
   - *Account / Route:* Account A & Account B on `/profile`.
   - *Action:* Update display name and save.
   - *Expected / DB:* Toast/confirmation shown; `users.name` updated.
   - *Pass/Fail:* Pass if persisted across reload; fail if rejected or stale.
3. **Marketplace listing creation & image upload (`NOT RUN`):**
   - *Account / Route:* Account A on `/marketplace/create`.
   - *Action:* Create synthetic `SELL` listing with 1–2 test images.
   - *Expected / DB:* Cloudinary upload succeeds (`khoj/development`); `listings` (`type='SELL', status='ACTIVE'`) and `listing_images` rows created.
   - *Pass/Fail:* Pass if listing renders with images; fail on upload/signature error.
4. **Marketplace search & filtering (`NOT RUN`):**
   - *Account / Route:* Account B on `/marketplace`.
   - *Action:* Filter by category/condition and search keyword.
   - *Expected / DB:* Matching synthetic listing appears; read-only query.
   - *Pass/Fail:* Pass if filtering matches DB state.
5. **Contact request submission (`NOT RUN`):**
   - *Account / Route:* Account B on `/marketplace/[id]`.
   - *Action:* Submit contact request with short message.
   - *Expected / DB:* `contact_requests` (`status='PENDING'`) created; Account A notification bell increments.
   - *Pass/Fail:* Pass if created and duplicate/self-request blocked.
6. **Seller approval & encrypted contact sharing (`NOT RUN`):**
   - *Account / Route:* Account A on `/dashboard/contact-requests`.
   - *Action:* Approve request and share fictional `PHONE`/`EMAIL` with consent.
   - *Expected / DB:* `contact_requests.status='APPROVED'`; `contact_disclosures` row stores AES-256-GCM ciphertext (`encryptedValue`, 12B IV, 16B tag).
   - *Pass/Fail:* Pass if saved without plaintext in DOM/network response.
7. **Contact reveal & revocation (`NOT RUN`):**
   - *Account / Route:* Account B reveals, then Account A revokes on `/dashboard/contact-requests`.
   - *Action:* Click Reveal (Account B), then Revoke (Account A), then reload/re-check (Account B).
   - *Expected / DB:* Decrypted contact shown in memory only; revocation sets `revokedAt` and nulls ciphertext/IV/tag; subsequent reveal fails.
   - *Pass/Fail:* Pass if revoked contact is permanently inaccessible.
8. **Marking a listing sold (`NOT RUN`):**
   - *Account / Route:* Account A on `/dashboard/listings` or `/marketplace/[id]`.
   - *Action:* Mark listing `SOLD`.
   - *Expected / DB:* `listings.status='SOLD'`; active `contact_disclosures` erased (`revokedAt` set, ciphertext nulled).
   - *Pass/Fail:* Pass if post shows `SOLD` and disclosures erased.
9. **Lost & Found listing creation (`NOT RUN`):**
   - *Account / Route:* Account A on `/lost-found/create`.
   - *Action:* Create synthetic `FOUND` listing.
   - *Expected / DB:* `listings` (`type='FOUND', status='ACTIVE'`) created.
   - *Pass/Fail:* Pass if visible on `/lost-found` with zero private claims/proof.
10. **Ownership claim submission & encrypted evidence retrieval (`NOT RUN`):**
    - *Account / Route:* Account B on `/lost-found/[id]`; Account A on `/dashboard/claims`.
    - *Action:* Submit fictional proof (20–2000 chars); Account A opens `View claim details`.
    - *Expected / DB:* `claims` stores `proof = NULL`, `encryptedProof`, IV, tag, `proofExpiresAt` (+30d); `GET /api/claims/[id]` (`Cache-Control: no-store`) decrypts for participants only.
    - *Pass/Fail:* Pass if summary APIs omit `proof` and detail dialog clears evidence on close.
11. **Claim approval & recovery contact sharing (`NOT RUN`):**
    - *Account / Route:* Account A on `/dashboard/claims`.
    - *Action:* Approve Account B's claim and share fictional recovery contact; Account B reveals.
    - *Expected / DB:* `claims.status='APPROVED'`, `proofExpiresAt` capped at `<= 7d`; `claim_disclosures` stores AES-256-GCM ciphertext; Account B reveals recovery contact.
    - *Pass/Fail:* Pass if approval + reveal work and competing claims auto-reject.
12. **Listing resolution & evidence erasure (`NOT RUN`):**
    - *Account / Route:* Account A on `/lost-found/[id]` or `/dashboard/lost-found`.
    - *Action:* Mark `FOUND` listing `RESOLVED`.
    - *Expected / DB:* `listings.status='RESOLVED'`; trigger erases `claims` encrypted proof (`proofErasedAt` set) and `claim_disclosures` (`revokedAt` set).
    - *Pass/Fail:* Pass if `ClaimReview` shows erased state and disclosure is inaccessible.
13. **Report submission (`NOT RUN`):**
    - *Account / Route:* Account B on `/marketplace/[id]` or `/lost-found/[id]`.
    - *Action:* Submit non-owner report with `ReportReason`.
    - *Expected / DB:* `reports` (`status='PENDING'`) created; self-report (`400`) and duplicate (`409`) rejected.
    - *Pass/Fail:* Pass if reporter identity is hidden from listing owner.
14. **Administrator moderation & audit history (`NOT RUN` — Requires Separate Disposable DB):**
    - *Account / Route:* Admin user on `/admin/reports` and `/admin/listings` (**DO NOT run committed `moderation_actions` on `dev-phase-d4-disclosures`**; use a separate disposable branch because `moderation_actions` is append-only with `ON DELETE RESTRICT` FKs).
    - *Action:* Dismiss report or remove listing with `confirmRemoval` and rationale.
    - *Expected / DB:* `moderation_actions` appended; `listings.status='REMOVED'`; active proofs/disclosures erased.
    - *Pass/Fail:* Pass if audit row is immutable and evidence/disclosures are erased.
15. **Cross-account authorization & privacy (`NOT RUN`):**
    - *Account / Route:* Account B (or non-participant) requesting Account A's `/api/claims/[id]`, `/api/contact-requests/[id]/contact-disclosure`, `/admin/**`.
    - *Action:* Attempt direct API/URL access across accounts and unauthenticated SSR inspection.
    - *Expected / DB:* `403` on cross-account private endpoints, `403` for non-participant `ADMIN`, zero secrets/proof in HTML/RSC.
    - *Pass/Fail:* Pass if all unauthorized accesses fail closed.
16. **Logout & session invalidation (`NOT RUN`):**
    - *Account / Route:* Account A & Account B via Logout button -> `/dashboard`.
    - *Action:* Sign out, then navigate back or reload `/dashboard`.
    - *Expected / DB:* `sessions` row deleted/invalidated; `/dashboard` redirects to `/login`.
    - *Pass/Fail:* Pass if no stale private data remains visible.
17. **Mobile responsiveness & accessibility (`NOT RUN`):**
    - *Account / Route:* Mobile viewport (`390x844`) across `/`, `/marketplace`, `/lost-found`, `/dashboard`, dialogs.
    - *Action:* Keyboard Tab/Escape navigation, contrast & focus-ring check, horizontal overflow check.
    - *Expected / DB:* Zero horizontal overflow, visible focus rings, Escape closes dialogs and clears sensitive state.
    - *Pass/Fail:* Pass if all interactive flows are keyboard-accessible and responsive.

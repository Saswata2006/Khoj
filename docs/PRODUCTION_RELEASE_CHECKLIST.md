# Khoj — Production Release Security & Operations Checklist

**Status:** Phase E4 Final Audit Complete; Production Deployment **NO-GO** Pending Configuration, Security, QA, and Operations Gates
**Base Branch:** `feat/day-7-admin-deployment`

---

## 1. Remaining Security Blockers (Must Close Before Production Launch)

- [ ] **Correct direct database routing:** The 30 November 2026 redacted local check found `DATABASE_URL` correctly pooled but `DIRECT_URL` also pooled. Replace only `DIRECT_URL` with the matching non-pooled Neon endpoint before any migration or hosted release; then rerun the redacted production-environment validator. No credential value was printed or changed during the audit.
- [ ] **Phase E2 Credential Rotation & KMS Provisioning:** Rotate all local/development secrets and provision independent managed KMS/secrets-manager keys for all three AES-256-GCM purposes (`CONTACT_DISCLOSURE_KEYS`, `CLAIM_DISCLOSURE_KEYS`, `CLAIM_PROOF_KEYS`), `BETTER_AUTH_SECRET`, `OTP_HASH_SECRET`, `CRON_SECRET`, Neon credentials, SMTP credentials, and Cloudinary API keys.
- [ ] **Separate Disposable Child-Branch Rehearsals:**
  - Committed `moderation_actions` audit fixture + concurrent admin report decisions (`ON DELETE RESTRICT` + append-only trigger).
  - Concurrent multi-worker `backfillLegacyClaimProofs()` against **eligible `proof IS NOT NULL` rows** on a separate branch held at the 6-migration transitional state (`20261130160000_add_claim_proof_encryption`).
- [ ] **Two-Account Browser & Accessibility QA:** Live browser verification of Lost & Found claim proof isolation, contact reveal/revoke, account switching, `ADMIN` isolation, reporting/moderation UI, keyboard navigation, contrast, reduced motion, and mobile layouts.
- [x] **External Service Auth Preflight (`PASSED` in Phase E3A, 30 Nov 2026):** Neon `SELECT 1`, SMTP `transporter.verify()`, and Cloudinary `api.ping()` all authenticated cleanly. Actual OTP email delivery and Cloudinary upload/delete permissions remain `NOT RUN` (covered in Phase E3B manual QA).
- [ ] **External Services & Edge QA (`NOT RUN`):** Disposable SMTP OTP delivery, Cloudinary upload/delete/compensation, and trusted proxy IP header (`x-real-ip` / `x-forwarded-for`) verification in hosted Vercel topology.
- [ ] **Phase E Monitoring & Alerting Activation:** Configure external alerts for failed/partial cron runs, missing daily runs, growing backlog (`hasMore: true`), `database_timeout` (`57014`), and `401`/`503` spikes on `GET /api/cron/cleanup`.
- [ ] **Production Backup & Restore Drill:** Rehearse Neon point-in-time recovery + encrypted payload decryption before any future `DROP COLUMN "proof"` migration.

---

## 2. Phase E2 Credential-Rotation Checklist (Prioritized)

1. **P0 — Database (`DATABASE_URL`, `DIRECT_URL`):** Provision isolated production Neon branch/role with least-privilege runtime vs migration credentials.
2. **P0 — Encryption Keys (`CLAIM_PROOF_KEYS`, `CLAIM_DISCLOSURE_KEYS`, `CONTACT_DISCLOSURE_KEYS`):** Generate three independent 32-byte keys (`version:base64`) in managed secrets/KMS; never reuse across purposes; retain historical versions for active ciphertext and backups.
3. **P0 — Auth & OTP (`BETTER_AUTH_SECRET`, `OTP_HASH_SECRET`):** Generate fresh `>= 32`-byte secrets (`openssl rand -hex 32`).
4. **P0 — Maintenance (`CRON_SECRET`):** Generate fresh `>= 32`-byte secret (`openssl rand -hex 32`); configure in Vercel Production only.
5. **P1 — External Services (`SMTP_PASS`, `CLOUDINARY_API_SECRET`):** Provision production-scoped app passwords / API keys and dedicated Cloudinary folder namespace.

---

## 3. Production Environment Variables

- **Public (`NEXT_PUBLIC_*`):** `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_APP_URL` (must be `https://`, non-localhost), `NEXT_PUBLIC_CAMPUS_NAME`, `NEXT_PUBLIC_SUPPORT_EMAIL` (optional).
- **Server-only secrets & target binding:** `PRODUCTION_DATABASE_HOST` (explicit non-pooled production Neon hostname; enforced in hosted production by `src/lib/production-env.ts` alongside `DATABASE_URL` pooled `-pooler` + `DIRECT_URL` non-pooled `sslmode=require` parity and rejection of known disposable DBs), `DATABASE_URL`, `DIRECT_URL`, `BETTER_AUTH_SECRET`, `OTP_HASH_SECRET`, `BETTER_AUTH_URL` (must match `NEXT_PUBLIC_APP_URL` origin), `CONTACT_DISCLOSURE_KEYS`, `CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION`, `CLAIM_DISCLOSURE_KEYS`, `CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION`, `CLAIM_PROOF_KEYS`, `CLAIM_PROOF_ACTIVE_KEY_VERSION`, `CRON_SECRET`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.
- **Hosted-production distinction:** `src/lib/production-env.ts` enforces these checks when `VERCEL_ENV === "production"` (or `KHOJ_ENFORCE_PRODUCTION_ENV === "1"`) outside `NEXT_PHASE === "phase-production-build"`, keeping local dev, preview deployments, and isolated CI `NODE_ENV=production` builds functional.

---

## 4. Transitional Migration Artifact & Deployment / Rollback Prerequisites

- **Existing non-empty databases:** Because Day 7 C2–E1 changes are currently uncommitted, prepare a **separately reviewed transitional migration artifact** containing migrations only through `20261130160000_add_claim_proof_encryption` (preserving original checksums). Apply it first, run verified `backfillLegacyClaimProofs()`, confirm `SELECT count(*) FROM "claims" WHERE "proof" IS NOT NULL` = `0`, and only then apply `20261130180000_enforce_encrypted_claim_proof`.
- **New empty production databases:** Confirm `0` claims and run `prisma migrate deploy` across all 7 migrations.
- **Git, CI & Dependency Audit:** Commit and review `feat/day-7-admin-deployment` PR with CI passing (`prisma generate/validate`, `tsc --noEmit`, `eslint`, `vitest run` 362/362, `next build` 40/40).
  - **Phase E2B Dependency Security Remediation:** `effect` was upgraded from `3.20.0` to `3.22.1` via targeted `overrides` in `package.json` (`prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/config@7.10.1` preserved), patching `GHSA-7589-6fvf-x4pw`. Both `npm audit` and `npm audit --omit=dev` report **`0` vulnerabilities**.
- **Migration & Preview Safeguards:** `prisma.config.ts` enforces non-pooled, non-disposable `DIRECT_URL` matching `PRODUCTION_DATABASE_HOST` when `KHOJ_PRODUCTION_MIGRATION=1` (or `VERCEL_ENV=production` during `migrate`); `validatePreviewEnvironment()` prevents Vercel preview deployments from targeting `PRODUCTION_DATABASE_HOST`.
- **Rollback:** Forward fixes are required once C2+ encrypted rows (`proof = NULL`) or `20261130180000` are active. Do not drop `"proof"` until after production backup/restore drills pass.

## 5. Phase E4 Final Audit (30 November 2026)

**Automated verification (`PASSED`):** An isolated `.env`-free copy completed `npm ci`, Prisma Client generation, `prisma validate`, TypeScript, ESLint, all **362 tests across 33 files**, `npm audit`, `npm audit --omit=dev`, and `next build --webpack`. Both dependency audits reported `0` vulnerabilities; Webpack compiled successfully and generated **40/40** pages. The clean-install CSS artifact was 72,683 bytes and contained representative Tailwind layout utilities and Premium Dark V2 classes. The live checkout's `git diff --check` passed.

**Focused security result:** No critical or high-severity source-code defect was confirmed. Database-authoritative admin checks, participant-only proof/disclosure access, transactional claim approval, append-only moderation controls, bounded maintenance execution, and constant-time cron authentication remain present. The release is nevertheless **NO-GO** because the effective `DIRECT_URL` is pooled, production resources/secrets and rotation are not complete, hosted trusted-proxy behavior is unverified, required manual QA and two disposable-branch rehearsals remain unverified, and monitoring plus backup/restore procedures are not active.

**Configuration and Git state:** Local app/auth origins both resolve to `http://localhost:3000`; required local variables are present; `.env*` files are ignored and only `.env.example` is tracked. Actual production credential separation cannot be certified because production provisioning is pending. HEAD is `1f3c85e` on `feat/day-7-admin-deployment`; request-time authorization startup corrections and this audit documentation remain uncommitted. GitHub PR #7 is still a clean draft against `main`, but its head is `feat/day-6-lost-and-found`, not the Day 7 branch.

**Required Git/PR order (no actions taken):** (1) correct and redacted-validate local/hosted database routing without staging `.env`; (2) review and commit the request-time authorization correction and audit documentation on `feat/day-7-admin-deployment`; (3) push that branch; (4) finish review and merge draft PR #7 first; (5) open a separate Day 7 PR from `feat/day-7-admin-deployment` to the updated `main`; (6) require fresh CI and review; (7) create an isolated non-production Vercel preview only after preview environment/database isolation is verified; (8) close every unchecked release gate before production approval.

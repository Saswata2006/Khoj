# Khoj — Scheduled Security Maintenance Architecture & Operations (Phase D)

**Status:** Phase D Implemented Locally (`GET /api/cron/cleanup`, `runScheduledCleanup()`, `vercel.json` unactivated; no live Neon cleanup executed)  
**Endpoint:** `GET /api/cron/cleanup` (`Cache-Control: no-store`)  
**Environment Variable:** `CRON_SECRET`

---

## 1. Scheduler Architecture & Cleanup Services

`runScheduledCleanup()` (`src/lib/services/maintenance.ts`) orchestrates bounded, idempotent erasure of expired sensitive payloads using database-authoritative `CURRENT_TIMESTAMP(3)`:

1. **`cleanupExpiredClaimProofs(100, { timeoutMs })` (`src/lib/services/claim-proof-maintenance.ts`):** Erases expired `Claim` ownership evidence (`proofErasedAt IS NULL AND proofExpiresAt <= CURRENT_TIMESTAMP(3)`), nulling `proof`, `encryptedProof`, `proofEncryptionIv`, `proofEncryptionTag`, and `proofEncryptionKeyVersion`, and setting `proofErasedAt = GREATEST(CURRENT_TIMESTAMP(3), createdAt)` while preserving claim history.
2. **`cleanupExpiredClaimDisclosures(100, { timeoutMs })` (`src/lib/services/claim-disclosures.ts`):** Erases expired `ClaimDisclosure` contact payloads (`revokedAt IS NULL AND expiresAt <= CURRENT_TIMESTAMP(3)`), nulling `encryptedValue`, `encryptionIv`, and `encryptionTag`, and setting `revokedAt = GREATEST(CURRENT_TIMESTAMP(3), consentedAt)` while preserving disclosure metadata.

No decryption of ownership evidence or contact disclosures is performed during cleanup. Marketplace contact disclosures, moderation audit records, reports, and user records are not subject to automated Phase D expiry.

---

## 2. Authentication Contract (`GET /api/cron/cleanup`)

- **Authorization header:** Requires `Authorization: Bearer <CRON_SECRET>` validated with constant-time SHA-256 `timingSafeEqual` comparison before any database access.
- **Fail-closed configuration:** Missing or under-length (`< 32` characters) `CRON_SECRET` returns HTTP `503` (`Cache-Control: no-store`) with zero database calls. Missing/invalid credentials return HTTP `401` (`Cache-Control: no-store`).
- **Disallowed auth & inputs:** Never authorizes via user sessions, `ADMIN` roles, `User-Agent` headers, query-string secrets, or proxy headers. All client-supplied query parameters are ignored; only `GET` is exported.
- **Credential nature:** `CRON_SECRET` is a **reusable bearer credential**, not a cryptographically signed one-time request.

---

## 3. Replay & Concurrency Controls and Limitations

- **Concurrency coordination:** `runScheduledCleanup()` acquires a PostgreSQL transaction-scoped advisory lock (`pg_try_advisory_xact_lock(75461001, 1)`) inside an outer coordinator transaction. If already held, the invocation immediately returns `status: "SKIPPED"` (`200`) with zero cleanup queries. Transaction-scoped locks automatically release on completion, rollback, or connection drop—preventing stuck locks after serverless crashes—and do not deadlock with `cleanupExpiredClaimProofs` or `cleanupExpiredClaimDisclosures`.
- **Idempotent row locking:** Each cleanup batch runs in its own `Serializable` transaction using `FOR UPDATE SKIP LOCKED` and `proofErasedAt IS NULL` / `revokedAt IS NULL` predicates.
- **Duplicate-delivery vs. cryptographic replay prevention:** `pg_try_advisory_xact_lock` + `SKIP LOCKED` protect against overlapping concurrent runs and duplicate row erasure, **not** cryptographic one-time replay across sequential requests. Because `CRON_SECRET` is a reusable bearer secret, strict sequential replay prevention (nonce/jti tracking or persistent run-ledger cooldowns) would require a dedicated `maintenance_runs` table/migration (not introduced in Phase D).

---

## 4. Execution, Batching Limits & Error Handling

- **Batch size:** `100` records per batch (`MAINTENANCE_BATCH_SIZE`).
- **Batch cap:** `10` batches per cleanup type per invocation (`MAINTENANCE_MAX_BATCHES_PER_TYPE`, max `1,000` records per type per run).
- **Execution budget:** `30,000 ms` (`MAINTENANCE_MAX_EXECUTION_BUDGET_MS`).
- **Database timeouts:** `8,000 ms` per-batch `statement_timeout` via parameterized `SELECT set_config('statement_timeout', ..., true)` plus matching Prisma `$transaction` `timeout`/`maxWait` limits (never relying on an uncancellable `Promise.race`).
- **Statuses & error handling:**
  - `SUCCEEDED` (`200`): All expired records drained (`hasMore: false`) or budget/batch cap reached cleanly (`hasMore: true`, `stoppedByBudget: true`).
  - `SKIPPED` (`200`): Overlapping run detected via advisory lock.
  - `PARTIAL` (`207`): At least one batch succeeded before a failure (`failureCategories` populated with sanitized labels such as `database_timeout`, `serialization_conflict`, `database_error`); completed erasures are preserved.
  - `FAILED` (`500`): Zero batches completed before failure.

---

## 5. Privacy & Retention Guarantees

- **Immediate access denial:** `getClaimById()`, `decideOwnershipClaim()`, and claim-disclosure reveal check `CURRENT_TIMESTAMP(3)` on every read/decision, denying expired evidence and disclosures immediately even if scheduled cleanup is delayed.
- **Cadence vs. erasure deadline:** A daily cron schedule (`0 0 * * *` UTC) is a cleanup cadence, **not** a guaranteed maximum physical erasure deadline if invocations fail or backlog exceeds `1,000` records/day.
- **Historical backups:** Live-table erasure does not purge historical PostgreSQL/Neon point-in-time snapshots; backups remain encrypted under versioned keys until backup retention expires.

---

## 6. Metrics & Alerting Requirements (Phase E Setup)

`runScheduledCleanup()` returns and logs (`[maintenance:cleanup]`) only:
`invocationId`, `status`, `durationMs`, `proofsErased`, `disclosuresErased`, `batchesCompleted`, `hasMore`, `stoppedByBudget`, and `failureCategories`. It never logs evidence, contact values, ciphertext, tags, keys, headers, emails, or user/claim IDs.

External alerts are **not yet active**; configure in Phase E for:
1. Any `FAILED` (`500`) or `PARTIAL` (`207`) maintenance run.
2. Missing successful daily execution (`> 26` hours since last `SUCCEEDED` run).
3. Repeated `hasMore: true` or `stoppedByBudget: true` runs (growing expired-record backlog).
4. Repeated `database_timeout` failure categories.
5. Spikes in `401` or `503` responses on `GET /api/cron/cleanup`.

---

## 7. `CRON_SECRET` Provisioning, Rotation & Vercel Configuration

- **Provisioning:** Generate at least 32 random bytes (`openssl rand -hex 32`) in Vercel Production environment variables (never commit secrets).
- **Rotation:** Update `CRON_SECRET` in Vercel Environment Variables and redeploy so the new secret takes effect atomically for subsequent Vercel Cron invocations; immediately invalidate compromised credentials.
- **Vercel configuration (`vercel.json`):**
  ```json
  {
    "crons": [
      {
        "path": "/api/cron/cleanup",
        "schedule": "0 0 * * *"
      }
    ]
  }
  ```
  - Uses UTC (`00:00 UTC` daily, compatible with Vercel Hobby limits). Exact invocation minute is not guaranteed by Vercel.
  - Vercel Cron Jobs execute only against **production deployments** and are classified as a legacy Vercel feature (production activation requires separate approval).
- **Safe manual invocation (authorized preview/dev testing only):**
  `curl -sS -H "Authorization: Bearer $CRON_SECRET" https://<authorized-deployment>/api/cron/cleanup`

---

## 8. Production Activation Checklist & Remaining Live Tests

- [ ] Provision `CRON_SECRET` (`>= 32` bytes) in target Vercel environment.
- [x] **Verify live `GET /api/cron/cleanup` auth, `pg_try_advisory_xact_lock`, `statement_timeout` (`57014`), and batch cleanup (`PASSED`, 30 Nov 2026 on `dev-phase-d4-disclosures`):** Verified `401`/`405`/`503`/`200` (`Cache-Control: no-store`) locally against `next start`, live bounded erasure of expired proofs (`1` + `1` -> `0`) and claim disclosures (`1` -> `0`) while preserving unexpired/erased/revoked rows, advisory-lock `SKIPPED` contention and release, `FOR UPDATE SKIP LOCKED`, `57014` timeout, `40001` SSI conflict, and full `e1_%` cleanup back to baseline (`claims: 0, claimDisclosures: 0`).
- [ ] Configure Phase E log-based alerting for the five thresholds in Section 6.
- [ ] Obtain explicit production deployment & cron activation approval.

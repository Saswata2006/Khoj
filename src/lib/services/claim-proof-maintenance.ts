import "server-only";
import type { ClaimStatus, ListingStatus, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  decryptClaimProof,
  encryptClaimProof,
} from "@/lib/claim-proof-crypto";

const PENDING_PROOF_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const TERMINAL_PROOF_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Fixed, persisted retention cutoff for legacy terminal claims that lack a
 * historical `decidedAt` timestamp. Never slides on repeated backfill runs.
 */
export const LEGACY_TERMINAL_PROOF_CUTOFF = new Date("2026-12-07T00:00:00.000Z");

const DEFAULT_BACKFILL_BATCH = 50;
const MAX_BACKFILL_BATCH = 200;
const DEFAULT_CLEANUP_BATCH = 100;
const MAX_CLEANUP_BATCH = 500;

export interface LegacyProofBackfillResult {
  processed: number;
  encrypted: number;
  erased: number;
  verified: number;
}

export interface ExpiredProofCleanupResult {
  erasedCount: number;
}

type CandidateClaimRow = {
  id: string;
  listingId: string;
};

type LockedListingRow = {
  id: string;
  userId: string;
  status: ListingStatus;
};

type LockedLegacyClaimRow = {
  id: string;
  listingId: string;
  claimantId: string;
  proof: string | null;
  status: ClaimStatus;
  decidedAt: Date | null;
  proofExpiresAt: Date | null;
  createdAt: Date;
};

type DatabaseNowRow = { now: Date };

async function databaseNow(tx: Prisma.TransactionClient): Promise<Date> {
  const rows = await tx.$queryRaw<DatabaseNowRow[]>`
    SELECT CURRENT_TIMESTAMP(3) AS "now"
  `;
  if (!(rows[0]?.now instanceof Date)) {
    throw new Error("Database clock unavailable.");
  }
  return rows[0].now;
}

function assertApprovedBackfillTarget(confirmedDatabaseHost: string): void {
  const expected = confirmedDatabaseHost.trim();
  if (!expected) {
    throw new Error("Explicit target database host confirmation is required.");
  }
  const rawUrl = process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!rawUrl) {
    throw new Error("Database URL is not configured for backfill.");
  }
  let actualHost: string;
  try {
    actualHost = new URL(rawUrl).hostname;
  } catch {
    throw new Error("Database URL is malformed.");
  }
  if (actualHost !== expected) {
    throw new Error(
      `Backfill target mismatch: expected "${expected}", got "${actualHost}".`
    );
  }
}

function computeLegacyProofExpiry(claim: LockedLegacyClaimRow): Date {
  if (claim.proofExpiresAt) {
    return claim.proofExpiresAt;
  }
  const thirtyDaysFromCreate = new Date(
    claim.createdAt.getTime() + PENDING_PROOF_LIFETIME_MS
  );
  if (claim.status === "PENDING") {
    return thirtyDaysFromCreate;
  }
  if (claim.decidedAt !== null) {
    const sevenDaysFromDecision = new Date(
      claim.decidedAt.getTime() + TERMINAL_PROOF_LIFETIME_MS
    );
    return new Date(
      Math.min(thirtyDaysFromCreate.getTime(), sevenDaysFromDecision.getTime())
    );
  }
  // Legacy terminal claim without decidedAt: preserve decidedAt = NULL and use
  // the fixed, persisted cutoff without extending an earlier 30-day deadline
  // or violating proofExpiresAt >= createdAt if created after the cutoff.
  return new Date(
    Math.max(
      claim.createdAt.getTime(),
      Math.min(
        thirtyDaysFromCreate.getTime(),
        LEGACY_TERMINAL_PROOF_CUTOFF.getTime()
      )
    )
  );
}

/**
 * Server-only, bounded, resumable backfill utility for migrating legacy
 * plaintext `Claim.proof` rows to AES-256-GCM ciphertext (`khoj-claim-proof-v1`).
 *
 * - Requires explicit `confirmedDatabaseHost` matching `DIRECT_URL` / `DATABASE_URL`.
 * - Preserves `listing -> claim` lock ordering (`FOR UPDATE OF l` then `FOR UPDATE OF c SKIP LOCKED`).
 * - Verifies authenticated decryption matches the original plaintext before clearing `proof`.
 * - Never logs original evidence or ciphertext.
 */
export async function backfillLegacyClaimProofs(options: {
  confirmedDatabaseHost: string;
  batchSize?: number;
}): Promise<LegacyProofBackfillResult> {
  assertApprovedBackfillTarget(options.confirmedDatabaseHost);
  const batchSize = Math.max(
    1,
    Math.min(MAX_BACKFILL_BATCH, Math.trunc(options.batchSize ?? DEFAULT_BACKFILL_BATCH))
  );

  return prisma.$transaction(
    async (tx) => {
      const candidates = await tx.$queryRaw<CandidateClaimRow[]>`
        SELECT "id", "listingId"
        FROM "claims"
        WHERE "proof" IS NOT NULL
        ORDER BY "id" ASC
        LIMIT ${batchSize}
      `;

      if (candidates.length === 0) {
        return { processed: 0, encrypted: 0, erased: 0, verified: 0 };
      }

      const listingIds = Array.from(
        new Set(candidates.map((row) => row.listingId))
      ).sort();
      const claimIds = candidates.map((row) => row.id);

      const lockedListings = await tx.$queryRaw<LockedListingRow[]>`
        SELECT "id", "userId", "status"
        FROM "listings"
        WHERE "id" = ANY(${listingIds}::text[])
        ORDER BY "id" ASC
        FOR UPDATE OF "listings"
      `;
      const listingById = new Map(lockedListings.map((l) => [l.id, l]));

      const lockedClaims = await tx.$queryRaw<LockedLegacyClaimRow[]>`
        SELECT "id", "listingId", "claimantId", "proof", "status", "decidedAt", "proofExpiresAt", "createdAt"
        FROM "claims"
        WHERE "id" = ANY(${claimIds}::text[])
          AND "proof" IS NOT NULL
        ORDER BY "id" ASC
        FOR UPDATE OF "claims" SKIP LOCKED
      `;

      if (lockedClaims.length === 0) {
        return { processed: 0, encrypted: 0, erased: 0, verified: 0 };
      }

      const now = await databaseNow(tx);
      let encrypted = 0;
      let erased = 0;
      let verified = 0;

      for (const claim of lockedClaims) {
        if (claim.proof === null) continue;
        const listing = listingById.get(claim.listingId);
        if (!listing) continue;

        if (listing.status !== "ACTIVE") {
          await tx.claim.update({
            where: { id: claim.id },
            data: {
              proof: null,
              encryptedProof: null,
              proofEncryptionIv: null,
              proofEncryptionTag: null,
              proofEncryptionKeyVersion: null,
              proofErasedAt: new Date(
                Math.max(now.getTime(), claim.createdAt.getTime())
              ),
            },
          });
          erased++;
          continue;
        }

        const context = {
          claimId: claim.id,
          listingId: claim.listingId,
          claimantId: claim.claimantId,
          finderId: listing.userId,
        };
        const sealed = encryptClaimProof(claim.proof, context);
        const roundTrip = decryptClaimProof(sealed, context);
        if (roundTrip !== claim.proof) {
          throw new Error("Backfill proof verification mismatch.");
        }
        verified++;

        const proofExpiresAt = computeLegacyProofExpiry(claim);
        await tx.claim.update({
          where: { id: claim.id },
          data: {
            proof: null,
            encryptedProof: Uint8Array.from(sealed.encryptedProof),
            proofEncryptionIv: Uint8Array.from(sealed.proofEncryptionIv),
            proofEncryptionTag: Uint8Array.from(sealed.proofEncryptionTag),
            proofEncryptionKeyVersion: sealed.proofEncryptionKeyVersion,
            proofExpiresAt,
          },
        });
        encrypted++;
      }

      return {
        processed: encrypted + erased,
        encrypted,
        erased,
        verified,
      };
    },
    { isolationLevel: "Serializable" }
  );
}

/**
 * Server-only, bounded, idempotent cleanup service for expired ownership proof
 * payloads (`proofExpiresAt <= CURRENT_TIMESTAMP(3)` and `proofErasedAt IS NULL`).
 * Prepared for Phase D authenticated scheduled maintenance.
 */
export async function cleanupExpiredClaimProofs(
  requestedBatchSize = DEFAULT_CLEANUP_BATCH,
  options?: { timeoutMs?: number }
): Promise<ExpiredProofCleanupResult> {
  const batchSize = Math.max(
    1,
    Math.min(MAX_CLEANUP_BATCH, Math.trunc(requestedBatchSize))
  );
  const statementTimeoutMs = Math.max(
    500,
    Math.min(30_000, Math.trunc(options?.timeoutMs ?? 10_000))
  );

  const erasedCount = await prisma.$transaction(
    async (tx) => {
      if (options?.timeoutMs !== undefined) {
        await tx.$executeRaw`
          SELECT set_config('statement_timeout', ${String(statementTimeoutMs)}, true)
        `;
      }
      return tx.$executeRaw`
        WITH expired AS (
          SELECT "id"
          FROM "claims"
          WHERE "proofErasedAt" IS NULL
            AND "proofExpiresAt" IS NOT NULL
            AND "proofExpiresAt" <= CURRENT_TIMESTAMP(3)
          ORDER BY "proofExpiresAt" ASC, "id" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE "claims" c
        SET "proof" = NULL,
            "encryptedProof" = NULL,
            "proofEncryptionIv" = NULL,
            "proofEncryptionTag" = NULL,
            "proofEncryptionKeyVersion" = NULL,
            "proofErasedAt" = GREATEST(CURRENT_TIMESTAMP(3), c."createdAt"),
            "updatedAt" = CURRENT_TIMESTAMP(3)
        FROM expired
        WHERE c."id" = expired."id"
      `;
    },
    {
      isolationLevel: "Serializable",
      maxWait: 2_000,
      timeout: statementTimeoutMs + 1_000,
    }
  );

  return { erasedCount: Number(erasedCount) };
}

import "server-only";
import type { ContactChannel, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  decryptClaimDisclosure,
  encryptClaimDisclosure,
} from "@/lib/claim-disclosure-crypto";
import {
  checkClaimDisclosureAccessRateLimit,
  checkClaimDisclosureCreateRateLimit,
} from "@/lib/rate-limit";
import {
  claimIdSchema,
  createClaimDisclosureSchema,
} from "@/lib/validators/claim";
import { ClaimServiceError, isClaimServiceError } from "@/lib/services/claims";

const DISCLOSURE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_CLEANUP_BATCH = 100;
const MAX_CLEANUP_BATCH = 500;

export type ClaimDisclosureState =
  | "NOT_SHARED"
  | "AVAILABLE"
  | "EXPIRED"
  | "REVOKED"
  | "CLOSED";

export interface ClaimDisclosureMetadataDTO {
  status: ClaimDisclosureState;
  channel: ContactChannel | null;
  consentedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  canReveal: boolean;
  canShare: boolean;
  canRevoke: boolean;
}

export interface RevealedClaimDisclosureDTO {
  channel: ContactChannel;
  value: string;
  href: string;
  consentedAt: Date;
  expiresAt: Date;
}

type LockedListingRow = {
  id: string;
  finderId: string;
  listingType: "SALE" | "LOST" | "FOUND";
  listingStatus: "ACTIVE" | "SOLD" | "RESOLVED" | "REMOVED";
};

type LockedClaimOnlyRow = {
  id: string;
  listingId: string;
  claimantId: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
};

type LockedClaimRow = {
  id: string;
  listingId: string;
  claimantId: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  finderId: string;
  listingType: "SALE" | "LOST" | "FOUND";
  listingStatus: "ACTIVE" | "SOLD" | "RESOLVED" | "REMOVED";
};

type DatabaseNowRow = { now: Date };

function prismaCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

async function databaseNow(client: Prisma.TransactionClient | typeof prisma) {
  const rows = await client.$queryRaw<DatabaseNowRow[]>`
    SELECT CURRENT_TIMESTAMP(3) AS "now"
  `;
  if (!(rows[0]?.now instanceof Date)) throw new Error("Database clock unavailable");
  return rows[0].now;
}

/** Locks in the reviewed listing -> claim order and returns only authorization fields. */
async function lockClaimContext(
  tx: Prisma.TransactionClient,
  claimId: string,
): Promise<LockedClaimRow | null> {
  const listings = await tx.$queryRaw<LockedListingRow[]>`
    SELECT l."id", l."userId" AS "finderId", l."type" AS "listingType",
           l."status" AS "listingStatus"
    FROM "listings" l
    WHERE l."id" = (
      SELECT c."listingId" FROM "claims" c WHERE c."id" = ${claimId}
    )
    FOR UPDATE OF l
  `;
  const listing = listings[0];
  if (!listing) return null;

  const claims = await tx.$queryRaw<LockedClaimOnlyRow[]>`
    SELECT c."id", c."listingId", c."claimantId", c."status"
    FROM "claims" c
    WHERE c."id" = ${claimId}
    FOR UPDATE OF c
  `;
  const claim = claims[0];
  if (!claim || claim.listingId !== listing.id) {
    throw new ClaimServiceError(
      "Ownership claim changed concurrently. Refresh and try again.",
      409,
    );
  }
  return { ...claim, ...listing };
}

function requireParticipant(row: LockedClaimRow, actorUserId: string) {
  if (row.finderId !== actorUserId && row.claimantId !== actorUserId) {
    throw new ClaimServiceError(
      "You do not have permission to access this recovery contact.",
      403,
    );
  }
}

function metadata(
  row: LockedClaimRow,
  disclosure: {
    channel: ContactChannel;
    consentedAt: Date;
    expiresAt: Date;
    revokedAt: Date | null;
  } | null,
  now: Date,
  actorUserId: string,
): ClaimDisclosureMetadataDTO {
  const isFinder = row.finderId === actorUserId;
  const eligible =
    row.status === "APPROVED" &&
    row.listingType === "FOUND" &&
    row.listingStatus === "ACTIVE";
  let status: ClaimDisclosureState;
  if (row.listingStatus !== "ACTIVE") status = "CLOSED";
  else if (!disclosure) status = "NOT_SHARED";
  else if (disclosure.expiresAt.getTime() <= now.getTime()) status = "EXPIRED";
  else if (disclosure.revokedAt) status = "REVOKED";
  else status = "AVAILABLE";
  return {
    status,
    channel: disclosure?.channel ?? null,
    consentedAt: disclosure?.consentedAt ?? null,
    expiresAt: disclosure?.expiresAt ?? null,
    revokedAt: disclosure?.revokedAt ?? null,
    canReveal: status === "AVAILABLE",
    canShare: isFinder && eligible && !disclosure,
    canRevoke: isFinder && status === "AVAILABLE",
  };
}

function safeHref(channel: ContactChannel, value: string) {
  const parsed = createClaimDisclosureSchema.parse({
    channel,
    value,
    consent: true,
  });
  if (parsed.channel === "PHONE") return `tel:${parsed.value}`;
  if (parsed.channel === "WHATSAPP") {
    return `https://wa.me/${parsed.value.slice(1)}`;
  }
  return `mailto:${encodeURIComponent(parsed.value)}`;
}

export async function createClaimDisclosure(
  rawClaimId: string,
  finderId: string,
  rawInput: unknown,
): Promise<ClaimDisclosureMetadataDTO> {
  const claimId = claimIdSchema.parse(rawClaimId);
  const input = createClaimDisclosureSchema.parse(rawInput);
  const limit = await checkClaimDisclosureCreateRateLimit(finderId);
  if (!limit.allowed) {
    throw new ClaimServiceError(
      "Too many recovery contact sharing attempts. Please wait before trying again.",
      429,
      limit.retryAfterSeconds,
    );
  }

  try {
    return await prisma.$transaction(
      async (tx) => {
        const claim = await lockClaimContext(tx, claimId);
        if (!claim || claim.listingType !== "FOUND") {
          throw new ClaimServiceError("Ownership claim not found.", 404);
        }
        if (claim.finderId !== finderId) {
          throw new ClaimServiceError(
            "Only the found-item reporter can share recovery contact information.",
            403,
          );
        }
        if (claim.status !== "APPROVED" || claim.listingStatus !== "ACTIVE") {
          throw new ClaimServiceError(
            "Recovery contact can only be shared for an approved claim on an active found-item post.",
            409,
          );
        }
        const existing = await tx.claimDisclosure.findUnique({
          where: { claimId },
          select: { id: true },
        });
        if (existing) {
          throw new ClaimServiceError(
            "Recovery contact has already been shared and cannot be replaced or renewed.",
            409,
          );
        }
        const now = await databaseNow(tx);
        const expiresAt = new Date(now.getTime() + DISCLOSURE_LIFETIME_MS);
        const encrypted = encryptClaimDisclosure(input.value, {
          claimId,
          channel: input.channel,
          finderId: claim.finderId,
          claimantId: claim.claimantId,
        });
        const created = await tx.claimDisclosure.create({
          data: {
            claimId,
            channel: input.channel,
            encryptedValue: Uint8Array.from(encrypted.encryptedValue),
            encryptionIv: Uint8Array.from(encrypted.encryptionIv),
            encryptionTag: Uint8Array.from(encrypted.encryptionTag),
            encryptionKeyVersion: encrypted.encryptionKeyVersion,
            consentedAt: now,
            expiresAt,
          },
          select: {
            channel: true,
            consentedAt: true,
            expiresAt: true,
            revokedAt: true,
          },
        });
        return metadata(claim, created, now, finderId);
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    if (isClaimServiceError(error)) throw error;
    if (["P2002", "P2025", "P2034"].includes(prismaCode(error) ?? "")) {
      throw new ClaimServiceError(
        "Recovery contact state changed concurrently. Refresh and review its current status.",
        409,
      );
    }
    throw error;
  }
}

export async function getClaimDisclosureMetadata(
  rawClaimId: string,
  actorUserId: string,
): Promise<ClaimDisclosureMetadataDTO> {
  const claimId = claimIdSchema.parse(rawClaimId);
  return prisma.$transaction(
    async (tx) => {
      const claim = await lockClaimContext(tx, claimId);
      if (!claim || claim.listingType !== "FOUND") {
        throw new ClaimServiceError("Ownership claim not found.", 404);
      }
      requireParticipant(claim, actorUserId);
      const [disclosure, now] = await Promise.all([
        tx.claimDisclosure.findUnique({
          where: { claimId },
          select: {
            channel: true,
            consentedAt: true,
            expiresAt: true,
            revokedAt: true,
          },
        }),
        databaseNow(tx),
      ]);
      return metadata(claim, disclosure, now, actorUserId);
    },
    { isolationLevel: "Serializable" },
  );
}

export async function revealClaimDisclosure(
  rawClaimId: string,
  actorUserId: string,
): Promise<RevealedClaimDisclosureDTO> {
  const claimId = claimIdSchema.parse(rawClaimId);
  const limit = await checkClaimDisclosureAccessRateLimit(actorUserId);
  if (!limit.allowed) {
    throw new ClaimServiceError(
      "Too many recovery contact access attempts. Please wait before trying again.",
      429,
      limit.retryAfterSeconds,
    );
  }
  return prisma.$transaction(
    async (tx) => {
      const claim = await lockClaimContext(tx, claimId);
      if (!claim || claim.listingType !== "FOUND") {
        throw new ClaimServiceError("Ownership claim not found.", 404);
      }
      requireParticipant(claim, actorUserId);
      if (claim.status !== "APPROVED" || claim.listingStatus !== "ACTIVE") {
        throw new ClaimServiceError(
          "Recovery contact access is no longer available.",
          410,
        );
      }
      const disclosure = await tx.claimDisclosure.findUnique({
        where: { claimId },
        select: {
          channel: true,
          encryptedValue: true,
          encryptionIv: true,
          encryptionTag: true,
          encryptionKeyVersion: true,
          consentedAt: true,
          expiresAt: true,
          revokedAt: true,
        },
      });
      if (!disclosure) {
        throw new ClaimServiceError(
          "No recovery contact has been shared for this claim.",
          404,
        );
      }
      const now = await databaseNow(tx);
      if (disclosure.revokedAt || disclosure.expiresAt.getTime() <= now.getTime()) {
        throw new ClaimServiceError(
          "Recovery contact access has expired or been revoked.",
          410,
        );
      }
      const value = decryptClaimDisclosure(disclosure, {
        claimId,
        channel: disclosure.channel,
        finderId: claim.finderId,
        claimantId: claim.claimantId,
      });
      return {
        channel: disclosure.channel,
        value,
        href: safeHref(disclosure.channel, value),
        consentedAt: disclosure.consentedAt,
        expiresAt: disclosure.expiresAt,
      };
    },
    { isolationLevel: "Serializable" },
  );
}

export async function revokeClaimDisclosure(
  rawClaimId: string,
  finderId: string,
): Promise<ClaimDisclosureMetadataDTO> {
  const claimId = claimIdSchema.parse(rawClaimId);
  return prisma.$transaction(
    async (tx) => {
      const claim = await lockClaimContext(tx, claimId);
      if (!claim || claim.listingType !== "FOUND") {
        throw new ClaimServiceError("Ownership claim not found.", 404);
      }
      if (claim.finderId !== finderId) {
        throw new ClaimServiceError(
          "Only the found-item reporter can revoke recovery contact access.",
          403,
        );
      }
      const disclosure = await tx.claimDisclosure.findUnique({
        where: { claimId },
        select: {
          channel: true,
          consentedAt: true,
          expiresAt: true,
          revokedAt: true,
        },
      });
      if (!disclosure) {
        throw new ClaimServiceError(
          "No recovery contact has been shared for this claim.",
          404,
        );
      }
      const now = await databaseNow(tx);
      if (!disclosure.revokedAt) {
        const revokedAt = new Date(
          Math.max(now.getTime(), disclosure.consentedAt.getTime()),
        );
        await tx.claimDisclosure.updateMany({
          where: { claimId, revokedAt: null },
          data: {
            revokedAt,
            encryptedValue: null,
            encryptionIv: null,
            encryptionTag: null,
          },
        });
        disclosure.revokedAt = revokedAt;
      }
      return metadata(claim, disclosure, now, finderId);
    },
    { isolationLevel: "Serializable" },
  );
}

/** Server-only scheduler target. No public or unauthenticated route is created. */
export async function cleanupExpiredClaimDisclosures(
  requestedBatchSize = DEFAULT_CLEANUP_BATCH,
  options?: { timeoutMs?: number },
): Promise<number> {
  const batchSize = Math.max(
    1,
    Math.min(MAX_CLEANUP_BATCH, Math.trunc(requestedBatchSize)),
  );
  const statementTimeoutMs = Math.max(
    500,
    Math.min(30_000, Math.trunc(options?.timeoutMs ?? 10_000)),
  );
  return prisma.$transaction(
    async (tx) => {
      if (options?.timeoutMs !== undefined) {
        await tx.$executeRaw`
          SELECT set_config('statement_timeout', ${String(statementTimeoutMs)}, true)
        `;
      }
      return tx.$executeRaw`
        WITH expired AS (
          SELECT "id"
          FROM "claim_disclosures"
          WHERE "revokedAt" IS NULL
            AND "expiresAt" <= CURRENT_TIMESTAMP(3)
          ORDER BY "expiresAt" ASC, "id" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE "claim_disclosures" d
        SET "revokedAt" = GREATEST(CURRENT_TIMESTAMP(3), d."consentedAt"),
            "encryptedValue" = NULL,
            "encryptionIv" = NULL,
            "encryptionTag" = NULL,
            "updatedAt" = CURRENT_TIMESTAMP(3)
        FROM expired
        WHERE d."id" = expired."id"
      `;
    },
    {
      isolationLevel: "Serializable",
      maxWait: 2_000,
      timeout: statementTimeoutMs + 1_000,
    },
  );
}

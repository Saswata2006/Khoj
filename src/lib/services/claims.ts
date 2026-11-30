import "server-only";
import { randomUUID } from "node:crypto";
import type {
  Category,
  ClaimStatus,
  Condition,
  ListingStatus,
  ListingType,
  Prisma,
} from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  ClaimProofCryptoError,
  decryptClaimProof,
  encryptClaimProof,
} from "@/lib/claim-proof-crypto";
import {
  checkClaimCreateIpRateLimit,
  checkClaimCreateUserRateLimit,
} from "@/lib/rate-limit";
import {
  claimIdSchema,
  createClaimSchema,
  decideClaimSchema,
  listClaimsQuerySchema,
} from "@/lib/validators/claim";
import { lostFoundIdSchema } from "@/lib/validators/lost-found";

const PENDING_PROOF_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const TERMINAL_PROOF_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export type ClaimProofState =
  | "AVAILABLE"
  | "EXPIRED"
  | "ERASED"
  | "LEGACY_UNAVAILABLE";

// ---------------------------------------------------------------------------
// Error Type
// ---------------------------------------------------------------------------

export class ClaimServiceError extends Error {
  public readonly status: 400 | 403 | 404 | 409 | 410 | 429 | 503;
  public readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: 400 | 403 | 404 | 409 | 410 | 429 | 503,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "ClaimServiceError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isClaimServiceError(error: unknown): error is ClaimServiceError {
  return error instanceof ClaimServiceError;
}

// ---------------------------------------------------------------------------
// Privacy-First DTOs & Prisma Projections
// ---------------------------------------------------------------------------

export interface ClaimParticipantDTO {
  id: string;
  name: string | null;
  image: string | null;
}

export interface ClaimListingSummaryDTO {
  id: string;
  title: string;
  category: Category;
  condition: Condition | null;
  location: string;
  status: ListingStatus;
  primaryImageUrl: string | null;
}

export interface ClaimLifecycleDTO {
  canDecide: boolean;
  canApprove?: boolean;
  canReject?: boolean;
  isPostClosed: boolean;
  statusLabel:
    | "ACTIONABLE_PENDING"
    | "EXPIRED_PENDING"
    | "CLOSED_POST_HISTORICAL_PENDING"
    | "APPROVED_ACTIVE_RECOVERY"
    | "APPROVED_RESOLVED"
    | "APPROVED_POST_REMOVED"
    | "REJECTED";
  message: string;
}

export interface ClaimDTO {
  id: string;
  listingId: string;
  claimantId: string;
  status: ClaimStatus;
  viewerRole: "CLAIMANT" | "REPORTER";
  decidedAt: Date | null;
  proofExpiresAt: Date | null;
  proofErasedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  claimant: ClaimParticipantDTO;
  reporter: ClaimParticipantDTO;
  listing: ClaimListingSummaryDTO;
  lifecycle: ClaimLifecycleDTO;
}

export interface ClaimDetailDTO extends ClaimDTO {
  proof: string | null;
  proofState: ClaimProofState;
}

export interface ClaimPaginationDTO {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface PaginatedClaims {
  claims: ClaimDTO[];
  pagination: ClaimPaginationDTO;
}

export interface ClaimCountsSummary {
  incomingPending: number;
  incomingTotal: number;
  incomingApproved: number;
  outgoingPending: number;
  outgoingApproved: number;
  outgoingTotal: number;
  total: number;
}

/**
 * Participant-only Prisma projection for ownership claims.
 * Summary queries omit evidence. Only the authorized detail lookup selects proof.
 */
const CLAIM_SELECT = {
  id: true,
  listingId: true,
  claimantId: true,
  status: true,
  decidedAt: true,
  proofExpiresAt: true,
  proofErasedAt: true,
  createdAt: true,
  updatedAt: true,
  claimant: {
    select: {
      id: true,
      name: true,
      image: true,
    },
  },
  listing: {
    select: {
      id: true,
      userId: true,
      title: true,
      type: true,
      category: true,
      condition: true,
      location: true,
      status: true,
      user: {
        select: {
          id: true,
          name: true,
          image: true,
        },
      },
      images: {
        select: {
          imageUrl: true,
        },
        orderBy: { createdAt: "asc" },
        take: 1,
      },
    },
  },
} as const;

type SelectedClaimRow = {
  id: string;
  listingId: string;
  claimantId: string;
  status: ClaimStatus;
  decidedAt: Date | null;
  proofExpiresAt?: Date | null;
  proofErasedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  claimant: ClaimParticipantDTO;
  listing: {
    id: string;
    userId: string;
    title: string;
    type: ListingType;
    category: Category;
    condition: Condition | null;
    location: string;
    status: ListingStatus;
    user: ClaimParticipantDTO;
    images: Array<{ imageUrl: string }>;
  };
};

type DatabaseNowRow = { now: Date };

async function databaseNow(
  client: Prisma.TransactionClient | typeof prisma
): Promise<Date> {
  if (typeof client.$queryRaw !== "function") {
    return new Date();
  }
  const rows = await client.$queryRaw<DatabaseNowRow[]>`
    SELECT CURRENT_TIMESTAMP(3) AS "now"
  `;
  if (!(rows[0]?.now instanceof Date)) {
    throw new Error("Database clock unavailable.");
  }
  return rows[0].now;
}

function isProofExpiredOrErased(
  proofExpiresAt: Date | null | undefined,
  proofErasedAt: Date | null | undefined,
  now: Date
): boolean {
  if (proofErasedAt) return true;
  if (proofExpiresAt && proofExpiresAt.getTime() <= now.getTime()) return true;
  return false;
}

function buildClaimLifecycle(
  status: ClaimStatus,
  listingType: ListingType,
  listingStatus: ListingStatus,
  proofExpiresAt?: Date | null,
  proofErasedAt?: Date | null,
  now: Date = new Date()
): ClaimLifecycleDTO {
  const isPostClosed = listingStatus !== "ACTIVE";

  if (status === "PENDING") {
    if (listingType === "FOUND" && listingStatus === "ACTIVE") {
      if (isProofExpiredOrErased(proofExpiresAt, proofErasedAt, now)) {
        return {
          canDecide: true,
          canApprove: false,
          canReject: true,
          isPostClosed: false,
          statusLabel: "EXPIRED_PENDING",
          message:
            "Ownership evidence for this pending claim has expired or been erased. Approval is blocked, though the claim can still be declined.",
        };
      }
      return {
        canDecide: true,
        canApprove: true,
        canReject: true,
        isPostClosed: false,
        statusLabel: "ACTIONABLE_PENDING",
        message: "Awaiting ownership review from the found-item reporter.",
      };
    }
    return {
      canDecide: false,
      canApprove: false,
      canReject: false,
      isPostClosed: true,
      statusLabel: "CLOSED_POST_HISTORICAL_PENDING",
      message:
        "This found-item post was closed before a decision was made. Pending claims on closed posts can no longer be approved or rejected.",
    };
  }

  if (status === "APPROVED") {
    if (listingStatus === "ACTIVE") {
      return {
        canDecide: false,
        canApprove: false,
        canReject: false,
        isPostClosed: false,
        statusLabel: "APPROVED_ACTIVE_RECOVERY",
        message:
          "Ownership claim approved. The post stays active until the reporter confirms return by marking it resolved.",
      };
    }
    if (listingStatus === "RESOLVED") {
      return {
        canDecide: false,
        canApprove: false,
        canReject: false,
        isPostClosed: true,
        statusLabel: "APPROVED_RESOLVED",
        message:
          "Ownership claim approved and the post was marked resolved after item handoff.",
      };
    }
    return {
      canDecide: false,
      canApprove: false,
      canReject: false,
      isPostClosed: true,
      statusLabel: "APPROVED_POST_REMOVED",
      message:
        "Ownership claim was previously approved; the associated post has since been removed.",
    };
  }

  return {
    canDecide: false,
    canApprove: false,
    canReject: false,
    isPostClosed,
    statusLabel: "REJECTED",
    message: "This ownership claim was declined.",
  };
}

function toClaimDTO(
  row: SelectedClaimRow,
  viewerRole: "CLAIMANT" | "REPORTER",
  now: Date = new Date()
): ClaimDTO {
  return {
    id: row.id,
    listingId: row.listingId,
    claimantId: row.claimantId,
    status: row.status,
    viewerRole,
    decidedAt: row.decidedAt ?? null,
    proofExpiresAt: row.proofExpiresAt ?? null,
    proofErasedAt: row.proofErasedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    claimant: {
      id: row.claimant.id,
      name: row.claimant.name,
      image: row.claimant.image,
    },
    reporter: {
      id: row.listing.user.id,
      name: row.listing.user.name,
      image: row.listing.user.image,
    },
    listing: {
      id: row.listing.id,
      title: row.listing.title,
      category: row.listing.category,
      condition: row.listing.condition,
      location: row.listing.location,
      status: row.listing.status,
      primaryImageUrl: row.listing.images[0]?.imageUrl ?? null,
    },
    lifecycle: buildClaimLifecycle(
      row.status,
      row.listing.type,
      row.listing.status,
      row.proofExpiresAt,
      row.proofErasedAt,
      now
    ),
  };
}

function buildPaginationMeta(
  page: number,
  limit: number,
  total: number
): ClaimPaginationDTO {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1 && totalPages > 0,
  };
}

function getPrismaErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Service Operations
// ---------------------------------------------------------------------------

/**
 * Submits a private ownership claim (`PENDING`) for an `ACTIVE` `FOUND` post.
 * Rejects `SALE`/`LOST`/`REMOVED` listings (`404`), self-claims (`400`),
 * `RESOLVED` posts or listings with an existing `APPROVED` claim (`409`),
 * duplicates (`409`), mass-assignment payloads (`400`), and spam (`429`).
 */
export async function createOwnershipClaim(
  rawListingId: string,
  claimantId: string,
  rawBody: unknown,
  clientIp?: string | null
): Promise<ClaimDTO> {
  const listingId = lostFoundIdSchema.parse(rawListingId);
  const parsed = createClaimSchema.parse(rawBody);

  const [userRateLimit, ipRateLimit] = await Promise.all([
    checkClaimCreateUserRateLimit(claimantId),
    checkClaimCreateIpRateLimit(clientIp),
  ]);

  if (!userRateLimit.allowed || !ipRateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      userRateLimit.allowed ? 0 : userRateLimit.retryAfterSeconds,
      ipRateLimit.allowed ? 0 : ipRateLimit.retryAfterSeconds
    );
    throw new ClaimServiceError(
      "Too many ownership claims submitted recently. Please wait before trying again.",
      429,
      retryAfterSeconds
    );
  }

  try {
    return await prisma.$transaction(
      async (tx) => {
        const listing = await tx.listing.findUnique({
          where: { id: listingId },
          select: { id: true, userId: true, type: true, status: true },
        });

        if (!listing || listing.status === "REMOVED") {
          throw new ClaimServiceError("Found-item post not found.", 404);
        }

        if (listing.type !== "FOUND") {
          throw new ClaimServiceError(
            "Ownership claims can only be submitted for found-item posts.",
            404
          );
        }

        if (listing.userId === claimantId) {
          throw new ClaimServiceError(
            "You cannot submit an ownership claim for your own post.",
            400
          );
        }

        if (listing.status !== "ACTIVE") {
          throw new ClaimServiceError(
            "Ownership claims can only be submitted while a found-item post is active.",
            409
          );
        }

        const existingApproved = await tx.claim.findFirst({
          where: { listingId, status: "APPROVED" },
          select: { id: true },
        });

        if (existingApproved) {
          throw new ClaimServiceError(
            "An ownership claim has already been approved for this found item.",
            409
          );
        }

        const existingOwn = await tx.claim.findUnique({
          where: {
            listingId_claimantId: {
              listingId,
              claimantId,
            },
          },
          select: { id: true, status: true },
        });

        if (existingOwn) {
          const duplicateMessage =
            existingOwn.status === "APPROVED"
              ? "Your ownership claim for this item has already been approved."
              : existingOwn.status === "REJECTED"
                ? "Your previous ownership claim for this item was declined and cannot be resubmitted."
                : "You already have a pending ownership claim for this found item.";

          throw new ClaimServiceError(duplicateMessage, 409);
        }

        const claimId = randomUUID();
        let encrypted;
        try {
          encrypted = encryptClaimProof(parsed.proof, {
            claimId,
            listingId,
            claimantId,
            finderId: listing.userId,
          });
        } catch (error) {
          if (error instanceof ClaimProofCryptoError) {
            throw new ClaimServiceError(
              "Ownership evidence encryption is currently unavailable.",
              503
            );
          }
          throw error;
        }

        const now = await databaseNow(tx);
        const proofExpiresAt = new Date(
          now.getTime() + PENDING_PROOF_LIFETIME_MS
        );

        const created = await tx.claim.create({
          data: {
            id: claimId,
            listingId,
            claimantId,
            proof: null,
            encryptedProof: Uint8Array.from(encrypted.encryptedProof),
            proofEncryptionIv: Uint8Array.from(encrypted.proofEncryptionIv),
            proofEncryptionTag: Uint8Array.from(encrypted.proofEncryptionTag),
            proofEncryptionKeyVersion: encrypted.proofEncryptionKeyVersion,
            proofExpiresAt,
            status: "PENDING",
          },
          select: CLAIM_SELECT,
        });

        return toClaimDTO(created, "CLAIMANT", now);
      },
      { isolationLevel: "Serializable" }
    );
  } catch (error) {
    if (isClaimServiceError(error)) {
      throw error;
    }

    const code = getPrismaErrorCode(error);
    if (code === "P2002" || code === "P2034") {
      throw new ClaimServiceError(
        "An ownership claim already exists or conflicted concurrently. Please refresh and try again.",
        409
      );
    }

    throw error;
  }
}

/**
 * Lists incoming ownership claims on `FOUND` posts owned by `reporterId`.
 */
export async function getIncomingClaims(
  reporterId: string,
  rawQuery: unknown = {}
): Promise<PaginatedClaims> {
  const query = listClaimsQuerySchema.parse(rawQuery ?? {});

  const where = {
    listing: {
      userId: reporterId,
      type: "FOUND" as const,
    },
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.limit;

  const [rows, total] = await Promise.all([
    prisma.claim.findMany({
      where,
      select: CLAIM_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: query.limit,
    }),
    prisma.claim.count({ where }),
  ]);

  return {
    claims: rows.map((row) => toClaimDTO(row, "REPORTER")),
    pagination: buildPaginationMeta(query.page, query.limit, total),
  };
}

/**
 * Lists outgoing ownership claims submitted by the authenticated claimant.
 */
export async function getOutgoingClaims(
  claimantId: string,
  rawQuery: unknown = {}
): Promise<PaginatedClaims> {
  const query = listClaimsQuerySchema.parse(rawQuery ?? {});

  const where = {
    claimantId,
    listing: {
      type: "FOUND" as const,
    },
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.limit;

  const [rows, total] = await Promise.all([
    prisma.claim.findMany({
      where,
      select: CLAIM_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: query.limit,
    }),
    prisma.claim.count({ where }),
  ]);

  return {
    claims: rows.map((row) => toClaimDTO(row, "CLAIMANT")),
    pagination: buildPaginationMeta(query.page, query.limit, total),
  };
}

/**
 * Retrieves one ownership claim scoped strictly to either its claimant
 * (`claimantId`) or the found-item reporter (`listing.userId`).
 */
export async function getClaimById(
  rawClaimId: string,
  actorUserId: string
): Promise<ClaimDetailDTO> {
  const id = claimIdSchema.parse(rawClaimId);

  const row = await prisma.claim.findUnique({
    where: { id },
    select: {
      ...CLAIM_SELECT,
      encryptedProof: true,
      proofEncryptionIv: true,
      proofEncryptionTag: true,
      proofEncryptionKeyVersion: true,
    },
  });

  if (!row || row.listing.type !== "FOUND") {
    throw new ClaimServiceError("Ownership claim not found.", 404);
  }

  const isReporter = row.listing.userId === actorUserId;
  const isClaimant = row.claimantId === actorUserId;

  if (!isReporter && !isClaimant) {
    throw new ClaimServiceError(
      "You do not have permission to view this ownership claim.",
      403
    );
  }

  const now = await databaseNow(prisma);
  const baseDto = toClaimDTO(row, isReporter ? "REPORTER" : "CLAIMANT", now);

  if (row.proofErasedAt !== null || row.listing.status !== "ACTIVE") {
    return {
      ...baseDto,
      proof: null,
      proofState: "ERASED",
    };
  }

  if (row.proofExpiresAt !== null && row.proofExpiresAt.getTime() <= now.getTime()) {
    return {
      ...baseDto,
      proof: null,
      proofState: "EXPIRED",
    };
  }

  if (
    row.encryptedProof &&
    row.proofEncryptionIv &&
    row.proofEncryptionTag &&
    row.proofEncryptionKeyVersion
  ) {
    try {
      const decrypted = decryptClaimProof(
        {
          encryptedProof: row.encryptedProof,
          proofEncryptionIv: row.proofEncryptionIv,
          proofEncryptionTag: row.proofEncryptionTag,
          proofEncryptionKeyVersion: row.proofEncryptionKeyVersion,
        },
        {
          claimId: row.id,
          listingId: row.listingId,
          claimantId: row.claimantId,
          finderId: row.listing.userId,
        }
      );
      return {
        ...baseDto,
        proof: decrypted,
        proofState: "AVAILABLE",
      };
    } catch (error) {
      if (error instanceof ClaimProofCryptoError) {
        throw new ClaimServiceError(error.message, 503);
      }
      throw error;
    }
  }

  return {
    ...baseDto,
    proof: null,
    proofState: "LEGACY_UNAVAILABLE",
  };
}

/**
 * Retrieves only the authenticated claimant's existing claim on a specific
 * `FOUND` post (`null` if absent, invalid listing ID, non-`FOUND`, or `REMOVED`).
 */
export async function getClaimantClaimForFoundPost(
  rawListingId: string,
  claimantId: string
): Promise<ClaimDTO | null> {
  const parsedId = lostFoundIdSchema.safeParse(rawListingId);
  const trimmedClaimantId = claimantId.trim();
  if (!parsedId.success || !trimmedClaimantId) {
    return null;
  }

  const row = await prisma.claim.findUnique({
    where: {
      listingId_claimantId: {
        listingId: parsedId.data,
        claimantId: trimmedClaimantId,
      },
    },
    select: CLAIM_SELECT,
  });

  if (!row || row.listing.type !== "FOUND" || row.listing.status === "REMOVED") {
    return null;
  }

  return toClaimDTO(row, "CLAIMANT");
}

/**
 * Transitions a `PENDING` ownership claim to `APPROVED` or `REJECTED`.
 * - Strictly reporter-only (`403` for claimant or unrelated user).
 * - Requires an `ACTIVE` `FOUND` post (`409` on `RESOLVED` / `REMOVED`).
 * - Enforces at most one `APPROVED` claim per post under `Serializable`
 *   isolation and atomically rejects competing `PENDING` claims on approval.
 * - Intentionally preserves `listing.status === "ACTIVE"` until item return.
 */
export async function decideOwnershipClaim(
  rawClaimId: string,
  reporterId: string,
  rawInput: unknown
): Promise<ClaimDTO> {
  const id = claimIdSchema.parse(rawClaimId);
  const parsed = decideClaimSchema.parse(rawInput);

  try {
    return await prisma.$transaction(
      async (tx) => {
        if (typeof tx.$queryRaw === "function") {
          await tx.$queryRaw`
            SELECT l."id"
            FROM "listings" l
            WHERE l."id" = (
              SELECT c."listingId" FROM "claims" c WHERE c."id" = ${id}
            )
            FOR UPDATE OF l
          `;
        }

        const existing = await tx.claim.findUnique({
          where: { id },
          select: {
            id: true,
            listingId: true,
            claimantId: true,
            status: true,
            encryptedProof: true,
            proofEncryptionIv: true,
            proofEncryptionTag: true,
            proofEncryptionKeyVersion: true,
            proofExpiresAt: true,
            proofErasedAt: true,
            listing: {
              select: {
                id: true,
                userId: true,
                type: true,
                status: true,
              },
            },
          },
        });

        if (!existing || existing.listing.type !== "FOUND") {
          throw new ClaimServiceError("Ownership claim not found.", 404);
        }

        if (existing.listing.userId !== reporterId) {
          throw new ClaimServiceError(
            "Only the found-item reporter can approve or reject this claim.",
            403
          );
        }

        if (existing.status !== "PENDING") {
          throw new ClaimServiceError(
            `This ownership claim has already been ${existing.status.toLowerCase()}.`,
            409
          );
        }

        if (existing.listing.status !== "ACTIVE") {
          throw new ClaimServiceError(
            "Ownership claims cannot be decided for resolved or removed posts.",
            409
          );
        }

        const now = await databaseNow(tx);
        const hasEncryptedEnvelope =
          Boolean(existing.encryptedProof) &&
          Boolean(existing.proofEncryptionIv) &&
          Boolean(existing.proofEncryptionTag) &&
          typeof existing.proofEncryptionKeyVersion === "number" &&
          existing.proofEncryptionKeyVersion > 0;
        const evidenceUnavailable =
          Boolean(existing.proofErasedAt) ||
          (existing.proofExpiresAt !== null &&
            existing.proofExpiresAt !== undefined &&
            existing.proofExpiresAt.getTime() <= now.getTime()) ||
          !hasEncryptedEnvelope;

        if (parsed.status === "APPROVED") {
          if (evidenceUnavailable) {
            throw new ClaimServiceError(
              "Ownership evidence has expired or been erased, so this claim cannot be approved.",
              409
            );
          }

          try {
            decryptClaimProof(
              {
                encryptedProof: existing.encryptedProof!,
                proofEncryptionIv: existing.proofEncryptionIv!,
                proofEncryptionTag: existing.proofEncryptionTag!,
                proofEncryptionKeyVersion: existing.proofEncryptionKeyVersion!,
              },
              {
                claimId: existing.id,
                listingId: existing.listingId,
                claimantId: existing.claimantId,
                finderId: existing.listing.userId,
              }
            );
          } catch (error) {
            if (error instanceof ClaimProofCryptoError) {
              throw new ClaimServiceError(
                "Ownership evidence integrity verification failed or encryption key is unavailable, so this claim cannot be approved.",
                503
              );
            }
            throw error;
          }

          const alreadyApproved = await tx.claim.findFirst({
            where: {
              listingId: existing.listingId,
              status: "APPROVED",
              id: { not: existing.id },
            },
            select: { id: true },
          });

          if (alreadyApproved) {
            throw new ClaimServiceError(
              "Another ownership claim has already been approved for this post.",
              409
            );
          }
        }

        const sevenDaysOut = new Date(
          now.getTime() + TERMINAL_PROOF_LIFETIME_MS
        );
        const nextProofExpiresAt = existing.proofExpiresAt
          ? new Date(
              Math.min(existing.proofExpiresAt.getTime(), sevenDaysOut.getTime())
            )
          : sevenDaysOut;

        const updated = await tx.claim.update({
          where: {
            id: existing.id,
            status: "PENDING",
            listing: {
              userId: reporterId,
              type: "FOUND",
              status: "ACTIVE",
            },
          },
          data: {
            status: parsed.status,
            decidedAt: now,
            proofExpiresAt: nextProofExpiresAt,
          },
          select: CLAIM_SELECT,
        });

        if (parsed.status === "APPROVED") {
          if (typeof tx.$executeRaw === "function") {
            await tx.$executeRaw`
              UPDATE "claims"
              SET "status" = 'REJECTED'::"ClaimStatus",
                  "decidedAt" = ${now},
                  "proofExpiresAt" = LEAST(COALESCE("proofExpiresAt", ${sevenDaysOut}), ${sevenDaysOut}),
                  "updatedAt" = ${now}
              WHERE "listingId" = ${existing.listingId}
                AND "id" <> ${existing.id}
                AND "status" = 'PENDING'::"ClaimStatus"
            `;
          } else {
            await tx.claim.updateMany({
              where: {
                listingId: existing.listingId,
                id: { not: existing.id },
                status: "PENDING",
              },
              data: {
                status: "REJECTED",
                decidedAt: now,
                proofExpiresAt: sevenDaysOut,
              },
            });
          }
        }

        return toClaimDTO(updated, "REPORTER", now);
      },
      { isolationLevel: "Serializable" }
    );
  } catch (error) {
    if (isClaimServiceError(error)) {
      throw error;
    }

    const code = getPrismaErrorCode(error);
    if (code === "P2002" || code === "P2025" || code === "P2034") {
      throw new ClaimServiceError(
        "Ownership claim state or post availability changed concurrently. Please refresh and try again.",
        409
      );
    }

    throw error;
  }
}

/**
 * Returns accurately scoped claim counts for `userId`.
 * Pending incoming counts strictly include `PENDING` claims on `ACTIVE`
 * `FOUND` posts that do not already have an `APPROVED` claim.
 */
export async function getClaimCounts(
  userId: string
): Promise<ClaimCountsSummary> {
  const [
    incomingPending,
    incomingTotal,
    incomingApproved,
    outgoingPending,
    outgoingApproved,
    outgoingTotal,
  ] = await Promise.all([
    prisma.claim.count({
      where: {
        status: "PENDING",
        proofErasedAt: null,
        OR: [{ proofExpiresAt: null }, { proofExpiresAt: { gt: new Date() } }],
        listing: {
          userId,
          type: "FOUND",
          status: "ACTIVE",
          claims: { none: { status: "APPROVED" } },
        },
      },
    }),
    prisma.claim.count({
      where: {
        listing: { userId, type: "FOUND" },
      },
    }),
    prisma.claim.count({
      where: {
        status: "APPROVED",
        listing: { userId, type: "FOUND" },
      },
    }),
    prisma.claim.count({
      where: {
        claimantId: userId,
        status: "PENDING",
        listing: { type: "FOUND", status: "ACTIVE" },
      },
    }),
    prisma.claim.count({
      where: {
        claimantId: userId,
        status: "APPROVED",
        listing: { type: "FOUND" },
      },
    }),
    prisma.claim.count({
      where: {
        claimantId: userId,
        listing: { type: "FOUND" },
      },
    }),
  ]);

  return {
    incomingPending,
    incomingTotal,
    incomingApproved,
    outgoingPending,
    outgoingApproved,
    outgoingTotal,
    total: incomingTotal + outgoingTotal,
  };
}

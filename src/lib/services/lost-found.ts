import "server-only";
import type { Category, Condition, ListingStatus, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  checkLostFoundCreateIpRateLimit,
  checkLostFoundCreateUserRateLimit,
} from "@/lib/rate-limit";
import {
  createLostFoundPostSchema,
  listLostFoundQuerySchema,
  lostFoundIdSchema,
  myLostFoundQuerySchema,
  resolveLostFoundStatusSchema,
  updateLostFoundPostSchema,
  type ListLostFoundQuery,
  type LostFoundTypeValue,
} from "@/lib/validators/lost-found";
import type {
  PublicListingImage,
  PublicListingSeller,
} from "@/lib/services/listings";

// ---------------------------------------------------------------------------
// Error Type
// ---------------------------------------------------------------------------

export class LostFoundServiceError extends Error {
  public readonly status: 400 | 403 | 404 | 409 | 429;
  public readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: 400 | 403 | 404 | 409 | 429,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "LostFoundServiceError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isLostFoundServiceError(
  error: unknown
): error is LostFoundServiceError {
  return error instanceof LostFoundServiceError;
}

// ---------------------------------------------------------------------------
// Safe Privacy-First DTOs & Prisma Projections
// ---------------------------------------------------------------------------

export interface LostFoundPostDTO {
  id: string;
  title: string;
  description: string;
  type: LostFoundTypeValue;
  category: Category;
  condition: Condition | null;
  price: null;
  location: string;
  status: ListingStatus;
  createdAt: Date;
  updatedAt: Date;
  reporter: PublicListingSeller;
  images: PublicListingImage[];
}

export interface LostFoundCardDTO {
  id: string;
  title: string;
  type: LostFoundTypeValue;
  category: Category;
  condition: Condition | null;
  price: null;
  location: string;
  status: ListingStatus;
  createdAt: Date;
  updatedAt: Date;
  images: PublicListingImage[];
}

export interface LostFoundPaginationDTO {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface PaginatedLostFoundPosts {
  posts: LostFoundPostDTO[];
  pagination: LostFoundPaginationDTO;
}

export interface PaginatedLostFoundCards {
  posts: LostFoundCardDTO[];
  pagination: LostFoundPaginationDTO;
}

export interface LostAndFoundCountsSummary {
  lostTotal: number;
  foundTotal: number;
  activeTotal: number;
  resolvedTotal: number;
  total: number;
}

/**
 * Privacy-preserving Prisma projection for Lost & Found posts.
 * Never selects `email`, `hostelBlock`, `location` user profile field, `claims`,
 * `contactRequests`, or `reports`.
 */
const LOST_FOUND_POST_SELECT = {
  id: true,
  title: true,
  description: true,
  type: true,
  category: true,
  condition: true,
  price: true,
  location: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  user: {
    select: {
      id: true,
      name: true,
      image: true,
    },
  },
  images: {
    select: {
      id: true,
      imageUrl: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  },
} as const;

const LOST_FOUND_CARD_SELECT = {
  id: true,
  title: true,
  type: true,
  category: true,
  condition: true,
  price: true,
  location: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  images: {
    select: {
      id: true,
      imageUrl: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
    take: 1,
  },
} as const;

type SelectedLostFoundCardRow = {
  id: string;
  title: string;
  type: "SALE" | "LOST" | "FOUND";
  category: Category;
  condition: Condition | null;
  price: unknown;
  location: string;
  status: ListingStatus;
  createdAt: Date;
  updatedAt: Date;
  images: PublicListingImage[];
};

type SelectedLostFoundRow = SelectedLostFoundCardRow & {
  description: string;
  user: PublicListingSeller;
};

function normalizeLostFoundType(type: "SALE" | "LOST" | "FOUND"): LostFoundTypeValue {
  if (type !== "LOST" && type !== "FOUND") {
    throw new LostFoundServiceError("Lost & Found post not found.", 404);
  }
  return type;
}

function toLostFoundCardDTO(row: SelectedLostFoundCardRow): LostFoundCardDTO {
  return {
    id: row.id,
    title: row.title,
    type: normalizeLostFoundType(row.type),
    category: row.category,
    condition: row.condition,
    price: null,
    location: row.location,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    images: row.images.slice(0, 1).map((img) => ({
      id: img.id,
      imageUrl: img.imageUrl,
      createdAt: img.createdAt,
    })),
  };
}

function toLostFoundDTO(row: SelectedLostFoundRow): LostFoundPostDTO {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    type: normalizeLostFoundType(row.type),
    category: row.category,
    condition: row.condition,
    price: null,
    location: row.location,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    reporter: {
      id: row.user.id,
      name: row.user.name,
      image: row.user.image,
    },
    images: row.images.map((img) => ({
      id: img.id,
      imageUrl: img.imageUrl,
      createdAt: img.createdAt,
    })),
  };
}

function buildOrderBy(
  sort: "newest" | "oldest"
): Prisma.ListingOrderByWithRelationInput[] {
  if (sort === "oldest") {
    return [{ createdAt: "asc" }, { id: "asc" }];
  }
  return [{ createdAt: "desc" }, { id: "desc" }];
}

function buildPaginationMeta(
  page: number,
  limit: number,
  total: number
): LostFoundPaginationDTO {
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

function isPrismaNotFoundOrConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === "P2025" || code === "P2034";
}

function buildPublicLostFoundWhere(
  query: ListLostFoundQuery
): Prisma.ListingWhereInput {
  return {
    type: query.type ? query.type : { in: ["LOST", "FOUND"] },
    status: query.status ?? "ACTIVE",
    ...(query.category ? { category: query.category } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" } },
            { description: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
    ...(query.location
      ? {
          location: { contains: query.location, mode: "insensitive" },
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Service Operations
// ---------------------------------------------------------------------------

/**
 * Creates a new `LOST` or `FOUND` post owned strictly by `userId` (`status: "ACTIVE"`,
 * `price: null`), guarded by persistent per-user and per-IP anti-spam rate limits.
 */
export async function createLostFoundPost(
  userId: string,
  rawInput: unknown,
  clientIp?: string | null
): Promise<LostFoundPostDTO> {
  const parsed = createLostFoundPostSchema.parse(rawInput);

  const [userRateLimit, ipRateLimit] = await Promise.all([
    checkLostFoundCreateUserRateLimit(userId),
    checkLostFoundCreateIpRateLimit(clientIp),
  ]);

  if (!userRateLimit.allowed || !ipRateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      userRateLimit.allowed ? 0 : userRateLimit.retryAfterSeconds,
      ipRateLimit.allowed ? 0 : ipRateLimit.retryAfterSeconds
    );
    throw new LostFoundServiceError(
      "Too many Lost & Found posts submitted. Please wait before posting again.",
      429,
      retryAfterSeconds
    );
  }

  const created = await prisma.listing.create({
    data: {
      userId,
      type: parsed.type,
      title: parsed.title,
      description: parsed.description,
      category: parsed.category,
      condition: parsed.condition ?? null,
      price: null,
      location: parsed.location,
      status: "ACTIVE",
    },
    select: LOST_FOUND_POST_SELECT,
  });

  return toLostFoundDTO(created);
}

/**
 * Browses public Lost & Found posts (`type` in `["LOST", "FOUND"]`, `status`
 * defaulting to `"ACTIVE"`, never `"REMOVED"` or `"SOLD"`).
 */
export async function getPublicLostFoundPosts(
  rawQuery: unknown = {}
): Promise<PaginatedLostFoundPosts> {
  const query = listLostFoundQuerySchema.parse(rawQuery ?? {});
  const where = buildPublicLostFoundWhere(query);
  const skip = (query.page - 1) * query.limit;

  const [rows, total] = await Promise.all([
    prisma.listing.findMany({
      where,
      select: LOST_FOUND_POST_SELECT,
      orderBy: buildOrderBy(query.sort),
      skip,
      take: query.limit,
    }),
    prisma.listing.count({ where }),
  ]);

  return {
    posts: rows.map(toLostFoundDTO),
    pagination: buildPaginationMeta(query.page, query.limit, total),
  };
}

/**
 * Lightweight card projection query prepared for Phase B public Lost & Found feed UI.
 */
export async function getPublicLostFoundCards(
  rawQuery: unknown = {}
): Promise<PaginatedLostFoundCards> {
  const query = listLostFoundQuerySchema.parse(rawQuery ?? {});
  const where = buildPublicLostFoundWhere(query);
  const skip = (query.page - 1) * query.limit;

  const [rows, total] = await Promise.all([
    prisma.listing.findMany({
      where,
      select: LOST_FOUND_CARD_SELECT,
      orderBy: buildOrderBy(query.sort),
      skip,
      take: query.limit,
    }),
    prisma.listing.count({ where }),
  ]);

  return {
    posts: rows.map(toLostFoundCardDTO),
    pagination: buildPaginationMeta(query.page, query.limit, total),
  };
}

/**
 * Retrieves one public `LOST` or `FOUND` post (`ACTIVE` or `RESOLVED`).
 * Strictly hides `REMOVED`, `SOLD`, and Marketplace `SALE` records (`null`).
 */
export async function getPublicLostFoundPostById(
  rawId: string
): Promise<LostFoundPostDTO | null> {
  const id = lostFoundIdSchema.parse(rawId);

  const row = await prisma.listing.findFirst({
    where: {
      id,
      type: { in: ["LOST", "FOUND"] },
      status: { in: ["ACTIVE", "RESOLVED"] },
    },
    select: LOST_FOUND_POST_SELECT,
  });

  return row ? toLostFoundDTO(row) : null;
}

export type EditableLostFoundCheckResult =
  | { status: "ok"; post: LostFoundPostDTO }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "not_editable"; postStatus: ListingStatus };

/**
 * Loads a Lost & Found post for editing, enforcing ownership, `LOST`/`FOUND`
 * type separation, and `ACTIVE` editable status server-side.
 */
export async function getOwnedLostFoundPostForEdit(
  rawId: string,
  userId: string
): Promise<EditableLostFoundCheckResult> {
  const parsedId = lostFoundIdSchema.safeParse(rawId);
  if (!parsedId.success) {
    return { status: "not_found" };
  }

  const row = await prisma.listing.findUnique({
    where: { id: parsedId.data },
    select: {
      ...LOST_FOUND_POST_SELECT,
      userId: true,
    },
  });

  if (!row || (row.type !== "LOST" && row.type !== "FOUND")) {
    return { status: "not_found" };
  }

  if (row.userId !== userId) {
    return { status: "forbidden" };
  }

  if (row.status !== "ACTIVE") {
    return { status: "not_editable", postStatus: row.status };
  }

  return { status: "ok", post: toLostFoundDTO(row) };
}

/**
 * Retrieves paginated Lost & Found posts owned strictly by the authenticated user.
 */
export async function getUserLostFoundPosts(
  userId: string,
  rawQuery: unknown = {}
): Promise<PaginatedLostFoundPosts> {
  const query = myLostFoundQuerySchema.parse(rawQuery ?? {});
  const where: Prisma.ListingWhereInput = {
    userId,
    type: query.type ? query.type : { in: ["LOST", "FOUND"] },
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.limit;

  const [rows, total] = await Promise.all([
    prisma.listing.findMany({
      where,
      select: LOST_FOUND_POST_SELECT,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: query.limit,
    }),
    prisma.listing.count({ where }),
  ]);

  return {
    posts: rows.map(toLostFoundDTO),
    pagination: buildPaginationMeta(query.page, query.limit, total),
  };
}

/**
 * Returns Lost & Found listing type/status counts scoped strictly to `userId`.
 */
export async function getUserLostAndFoundCounts(
  userId: string
): Promise<LostAndFoundCountsSummary> {
  const [lostTotal, foundTotal, activeTotal, resolvedTotal, total] =
    await Promise.all([
      prisma.listing.count({ where: { userId, type: "LOST" } }),
      prisma.listing.count({ where: { userId, type: "FOUND" } }),
      prisma.listing.count({
        where: { userId, type: { in: ["LOST", "FOUND"] }, status: "ACTIVE" },
      }),
      prisma.listing.count({
        where: { userId, type: { in: ["LOST", "FOUND"] }, status: "RESOLVED" },
      }),
      prisma.listing.count({
        where: { userId, type: { in: ["LOST", "FOUND"] } },
      }),
    ]);

  return { lostTotal, foundTotal, activeTotal, resolvedTotal, total };
}

async function findOwnedLostFoundOrThrow(
  tx: Prisma.TransactionClient,
  id: string,
  userId: string,
  forbiddenMessage: string
): Promise<{
  id: string;
  userId: string;
  type: LostFoundTypeValue;
  status: ListingStatus;
}> {
  const existing = await tx.listing.findUnique({
    where: { id },
    select: { id: true, userId: true, type: true, status: true },
  });

  if (!existing || (existing.type !== "LOST" && existing.type !== "FOUND")) {
    throw new LostFoundServiceError("Lost & Found post not found.", 404);
  }

  if (existing.userId !== userId) {
    throw new LostFoundServiceError(forbiddenMessage, 403);
  }

  return {
    id: existing.id,
    userId: existing.userId,
    type: existing.type,
    status: existing.status,
  };
}

/**
 * Updates an owned `ACTIVE` Lost or Found post inside a Serializable transaction.
 * Rejects Marketplace `SALE` items (`404`), non-owners (`403`), and `RESOLVED` or
 * `REMOVED` posts (`409`). Never changes `type`, `userId`, or non-null `price`.
 */
export async function updateOwnedLostFoundPost(
  rawId: string,
  userId: string,
  rawInput: unknown
): Promise<LostFoundPostDTO> {
  const id = lostFoundIdSchema.parse(rawId);
  const parsed = updateLostFoundPostSchema.parse(rawInput);

  return prisma.$transaction(
    async (tx) => {
      const existing = await findOwnedLostFoundOrThrow(
        tx,
        id,
        userId,
        "You do not have permission to update this post."
      );

      if (existing.status === "REMOVED") {
        throw new LostFoundServiceError(
          "Removed posts cannot be modified.",
          409
        );
      }

      if (existing.status === "RESOLVED") {
        throw new LostFoundServiceError(
          "Resolved posts cannot be modified.",
          409
        );
      }

      if (existing.status !== "ACTIVE") {
        throw new LostFoundServiceError(
          "This post cannot be updated in its current status.",
          409
        );
      }

      try {
        const updated = await tx.listing.update({
          where: {
            id: existing.id,
            userId,
            type: existing.type,
            status: "ACTIVE",
          },
          data: {
            ...(parsed.title !== undefined ? { title: parsed.title } : {}),
            ...(parsed.description !== undefined
              ? { description: parsed.description }
              : {}),
            ...(parsed.category !== undefined
              ? { category: parsed.category }
              : {}),
            ...(parsed.condition !== undefined
              ? { condition: parsed.condition }
              : {}),
            ...(parsed.location !== undefined
              ? { location: parsed.location }
              : {}),
            ...(parsed.status !== undefined ? { status: parsed.status } : {}),
          },
          select: LOST_FOUND_POST_SELECT,
        });

        return toLostFoundDTO(updated);
      } catch (error) {
        if (isPrismaNotFoundOrConflict(error)) {
          throw new LostFoundServiceError(
            "Post status changed concurrently. Please refresh and try again.",
            409
          );
        }
        throw error;
      }
    },
    { isolationLevel: "Serializable" }
  );
}

/**
 * Transitions an owned `ACTIVE` Lost or Found post atomically to `RESOLVED`.
 */
export async function markLostFoundPostResolved(
  rawId: string,
  userId: string
): Promise<LostFoundPostDTO> {
  const id = lostFoundIdSchema.parse(rawId);
  const { status: targetStatus } = resolveLostFoundStatusSchema.parse({
    status: "RESOLVED",
  });

  return prisma.$transaction(
    async (tx) => {
      const existing = await findOwnedLostFoundOrThrow(
        tx,
        id,
        userId,
        "You do not have permission to resolve this post."
      );

      if (existing.status === "REMOVED") {
        throw new LostFoundServiceError(
          "Removed posts cannot be marked as resolved.",
          409
        );
      }

      if (existing.status === "RESOLVED") {
        throw new LostFoundServiceError(
          "Post is already marked as resolved.",
          409
        );
      }

      if (existing.status !== "ACTIVE") {
        throw new LostFoundServiceError(
          "This post cannot be resolved in its current status.",
          409
        );
      }

      try {
        const updated = await tx.listing.update({
          where: {
            id: existing.id,
            userId,
            type: existing.type,
            status: "ACTIVE",
          },
          data: { status: targetStatus },
          select: LOST_FOUND_POST_SELECT,
        });

        await tx.$executeRaw`
          UPDATE "claim_disclosures" d
          SET "revokedAt" = GREATEST(CURRENT_TIMESTAMP(3), d."consentedAt"),
              "encryptedValue" = NULL,
              "encryptionIv" = NULL,
              "encryptionTag" = NULL,
              "updatedAt" = CURRENT_TIMESTAMP(3)
          FROM "claims" c
          WHERE c."id" = d."claimId"
            AND c."listingId" = ${existing.id}
            AND d."revokedAt" IS NULL
        `;

        if (existing.type === "FOUND") {
          await tx.$executeRaw`
            UPDATE "claims"
            SET "proof" = NULL,
                "encryptedProof" = NULL,
                "proofEncryptionIv" = NULL,
                "proofEncryptionTag" = NULL,
                "proofEncryptionKeyVersion" = NULL,
                "proofErasedAt" = GREATEST(CURRENT_TIMESTAMP(3), "createdAt"),
                "updatedAt" = CURRENT_TIMESTAMP(3)
            WHERE "listingId" = ${existing.id}
              AND "proofErasedAt" IS NULL
          `;
        }

        return toLostFoundDTO(updated);
      } catch (error) {
        if (isPrismaNotFoundOrConflict(error)) {
          throw new LostFoundServiceError(
            "Post status changed concurrently. Please refresh and try again.",
            409
          );
        }
        throw error;
      }
    },
    { isolationLevel: "Serializable" }
  );
}

/**
 * Soft-removes an owned Lost or Found post (`ACTIVE` or `RESOLVED` -> `REMOVED`).
 */
export async function removeOwnedLostFoundPost(
  rawId: string,
  userId: string
): Promise<LostFoundPostDTO> {
  const id = lostFoundIdSchema.parse(rawId);

  return prisma.$transaction(
    async (tx) => {
      const existing = await findOwnedLostFoundOrThrow(
        tx,
        id,
        userId,
        "You do not have permission to delete this post."
      );

      if (existing.status === "REMOVED") {
        throw new LostFoundServiceError("Post has already been removed.", 409);
      }

      try {
        const removed = await tx.listing.update({
          where: {
            id: existing.id,
            userId,
            type: existing.type,
            status: { not: "REMOVED" },
          },
          data: { status: "REMOVED" },
          select: LOST_FOUND_POST_SELECT,
        });

        await tx.$executeRaw`
          UPDATE "claim_disclosures" d
          SET "revokedAt" = GREATEST(CURRENT_TIMESTAMP(3), d."consentedAt"),
              "encryptedValue" = NULL,
              "encryptionIv" = NULL,
              "encryptionTag" = NULL,
              "updatedAt" = CURRENT_TIMESTAMP(3)
          FROM "claims" c
          WHERE c."id" = d."claimId"
            AND c."listingId" = ${existing.id}
            AND d."revokedAt" IS NULL
        `;

        if (existing.type === "FOUND") {
          await tx.$executeRaw`
            UPDATE "claims"
            SET "proof" = NULL,
                "encryptedProof" = NULL,
                "proofEncryptionIv" = NULL,
                "proofEncryptionTag" = NULL,
                "proofEncryptionKeyVersion" = NULL,
                "proofErasedAt" = GREATEST(CURRENT_TIMESTAMP(3), "createdAt"),
                "updatedAt" = CURRENT_TIMESTAMP(3)
            WHERE "listingId" = ${existing.id}
              AND "proofErasedAt" IS NULL
          `;
        }

        return toLostFoundDTO(removed);
      } catch (error) {
        if (isPrismaNotFoundOrConflict(error)) {
          throw new LostFoundServiceError(
            "Post status changed concurrently. Please refresh and try again.",
            409
          );
        }
        throw error;
      }
    },
    { isolationLevel: "Serializable" }
  );
}

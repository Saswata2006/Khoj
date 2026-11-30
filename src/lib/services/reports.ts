import "server-only";
import type { ListingStatus, ListingType, ReportReason, ReportStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  checkReportCreateIpRateLimit,
  checkReportCreateUserRateLimit,
} from "@/lib/rate-limit";
import { listingIdSchema } from "@/lib/validators/listing";
import { createReportSchema } from "@/lib/validators/moderation";

// ---------------------------------------------------------------------------
// Error Type
// ---------------------------------------------------------------------------

export class ReportServiceError extends Error {
  public readonly status: 400 | 403 | 404 | 409 | 429;
  public readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: 400 | 403 | 404 | 409 | 429,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "ReportServiceError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isReportServiceError(
  error: unknown
): error is ReportServiceError {
  return error instanceof ReportServiceError;
}

// ---------------------------------------------------------------------------
// Minimal Reporter-Only DTOs (never expose other reporters or listing counts)
// ---------------------------------------------------------------------------

export interface CreatedReportDTO {
  id: string;
  listingId: string;
  reason: ReportReason;
  status: ReportStatus;
  createdAt: Date;
}

export interface UserListingReportStatusDTO {
  hasReported: boolean;
  status: ReportStatus | null;
}

function getPrismaErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function isReportableListing(type: ListingType, status: ListingStatus): boolean {
  if (type === "SALE") {
    return status === "ACTIVE" || status === "SOLD";
  }
  if (type === "LOST" || type === "FOUND") {
    return status === "ACTIVE" || status === "RESOLVED";
  }
  return false;
}

// ---------------------------------------------------------------------------
// Service Operations
// ---------------------------------------------------------------------------

/**
 * Submits a moderation report (`PENDING`) for a Marketplace (`SALE`) or
 * Lost & Found (`LOST` | `FOUND`) listing.
 * - Derives reporter identity strictly from `reporterId` (session).
 * - Rejects missing or `REMOVED` listings (`404`), self-reports (`400`),
 *   unsupported status combinations (`409`), duplicates (`409`), and spam (`429`).
 * - Never discloses other reporters, report counts, or moderator notes.
 */
export async function createListingReport(
  reporterId: string,
  rawInput: unknown,
  clientIp?: string | null
): Promise<CreatedReportDTO> {
  const parsed = createReportSchema.parse(rawInput);

  const [userRateLimit, ipRateLimit] = await Promise.all([
    checkReportCreateUserRateLimit(reporterId),
    checkReportCreateIpRateLimit(clientIp),
  ]);

  if (!userRateLimit.allowed || !ipRateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      userRateLimit.allowed ? 0 : userRateLimit.retryAfterSeconds,
      ipRateLimit.allowed ? 0 : ipRateLimit.retryAfterSeconds
    );
    throw new ReportServiceError(
      "Too many reports submitted recently. Please wait before trying again.",
      429,
      retryAfterSeconds
    );
  }

  try {
    return await prisma.$transaction(
      async (tx) => {
        const listing = await tx.listing.findUnique({
          where: { id: parsed.listingId },
          select: { id: true, userId: true, type: true, status: true },
        });

        if (!listing || listing.status === "REMOVED") {
          throw new ReportServiceError("Listing not found.", 404);
        }

        if (listing.userId === reporterId) {
          throw new ReportServiceError(
            "You cannot report your own listing.",
            400
          );
        }

        if (!isReportableListing(listing.type, listing.status)) {
          throw new ReportServiceError(
            "This listing cannot be reported in its current status.",
            409
          );
        }

        const existing = await tx.report.findUnique({
          where: {
            listingId_reporterId: {
              listingId: listing.id,
              reporterId,
            },
          },
          select: { id: true },
        });

        if (existing) {
          throw new ReportServiceError(
            "You have already reported this listing.",
            409
          );
        }

        const created = await tx.report.create({
          data: {
            listingId: listing.id,
            reporterId,
            reason: parsed.reason,
            description: parsed.description ?? null,
            status: "PENDING",
          },
          select: {
            id: true,
            listingId: true,
            reason: true,
            status: true,
            createdAt: true,
          },
        });

        return created;
      },
      { isolationLevel: "Serializable" }
    );
  } catch (error) {
    if (isReportServiceError(error)) {
      throw error;
    }

    const code = getPrismaErrorCode(error);
    if (code === "P2002" || code === "P2034") {
      throw new ReportServiceError(
        "You have already reported this listing or a concurrent conflict occurred.",
        409
      );
    }

    throw error;
  }
}

/**
 * Returns only whether the authenticated `userId` has already submitted a report
 * for `rawListingId` (for public detail UI button state). Never exposes counts or
 * other users' reports.
 */
export async function getUserReportStatusForListing(
  rawListingId: string,
  userId: string
): Promise<UserListingReportStatusDTO> {
  const parsedId = listingIdSchema.safeParse(rawListingId);
  const trimmedUserId = userId.trim();
  if (
    !parsedId.success ||
    !trimmedUserId ||
    typeof prisma.report?.findUnique !== "function"
  ) {
    return { hasReported: false, status: null };
  }

  const row = await prisma.report.findUnique({
    where: {
      listingId_reporterId: {
        listingId: parsedId.data,
        reporterId: trimmedUserId,
      },
    },
    select: {
      status: true,
      listing: {
        select: { status: true },
      },
    },
  });

  if (!row || row.listing.status === "REMOVED") {
    return { hasReported: false, status: null };
  }

  return { hasReported: true, status: row.status };
}

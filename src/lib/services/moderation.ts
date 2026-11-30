import "server-only";
import type {
  Category,
  ListingStatus,
  ListingType,
  ModerationActionType,
  Prisma,
  ReportReason,
  ReportStatus,
} from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdmin } from "@/lib/authorization";
import { listingIdSchema } from "@/lib/validators/listing";
import {
  adminModerationActionsQuerySchema,
  adminRemoveListingSchema,
  decideAdminReportSchema,
  reportIdSchema,
} from "@/lib/validators/moderation";

// ---------------------------------------------------------------------------
// Error Type
// ---------------------------------------------------------------------------

export class ModerationServiceError extends Error {
  public readonly status: 400 | 403 | 404 | 409;

  constructor(message: string, status: 400 | 403 | 404 | 409) {
    super(message);
    this.name = "ModerationServiceError";
    this.status = status;
  }
}

export function isModerationServiceError(
  error: unknown
): error is ModerationServiceError {
  return error instanceof ModerationServiceError;
}

// ---------------------------------------------------------------------------
// Privacy-Minimal Admin DTOs (never select Claim.proof or disclosure payloads)
// ---------------------------------------------------------------------------

export interface ModerationActorDTO {
  id: string;
  name: string;
}

export interface ModerationActionDTO {
  id: string;
  actionType: ModerationActionType;
  previousListingStatus: ListingStatus | null;
  resultingListingStatus: ListingStatus | null;
  previousReportStatus: ReportStatus | null;
  resultingReportStatus: ReportStatus | null;
  reason: string;
  reportId: string | null;
  createdAt: string;
  actor: ModerationActorDTO;
  listing: {
    id: string;
    title: string;
    type: ListingType;
    status: ListingStatus;
  };
}

export interface AdminReportDetailDTO {
  report: {
    id: string;
    reason: ReportReason;
    legacyReason: string | null;
    description: string | null;
    status: ReportStatus;
    createdAt: string;
    updatedAt: string;
    decidedAt: string | null;
    decidedBy: ModerationActorDTO | null;
  };
  reporter: ModerationActorDTO;
  listing: {
    id: string;
    title: string;
    type: ListingType;
    status: ListingStatus;
    category: Category;
    createdAt: string;
    owner: ModerationActorDTO;
    counts: {
      reports: number;
      pendingReports: number;
      claims: number;
      contactRequests: number;
    };
  };
  auditHistory: ModerationActionDTO[];
}

export interface AdminReportDecisionResultDTO {
  report: {
    id: string;
    status: ReportStatus;
    decidedAt: string;
  };
  listing: {
    id: string;
    status: ListingStatus;
  };
  moderationAction: ModerationActionDTO;
  resolvedPendingReportsCount: number;
}

export interface AdminListingRemovalResultDTO {
  listing: {
    id: string;
    status: ListingStatus;
  };
  moderationAction: ModerationActionDTO;
  resolvedPendingReportsCount: number;
}

export interface PaginatedModerationActionsDTO {
  actions: ModerationActionDTO[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasPreviousPage: boolean;
    hasNextPage: boolean;
  };
}

// ---------------------------------------------------------------------------
// Helpers & Explicit Projections
// ---------------------------------------------------------------------------

const MODERATION_ACTION_SELECT = {
  id: true,
  actionType: true,
  previousListingStatus: true,
  resultingListingStatus: true,
  previousReportStatus: true,
  resultingReportStatus: true,
  reason: true,
  reportId: true,
  createdAt: true,
  actor: {
    select: {
      id: true,
      name: true,
    },
  },
  listing: {
    select: {
      id: true,
      title: true,
      type: true,
      status: true,
    },
  },
} as const;

type SelectedModerationActionRow = {
  id: string;
  actionType: ModerationActionType;
  previousListingStatus: ListingStatus | null;
  resultingListingStatus: ListingStatus | null;
  previousReportStatus: ReportStatus | null;
  resultingReportStatus: ReportStatus | null;
  reason: string;
  reportId: string | null;
  createdAt: Date;
  actor: { id: string; name: string | null };
  listing: { id: string; title: string; type: ListingType; status: ListingStatus };
};

type LockedListingRow = {
  id: string;
  userId: string;
  type: ListingType;
  status: ListingStatus;
};

type LockedReportRow = {
  id: string;
  listingId: string;
  status: ReportStatus;
};

type DatabaseNowRow = { now: Date };

function formatActorName(name: string | null | undefined): string {
  return name?.trim() || "Unnamed member";
}

function toModerationActionDTO(
  row: SelectedModerationActionRow
): ModerationActionDTO {
  return {
    id: row.id,
    actionType: row.actionType,
    previousListingStatus: row.previousListingStatus,
    resultingListingStatus: row.resultingListingStatus,
    previousReportStatus: row.previousReportStatus,
    resultingReportStatus: row.resultingReportStatus,
    reason: row.reason,
    reportId: row.reportId,
    createdAt: row.createdAt.toISOString(),
    actor: {
      id: row.actor.id,
      name: formatActorName(row.actor.name),
    },
    listing: row.listing,
  };
}

function getPrismaErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

async function databaseNow(tx: Prisma.TransactionClient): Promise<Date> {
  const rows = await tx.$queryRaw<DatabaseNowRow[]>`
    SELECT CURRENT_TIMESTAMP(3) AS "now"
  `;
  if (!(rows[0]?.now instanceof Date)) {
    throw new Error("Database clock unavailable.");
  }
  return rows[0].now;
}

/**
 * Atomically transitions a locked listing (`FOR UPDATE OF l`) to `REMOVED`,
 * revokes and erases active Marketplace or Lost & Found disclosures using
 * database time, transitions all `PENDING` reports on that listing to
 * `REVIEWED`, and appends an immutable `ModerationAction` audit record.
 *
 * Preserves the reviewed `listing -> claim/request -> disclosure` lock order.
 * Does NOT delete Cloudinary assets.
 */
async function executeAtomicListingRemovalInTx(
  tx: Prisma.TransactionClient,
  params: {
    listing: LockedListingRow;
    adminId: string;
    reason: string;
    reportId: string | null;
  }
): Promise<{
  listingStatus: ListingStatus;
  action: ModerationActionDTO;
  resolvedPendingReportsCount: number;
}> {
  const { listing, adminId, reason, reportId } = params;
  const now = await databaseNow(tx);

  const updatedListing = await tx.listing.update({
    where: {
      id: listing.id,
      status: { not: "REMOVED" },
    },
    data: { status: "REMOVED" },
    select: { id: true, status: true },
  });

  if (listing.type === "SALE") {
    await tx.$executeRaw`
      UPDATE "contact_disclosures" d
      SET "revokedAt" = GREATEST(CURRENT_TIMESTAMP(3), d."consentedAt"),
          "encryptedValue" = NULL,
          "encryptionIv" = NULL,
          "encryptionTag" = NULL,
          "updatedAt" = CURRENT_TIMESTAMP(3)
      FROM "contact_requests" r
      WHERE r."id" = d."requestId"
        AND r."listingId" = ${listing.id}
        AND r."status" = 'ACCEPTED'::"ContactStatus"
        AND d."revokedAt" IS NULL
    `;
  } else if (listing.type === "FOUND") {
    // Explicit defense-in-depth bulk erasure alongside closure triggers.
    await tx.$executeRaw`
      UPDATE "claim_disclosures" d
      SET "revokedAt" = GREATEST(CURRENT_TIMESTAMP(3), d."consentedAt"),
          "encryptedValue" = NULL,
          "encryptionIv" = NULL,
          "encryptionTag" = NULL,
          "updatedAt" = CURRENT_TIMESTAMP(3)
      FROM "claims" c
      WHERE c."id" = d."claimId"
        AND c."listingId" = ${listing.id}
        AND d."revokedAt" IS NULL
    `;

    await tx.$executeRaw`
      UPDATE "claims"
      SET "proof" = NULL,
          "encryptedProof" = NULL,
          "proofEncryptionIv" = NULL,
          "proofEncryptionTag" = NULL,
          "proofEncryptionKeyVersion" = NULL,
          "proofErasedAt" = GREATEST(CURRENT_TIMESTAMP(3), "createdAt"),
          "updatedAt" = CURRENT_TIMESTAMP(3)
      WHERE "listingId" = ${listing.id}
        AND "proofErasedAt" IS NULL
    `;
  }

  const resolvedReports = await tx.report.updateMany({
    where: {
      listingId: listing.id,
      status: "PENDING",
    },
    data: {
      status: "REVIEWED",
      decidedAt: now,
      decidedById: adminId,
    },
  });

  const actionRow = await tx.moderationAction.create({
    data: {
      actorId: adminId,
      reportId,
      listingId: listing.id,
      actionType: "REMOVE_LISTING",
      previousListingStatus: listing.status,
      resultingListingStatus: updatedListing.status,
      previousReportStatus: reportId ? "PENDING" : null,
      resultingReportStatus: reportId ? "REVIEWED" : null,
      reason,
    },
    select: MODERATION_ACTION_SELECT,
  });

  return {
    listingStatus: updatedListing.status,
    action: toModerationActionDTO(actionRow),
    resolvedPendingReportsCount: resolvedReports.count,
  };
}

// ---------------------------------------------------------------------------
// Admin Service Operations (every entry point verifies DB role via requireAdmin)
// ---------------------------------------------------------------------------

/**
 * Retrieves privacy-minimal details for a single report, including its optional
 * description, legacy reason (if any), listing lifecycle summary, and recent
 * moderation audit history. Never selects `Claim.proof`, disclosure payloads,
 * or user emails/private profile fields.
 */
export async function getAdminReportDetail(
  rawReportId: string
): Promise<AdminReportDetailDTO> {
  await requireAdmin();
  const reportId = reportIdSchema.parse(rawReportId);

  const row = await prisma.report.findUnique({
    where: { id: reportId },
    select: {
      id: true,
      reason: true,
      legacyReason: true,
      description: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      decidedAt: true,
      decidedBy: {
        select: { id: true, name: true },
      },
      reporter: {
        select: { id: true, name: true },
      },
      listing: {
        select: {
          id: true,
          title: true,
          type: true,
          status: true,
          category: true,
          createdAt: true,
          user: {
            select: { id: true, name: true },
          },
          _count: {
            select: {
              reports: true,
              claims: true,
              contactRequests: true,
            },
          },
        },
      },
    },
  });

  if (!row) {
    throw new ModerationServiceError("Report not found.", 404);
  }

  const [pendingReports, auditRows] = await Promise.all([
    prisma.report.count({
      where: { listingId: row.listing.id, status: "PENDING" },
    }),
    prisma.moderationAction.findMany({
      where: { listingId: row.listing.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 20,
      select: MODERATION_ACTION_SELECT,
    }),
  ]);

  return {
    report: {
      id: row.id,
      reason: row.reason,
      legacyReason: row.legacyReason,
      description: row.description,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
      decidedBy: row.decidedBy
        ? {
            id: row.decidedBy.id,
            name: formatActorName(row.decidedBy.name),
          }
        : null,
    },
    reporter: {
      id: row.reporter.id,
      name: formatActorName(row.reporter.name),
    },
    listing: {
      id: row.listing.id,
      title: row.listing.title,
      type: row.listing.type,
      status: row.listing.status,
      category: row.listing.category,
      createdAt: row.listing.createdAt.toISOString(),
      owner: {
        id: row.listing.user.id,
        name: formatActorName(row.listing.user.name),
      },
      counts: {
        reports: row.listing._count.reports,
        pendingReports,
        claims: row.listing._count.claims,
        contactRequests: row.listing._count.contactRequests,
      },
    },
    auditHistory: auditRows.map(toModerationActionDTO),
  };
}

/**
 * Reviews and decides a `PENDING` report (`DISMISS`, `RESOLVE_NO_REMOVAL`, or
 * `REMOVE_LISTING`) inside a `Serializable` transaction.
 * Locks `listings` before `reports` / disclosures on removal to preserve lock ordering.
 */
export async function decideAdminReport(
  rawReportId: string,
  rawInput: unknown
): Promise<AdminReportDecisionResultDTO> {
  const admin = await requireAdmin();
  const reportId = reportIdSchema.parse(rawReportId);
  const input = decideAdminReportSchema.parse(rawInput);

  try {
    return await prisma.$transaction(
      async (tx) => {
        if (input.action === "REMOVE_LISTING") {
          const listings = await tx.$queryRaw<LockedListingRow[]>`
            SELECT l."id", l."userId", l."type", l."status"
            FROM "listings" l
            WHERE l."id" = (
              SELECT r."listingId" FROM "reports" r WHERE r."id" = ${reportId}
            )
            FOR UPDATE OF l
          `;
          const listing = listings[0];

          const reports = await tx.$queryRaw<LockedReportRow[]>`
            SELECT r."id", r."listingId", r."status"
            FROM "reports" r
            WHERE r."id" = ${reportId}
            FOR UPDATE OF r
          `;
          const report = reports[0];

          if (!report || !listing || report.listingId !== listing.id) {
            throw new ModerationServiceError("Report not found.", 404);
          }

          if (report.status !== "PENDING") {
            throw new ModerationServiceError(
              "This report has already been reviewed or dismissed.",
              409
            );
          }

          if (listing.status === "REMOVED") {
            throw new ModerationServiceError(
              "This listing has already been removed.",
              409
            );
          }

          const removal = await executeAtomicListingRemovalInTx(tx, {
            listing,
            adminId: admin.id,
            reason: input.reason,
            reportId: report.id,
          });

          return {
            report: {
              id: report.id,
              status: "REVIEWED",
              decidedAt: removal.action.createdAt,
            },
            listing: {
              id: listing.id,
              status: removal.listingStatus,
            },
            moderationAction: removal.action,
            resolvedPendingReportsCount: removal.resolvedPendingReportsCount,
          };
        }

        const reports = await tx.$queryRaw<LockedReportRow[]>`
          SELECT r."id", r."listingId", r."status"
          FROM "reports" r
          WHERE r."id" = ${reportId}
          FOR UPDATE OF r
        `;
        const report = reports[0];

        if (!report) {
          throw new ModerationServiceError("Report not found.", 404);
        }

        if (report.status !== "PENDING") {
          throw new ModerationServiceError(
            "This report has already been reviewed or dismissed.",
            409
          );
        }

        const now = await databaseNow(tx);
        const targetStatus: ReportStatus =
          input.action === "DISMISS" ? "DISMISSED" : "REVIEWED";
        const actionType: ModerationActionType =
          input.action === "DISMISS" ? "DISMISS_REPORT" : "RESOLVE_REPORT";

        const updatedReport = await tx.report.update({
          where: {
            id: report.id,
            status: "PENDING",
          },
          data: {
            status: targetStatus,
            decidedAt: now,
            decidedById: admin.id,
          },
          select: {
            id: true,
            status: true,
            decidedAt: true,
            listing: { select: { id: true, status: true } },
          },
        });

        const actionRow = await tx.moderationAction.create({
          data: {
            actorId: admin.id,
            reportId: report.id,
            listingId: report.listingId,
            actionType,
            previousListingStatus: null,
            resultingListingStatus: null,
            previousReportStatus: "PENDING",
            resultingReportStatus: targetStatus,
            reason: input.reason,
          },
          select: MODERATION_ACTION_SELECT,
        });

        return {
          report: {
            id: updatedReport.id,
            status: updatedReport.status,
            decidedAt: (updatedReport.decidedAt ?? now).toISOString(),
          },
          listing: updatedReport.listing,
          moderationAction: toModerationActionDTO(actionRow),
          resolvedPendingReportsCount: 1,
        };
      },
      { isolationLevel: "Serializable" }
    );
  } catch (error) {
    if (isModerationServiceError(error)) throw error;

    const code = getPrismaErrorCode(error);
    if (code === "P2002" || code === "P2025" || code === "P2034") {
      throw new ModerationServiceError(
        "Report or listing state changed concurrently. Please refresh and try again.",
        409
      );
    }

    throw error;
  }
}

/**
 * Administratively soft-removes a listing (`ACTIVE | SOLD | RESOLVED -> REMOVED`)
 * directly from `/admin/listings`, atomically revoking active disclosures,
 * marking pending reports as `REVIEWED`, and recording an append-only audit entry.
 */
export async function adminRemoveListing(
  rawListingId: string,
  rawInput: unknown
): Promise<AdminListingRemovalResultDTO> {
  const admin = await requireAdmin();
  const listingId = listingIdSchema.parse(rawListingId);
  const input = adminRemoveListingSchema.parse(rawInput);

  try {
    return await prisma.$transaction(
      async (tx) => {
        const listings = await tx.$queryRaw<LockedListingRow[]>`
          SELECT l."id", l."userId", l."type", l."status"
          FROM "listings" l
          WHERE l."id" = ${listingId}
          FOR UPDATE OF l
        `;
        const listing = listings[0];

        if (!listing) {
          throw new ModerationServiceError("Listing not found.", 404);
        }

        if (listing.status === "REMOVED") {
          throw new ModerationServiceError(
            "This listing has already been removed.",
            409
          );
        }

        const removal = await executeAtomicListingRemovalInTx(tx, {
          listing,
          adminId: admin.id,
          reason: input.reason,
          reportId: null,
        });

        return {
          listing: {
            id: listing.id,
            status: removal.listingStatus,
          },
          moderationAction: removal.action,
          resolvedPendingReportsCount: removal.resolvedPendingReportsCount,
        };
      },
      { isolationLevel: "Serializable" }
    );
  } catch (error) {
    if (isModerationServiceError(error)) throw error;

    const code = getPrismaErrorCode(error);
    if (code === "P2002" || code === "P2025" || code === "P2034") {
      throw new ModerationServiceError(
        "Listing or disclosure state changed concurrently. Please refresh and try again.",
        409
      );
    }

    throw error;
  }
}

/**
 * Queries bounded, paginated append-only moderation audit history for admins.
 */
export async function listModerationActions(
  rawQuery: unknown = {}
): Promise<PaginatedModerationActionsDTO> {
  await requireAdmin();
  const query = adminModerationActionsQuerySchema.parse(rawQuery ?? {});

  const where: Prisma.ModerationActionWhereInput = {
    ...(query.listingId ? { listingId: query.listingId } : {}),
    ...(query.reportId ? { reportId: query.reportId } : {}),
    ...(query.actorId ? { actorId: query.actorId } : {}),
    ...(query.actionType !== "ALL" ? { actionType: query.actionType } : {}),
    ...(query.q
      ? {
          OR: [
            { reason: { contains: query.q, mode: "insensitive" } },
            { listing: { title: { contains: query.q, mode: "insensitive" } } },
            { actor: { name: { contains: query.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.limit;

  const [total, rows] = await Promise.all([
    prisma.moderationAction.count({ where }),
    prisma.moderationAction.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: query.limit,
      select: MODERATION_ACTION_SELECT,
    }),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    actions: rows.map(toModerationActionDTO),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasPreviousPage: query.page > 1,
      hasNextPage: query.page < totalPages,
    },
  };
}

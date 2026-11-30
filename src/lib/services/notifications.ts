import "server-only";
import type {
  ClaimStatus,
  ContactChannel,
  ContactStatus,
  ListingStatus,
  ListingType,
  ReportStatus,
} from "@prisma/client";
import prisma from "@/lib/prisma";
import { AuthorizationError } from "@/lib/authorization";
import { buildContactRequestDashboardHref } from "@/lib/contact-request-dashboard";
import { getContactRequestCounts } from "@/lib/services/contact-requests";
import { getClaimCounts } from "@/lib/services/claims";
import {
  listNotificationsQuerySchema,
  type NotificationCategoryFilter,
} from "@/lib/validators/notification";
import type {
  NotificationActivityItemDTO,
  NotificationsFeedResponseDTO,
} from "@/lib/notifications/registry";

const MAX_NOTIFICATION_SOURCE_ROWS = 250;

/**
 * Strictly bounded projection for derived notifications.
 * Intentionally omits private user/listing fields (`email`, `location`,
 * `hostelBlock`) and all encrypted disclosure columns (`encryptedValue`,
 * `encryptionIv`, `encryptionTag`, `encryptionKeyVersion`).
 */
const NOTIFICATION_CONTACT_REQUEST_SELECT = {
  id: true,
  listingId: true,
  requesterId: true,
  status: true,
  decidedAt: true,
  createdAt: true,
  requester: {
    select: {
      id: true,
      name: true,
    },
  },
  listing: {
    select: {
      id: true,
      userId: true,
      title: true,
      status: true,
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
  disclosure: {
    select: {
      channel: true,
      consentedAt: true,
      revokedAt: true,
    },
  },
} as const;

type SelectedNotificationRequestRow = {
  id: string;
  listingId: string;
  requesterId: string;
  status: ContactStatus;
  decidedAt: Date | null;
  createdAt: Date;
  requester: {
    id: string;
    name: string | null;
  };
  listing: {
    id: string;
    userId: string;
    title: string;
    status: ListingStatus;
    user: {
      id: string;
      name: string | null;
    };
  };
  disclosure: {
    channel: ContactChannel;
    consentedAt: Date;
    revokedAt: Date | null;
  } | null;
};

const NOTIFICATION_CLAIM_SELECT = {
  id: true,
  listingId: true,
  claimantId: true,
  status: true,
  decidedAt: true,
  createdAt: true,
  claimant: { select: { id: true, name: true } },
  listing: {
    select: {
      id: true,
      userId: true,
      title: true,
      status: true,
      user: { select: { id: true, name: true } },
      _count: {
        select: { claims: { where: { status: "APPROVED" as const } } },
      },
    },
  },
} as const;

type SelectedNotificationClaimRow = {
  id: string;
  listingId: string;
  claimantId: string;
  status: ClaimStatus;
  decidedAt: Date | null;
  createdAt: Date;
  claimant: { id: string; name: string | null };
  listing: {
    id: string;
    userId: string;
    title: string;
    status: ListingStatus;
    user: { id: string; name: string | null };
    _count: { claims: number };
  };
};

const NOTIFICATION_CLAIM_DISCLOSURE_SELECT = {
  claimId: true,
  consentedAt: true,
  expiresAt: true,
  revokedAt: true,
  claim: {
    select: {
      id: true,
      listingId: true,
      claimantId: true,
      status: true,
      claimant: { select: { id: true, name: true } },
      listing: {
        select: {
          id: true,
          userId: true,
          title: true,
          status: true,
          user: { select: { id: true, name: true } },
        },
      },
    },
  },
} as const;

type SelectedNotificationDisclosureRow = {
  claimId: string;
  consentedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  claim: {
    id: string;
    listingId: string;
    claimantId: string;
    status: ClaimStatus;
    claimant: { id: string; name: string | null };
    listing: {
      id: string;
      userId: string;
      title: string;
      status: ListingStatus;
      user: { id: string; name: string | null };
    };
  };
};

/**
 * Privacy-minimal projection for owner moderation notices (`LISTING_MODERATED`).
 * Intentionally excludes internal admin `reason`, `actorId`, `reportId`, and
 * all reporter details.
 */
const NOTIFICATION_MODERATION_ACTION_SELECT = {
  id: true,
  listingId: true,
  createdAt: true,
  listing: {
    select: {
      id: true,
      userId: true,
      title: true,
      type: true,
      status: true,
    },
  },
} as const;

type SelectedNotificationModerationActionRow = {
  id: string;
  listingId: string;
  createdAt: Date;
  listing: {
    id: string;
    userId: string;
    title: string;
    type: ListingType;
    status: ListingStatus;
  };
};

/**
 * Privacy-minimal projection for reporter resolution updates (`REPORT_RESOLVED`).
 * Uses nullable `decidedAt` honestly and excludes internal moderation reasons,
 * admin identifiers, and listing owner PII.
 */
const NOTIFICATION_REPORT_SELECT = {
  id: true,
  listingId: true,
  reporterId: true,
  status: true,
  decidedAt: true,
  createdAt: true,
  listing: {
    select: {
      id: true,
      userId: true,
      title: true,
      type: true,
      status: true,
    },
  },
} as const;

type SelectedNotificationReportRow = {
  id: string;
  listingId: string;
  reporterId: string;
  status: ReportStatus;
  decidedAt: Date | null;
  createdAt: Date;
  listing: {
    id: string;
    userId: string;
    title: string;
    type: ListingType;
    status: ListingStatus;
  };
};

interface InternalActivityEntry {
  item: NotificationActivityItemDTO;
  sortTimestampMs: number | null;
  sortTiebreakerMs: number;
}

function deriveSellerActivity(
  rows: SelectedNotificationRequestRow[],
  sellerId: string
): InternalActivityEntry[] {
  const entries: InternalActivityEntry[] = [];

  for (const row of rows) {
    if (row.listing.userId !== sellerId || row.requesterId === sellerId) {
      continue;
    }

    entries.push({
      item: {
        id: `${row.id}:received`,
        type: "CONTACT_REQUEST_RECEIVED",
        domain: "MARKETPLACE_CONTACT",
        requestId: row.id,
        claimId: null,
        listingId: row.listing.id,
        listingTitle: row.listing.title,
        listingStatus: row.listing.status,
        viewerRole: "SELLER",
        actorName: row.requester.name?.trim() || null,
        requestStatus: row.status,
        claimStatus: null,
        requiresAction:
          row.status === "PENDING" && row.listing.status !== "REMOVED",
        hasActiveDisclosure: false,
        occurredAt: row.createdAt.toISOString(),
        href: buildContactRequestDashboardHref(
          { tab: "incoming", status: row.status, page: 1 },
          {}
        ),
      },
      sortTimestampMs: row.createdAt.getTime(),
      sortTiebreakerMs: row.createdAt.getTime(),
    });
  }

  return entries;
}

function deriveBuyerActivity(
  rows: SelectedNotificationRequestRow[],
  buyerId: string
): InternalActivityEntry[] {
  const entries: InternalActivityEntry[] = [];

  for (const row of rows) {
    if (row.requesterId !== buyerId || row.listing.userId === buyerId) {
      continue;
    }

    const sellerName = row.listing.user.name?.trim() || null;

    if (row.status === "ACCEPTED") {
      const acceptedAt = row.decidedAt ?? row.disclosure?.consentedAt ?? null;
      const hasActiveDisclosure = Boolean(
        row.disclosure &&
          !row.disclosure.revokedAt &&
          row.listing.status !== "REMOVED"
      );

      entries.push({
        item: {
          id: `${row.id}:accepted`,
          type: "CONTACT_REQUEST_ACCEPTED",
          domain: "MARKETPLACE_CONTACT",
          requestId: row.id,
          claimId: null,
          listingId: row.listing.id,
          listingTitle: row.listing.title,
          listingStatus: row.listing.status,
          viewerRole: "BUYER",
          actorName: sellerName,
          requestStatus: "ACCEPTED",
          claimStatus: null,
          requiresAction: false,
          hasActiveDisclosure,
          occurredAt: acceptedAt ? acceptedAt.toISOString() : null,
          href: buildContactRequestDashboardHref(
            { tab: "sent", status: "ACCEPTED", page: 1 },
            {}
          ),
        },
        sortTimestampMs: acceptedAt ? acceptedAt.getTime() : null,
        sortTiebreakerMs: row.createdAt.getTime(),
      });

      if (row.disclosure?.revokedAt) {
        const revokedAt = row.disclosure.revokedAt;
        entries.push({
          item: {
            id: `${row.id}:revoked`,
            type: "CONTACT_DISCLOSURE_REVOKED",
            domain: "MARKETPLACE_CONTACT",
            requestId: row.id,
            claimId: null,
            listingId: row.listing.id,
            listingTitle: row.listing.title,
            listingStatus: row.listing.status,
            viewerRole: "BUYER",
            actorName: sellerName,
            requestStatus: "ACCEPTED",
            claimStatus: null,
            requiresAction: false,
            hasActiveDisclosure: false,
            occurredAt: revokedAt.toISOString(),
            href: buildContactRequestDashboardHref(
              { tab: "sent", status: "ACCEPTED", page: 1 },
              {}
            ),
          },
          sortTimestampMs: revokedAt.getTime(),
          sortTiebreakerMs: row.createdAt.getTime(),
        });
      }
      continue;
    }

    if (row.status === "REJECTED") {
      const declinedAt = row.decidedAt ?? null;

      entries.push({
        item: {
          id: `${row.id}:declined`,
          type: "CONTACT_REQUEST_DECLINED",
          domain: "MARKETPLACE_CONTACT",
          requestId: row.id,
          claimId: null,
          listingId: row.listing.id,
          listingTitle: row.listing.title,
          listingStatus: row.listing.status,
          viewerRole: "BUYER",
          actorName: sellerName,
          requestStatus: "REJECTED",
          claimStatus: null,
          requiresAction: false,
          hasActiveDisclosure: false,
          occurredAt: declinedAt ? declinedAt.toISOString() : null,
          href: buildContactRequestDashboardHref(
            { tab: "sent", status: "REJECTED", page: 1 },
            {}
          ),
        },
        sortTimestampMs: declinedAt ? declinedAt.getTime() : null,
        sortTiebreakerMs: row.createdAt.getTime(),
      });
    }
  }

  return entries;
}

function claimDashboardHref(
  tab: "incoming" | "outgoing",
  status: ClaimStatus
) {
  return `/dashboard/claims?${new URLSearchParams({
    tab,
    status,
    page: "1",
  }).toString()}`;
}

function deriveFinderClaimActivity(
  rows: SelectedNotificationClaimRow[],
  finderId: string
): InternalActivityEntry[] {
  return rows.flatMap((row) => {
    if (row.listing.userId !== finderId || row.claimantId === finderId) {
      return [];
    }
    const actionable =
      row.status === "PENDING" &&
      row.listing.status === "ACTIVE" &&
      row.listing._count.claims === 0;
    return [
      {
      item: {
        id: `${row.id}:claim-submitted`,
        type: "LOST_FOUND_CLAIM_SUBMITTED",
        domain: "LOST_AND_FOUND",
        requestId: null,
        claimId: row.id,
        listingId: row.listing.id,
        listingTitle: row.listing.title,
        listingStatus: row.listing.status,
        viewerRole: "FINDER",
        actorName: row.claimant.name?.trim() || null,
        requestStatus: null,
        claimStatus: row.status,
        requiresAction: actionable,
        hasActiveDisclosure: false,
        occurredAt: row.createdAt.toISOString(),
        href: claimDashboardHref("incoming", row.status),
      },
      sortTimestampMs: row.createdAt.getTime(),
      sortTiebreakerMs: row.createdAt.getTime(),
      },
    ];
  });
}

function deriveClaimantDecisionActivity(
  rows: SelectedNotificationClaimRow[],
  claimantId: string
): InternalActivityEntry[] {
  return rows.flatMap((row) => {
    if (row.claimantId !== claimantId || row.listing.userId === claimantId) {
      return [];
    }
    if (row.status !== "APPROVED" && row.status !== "REJECTED") return [];
    const occurredAt = row.decidedAt;
    return [
      {
      item: {
        id: `${row.id}:claim-${row.status.toLowerCase()}`,
        type:
          row.status === "APPROVED"
            ? "LOST_FOUND_CLAIM_APPROVED"
            : "LOST_FOUND_CLAIM_REJECTED",
        domain: "LOST_AND_FOUND",
        requestId: null,
        claimId: row.id,
        listingId: row.listing.id,
        listingTitle: row.listing.title,
        listingStatus: row.listing.status,
        viewerRole: "CLAIMANT",
        actorName: row.listing.user.name?.trim() || null,
        requestStatus: null,
        claimStatus: row.status,
        requiresAction: false,
        hasActiveDisclosure: false,
        occurredAt: occurredAt ? occurredAt.toISOString() : null,
        href: claimDashboardHref("outgoing", row.status),
      },
      sortTimestampMs: occurredAt ? occurredAt.getTime() : null,
      sortTiebreakerMs: row.createdAt.getTime(),
      },
    ];
  });
}

function deriveClaimantDisclosureActivity(
  rows: SelectedNotificationDisclosureRow[],
  claimantId: string,
  now: Date
): InternalActivityEntry[] {
  return rows.flatMap((row) => {
    if (
      row.claim.claimantId !== claimantId ||
      row.claim.listing.userId === claimantId ||
      row.claim.status !== "APPROVED"
    ) {
      return [];
    }
    const active =
      !row.revokedAt &&
      row.expiresAt.getTime() > now.getTime() &&
      row.claim.listing.status === "ACTIVE";
    return [
      {
      item: {
        id: `${row.claimId}:contact-shared`,
        type: "LOST_FOUND_CONTACT_SHARED",
        domain: "LOST_AND_FOUND",
        requestId: null,
        claimId: row.claimId,
        listingId: row.claim.listing.id,
        listingTitle: row.claim.listing.title,
        listingStatus: row.claim.listing.status,
        viewerRole: "CLAIMANT",
        actorName: row.claim.listing.user.name?.trim() || null,
        requestStatus: null,
        claimStatus: row.claim.status,
        requiresAction: false,
        hasActiveDisclosure: active,
        occurredAt: row.consentedAt.toISOString(),
        href: claimDashboardHref("outgoing", "APPROVED"),
      },
      sortTimestampMs: row.consentedAt.getTime(),
      sortTiebreakerMs: row.consentedAt.getTime(),
      },
    ];
  });
}

function deriveOwnerModerationActivity(
  rows: SelectedNotificationModerationActionRow[],
  ownerId: string
): InternalActivityEntry[] {
  return rows.flatMap((row) => {
    if (row.listing.userId !== ownerId) {
      return [];
    }
    return [
      {
        item: {
          id: `${row.id}:listing-moderated`,
          type: "LISTING_MODERATED",
          domain: "MODERATION",
          requestId: null,
          claimId: null,
          listingId: row.listing.id,
          listingTitle: row.listing.title,
          listingStatus: row.listing.status,
          viewerRole: "OWNER",
          actorName: null,
          requestStatus: null,
          claimStatus: null,
          reportStatus: null,
          requiresAction: false,
          hasActiveDisclosure: false,
          occurredAt: row.createdAt.toISOString(),
          href:
            row.listing.type === "SALE"
              ? "/dashboard/listings"
              : "/dashboard/lost-found",
        },
        sortTimestampMs: row.createdAt.getTime(),
        sortTiebreakerMs: row.createdAt.getTime(),
      },
    ];
  });
}

function deriveReporterResolutionActivity(
  rows: SelectedNotificationReportRow[],
  reporterId: string
): InternalActivityEntry[] {
  return rows.flatMap((row) => {
    if (row.reporterId !== reporterId || row.listing.userId === reporterId) {
      return [];
    }
    if (row.status !== "REVIEWED" && row.status !== "DISMISSED") {
      return [];
    }
    const occurredAt = row.decidedAt;
    const href =
      row.listing.status !== "REMOVED"
        ? row.listing.type === "SALE"
          ? `/marketplace/${encodeURIComponent(row.listing.id)}`
          : `/lost-found/${encodeURIComponent(row.listing.id)}`
        : "/dashboard/notifications?category=MODERATION";

    return [
      {
        item: {
          id: `${row.id}:report-${row.status.toLowerCase()}`,
          type: "REPORT_RESOLVED",
          domain: "MODERATION",
          requestId: null,
          claimId: null,
          listingId: row.listing.id,
          listingTitle: row.listing.title,
          listingStatus: row.listing.status,
          viewerRole: "REPORTER",
          actorName: null,
          requestStatus: null,
          claimStatus: null,
          reportStatus: row.status,
          requiresAction: false,
          hasActiveDisclosure: false,
          occurredAt: occurredAt ? occurredAt.toISOString() : null,
          href,
        },
        sortTimestampMs: occurredAt ? occurredAt.getTime() : null,
        sortTiebreakerMs: row.createdAt.getTime(),
      },
    ];
  });
}

function compareActivityEntries(
  a: InternalActivityEntry,
  b: InternalActivityEntry
): number {
  const aHasTimestamp = a.sortTimestampMs !== null ? 1 : 0;
  const bHasTimestamp = b.sortTimestampMs !== null ? 1 : 0;
  if (aHasTimestamp !== bHasTimestamp) {
    return bHasTimestamp - aHasTimestamp;
  }

  if (
    a.sortTimestampMs !== null &&
    b.sortTimestampMs !== null &&
    a.sortTimestampMs !== b.sortTimestampMs
  ) {
    return b.sortTimestampMs - a.sortTimestampMs;
  }

  if (a.sortTiebreakerMs !== b.sortTiebreakerMs) {
    return b.sortTiebreakerMs - a.sortTiebreakerMs;
  }

  return b.item.id.localeCompare(a.item.id);
}

function buildPaginationMeta(page: number, limit: number, total: number) {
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

function shouldIncludeContactEvents(
  category?: NotificationCategoryFilter
): boolean {
  return !category || category === "ALL" || category === "CONTACT_REQUESTS";
}

function shouldIncludeClaimEvents(
  category?: NotificationCategoryFilter
): boolean {
  return !category || category === "ALL" || category === "LOST_AND_FOUND";
}

function shouldIncludeModerationEvents(
  category?: NotificationCategoryFilter
): boolean {
  return !category || category === "ALL" || category === "MODERATION";
}

/**
 * Returns the authenticated user's derived activity feed alongside accurate
 * pending incoming contact-request counts without adding persistent unread state.
 */
export async function getUserNotifications(
  userId: string,
  rawQuery: unknown = {}
): Promise<NotificationsFeedResponseDTO> {
  const normalizedUserId = userId.trim();
  if (!normalizedUserId) {
    throw new AuthorizationError("Authentication is required.", 401);
  }

  const query = listNotificationsQuerySchema.parse(rawQuery ?? {});
  const includeContactEvents = shouldIncludeContactEvents(query.category);
  const includeClaimEvents = shouldIncludeClaimEvents(query.category);
  const includeModerationEvents = shouldIncludeModerationEvents(query.category);

  const [
    counts,
    claimCounts,
    incomingRows,
    outgoingRows,
    incomingClaims,
    outgoingClaims,
    disclosureRows,
    moderationActionRows,
    resolvedReportRows,
  ] = await Promise.all([
    getContactRequestCounts(normalizedUserId),
    getClaimCounts(normalizedUserId),
    includeContactEvents
      ? prisma.contactRequest.findMany({
          where: {
            listing: {
              userId: normalizedUserId,
              type: "SALE",
            },
          },
          select: NOTIFICATION_CONTACT_REQUEST_SELECT,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: MAX_NOTIFICATION_SOURCE_ROWS,
        })
      : Promise.resolve([] as SelectedNotificationRequestRow[]),
    includeContactEvents
      ? prisma.contactRequest.findMany({
          where: {
            requesterId: normalizedUserId,
            status: { in: ["ACCEPTED", "REJECTED"] },
            listing: {
              type: "SALE",
            },
          },
          select: NOTIFICATION_CONTACT_REQUEST_SELECT,
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: MAX_NOTIFICATION_SOURCE_ROWS,
        })
      : Promise.resolve([] as SelectedNotificationRequestRow[]),
    includeClaimEvents
      ? prisma.claim.findMany({
          where: { listing: { userId: normalizedUserId, type: "FOUND" } },
          select: NOTIFICATION_CLAIM_SELECT,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: MAX_NOTIFICATION_SOURCE_ROWS,
        })
      : Promise.resolve([] as SelectedNotificationClaimRow[]),
    includeClaimEvents
      ? prisma.claim.findMany({
          where: {
            claimantId: normalizedUserId,
            status: { in: ["APPROVED", "REJECTED"] },
            listing: { type: "FOUND" },
          },
          select: NOTIFICATION_CLAIM_SELECT,
          orderBy: [
            { decidedAt: { sort: "desc", nulls: "last" } },
            { createdAt: "desc" },
            { id: "desc" },
          ],
          take: MAX_NOTIFICATION_SOURCE_ROWS,
        })
      : Promise.resolve([] as SelectedNotificationClaimRow[]),
    includeClaimEvents
      ? prisma.claimDisclosure.findMany({
          where: {
            claim: {
              claimantId: normalizedUserId,
              status: "APPROVED",
              listing: { type: "FOUND" },
            },
          },
          select: NOTIFICATION_CLAIM_DISCLOSURE_SELECT,
          orderBy: [{ consentedAt: "desc" }, { claimId: "desc" }],
          take: MAX_NOTIFICATION_SOURCE_ROWS,
        })
      : Promise.resolve([] as SelectedNotificationDisclosureRow[]),
    includeModerationEvents &&
    typeof prisma.moderationAction?.findMany === "function"
      ? prisma.moderationAction.findMany({
          where: {
            actionType: "REMOVE_LISTING",
            listing: { userId: normalizedUserId },
          },
          select: NOTIFICATION_MODERATION_ACTION_SELECT,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: MAX_NOTIFICATION_SOURCE_ROWS,
        })
      : Promise.resolve([] as SelectedNotificationModerationActionRow[]),
    includeModerationEvents && typeof prisma.report?.findMany === "function"
      ? prisma.report.findMany({
          where: {
            reporterId: normalizedUserId,
            status: { in: ["REVIEWED", "DISMISSED"] },
            listing: { userId: { not: normalizedUserId } },
          },
          select: NOTIFICATION_REPORT_SELECT,
          orderBy: [
            { decidedAt: { sort: "desc", nulls: "last" } },
            { createdAt: "desc" },
            { id: "desc" },
          ],
          take: MAX_NOTIFICATION_SOURCE_ROWS,
        })
      : Promise.resolve([] as SelectedNotificationReportRow[]),
  ]);

  const entries = [
    ...(includeContactEvents
      ? [
        ...deriveSellerActivity(
          incomingRows as SelectedNotificationRequestRow[],
          normalizedUserId
        ),
        ...deriveBuyerActivity(
          outgoingRows as SelectedNotificationRequestRow[],
          normalizedUserId
        ),
        ]
      : []),
    ...(includeClaimEvents
      ? [
          ...deriveFinderClaimActivity(
            incomingClaims as SelectedNotificationClaimRow[],
            normalizedUserId
          ),
          ...deriveClaimantDecisionActivity(
            outgoingClaims as SelectedNotificationClaimRow[],
            normalizedUserId
          ),
          ...deriveClaimantDisclosureActivity(
            disclosureRows as SelectedNotificationDisclosureRow[],
            normalizedUserId,
            new Date()
          ),
        ]
      : []),
    ...(includeModerationEvents
      ? [
          ...deriveOwnerModerationActivity(
            moderationActionRows as SelectedNotificationModerationActionRow[],
            normalizedUserId
          ),
          ...deriveReporterResolutionActivity(
            resolvedReportRows as SelectedNotificationReportRow[],
            normalizedUserId
          ),
        ]
      : []),
  ].sort(compareActivityEntries);

  const total = entries.length;
  const skip = (query.page - 1) * query.limit;
  const notifications = entries
    .slice(skip, skip + query.limit)
    .map((entry) => entry.item);

  return {
    feedMode: "DERIVED_ACTIVITY",
    notifications,
    pendingIncomingCount: counts.incomingPending + claimCounts.incomingPending,
    pendingActions: {
      marketplaceContactRequests: counts.incomingPending,
      ownershipClaims: claimCounts.incomingPending,
      total: counts.incomingPending + claimCounts.incomingPending,
    },
    counts: {
      ...counts,
      incomingClaimsPending: claimCounts.incomingPending,
      incomingClaimsTotal: claimCounts.incomingTotal,
      outgoingClaimsTotal: claimCounts.outgoingTotal,
    },
    pagination: buildPaginationMeta(query.page, query.limit, total),
  };
}

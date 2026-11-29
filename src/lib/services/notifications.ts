import "server-only";
import type {
  ContactChannel,
  ContactStatus,
  ListingStatus,
} from "@prisma/client";
import prisma from "@/lib/prisma";
import { AuthorizationError } from "@/lib/authorization";
import { buildContactRequestDashboardHref } from "@/lib/contact-request-dashboard";
import { getContactRequestCounts } from "@/lib/services/contact-requests";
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
        listingId: row.listing.id,
        listingTitle: row.listing.title,
        listingStatus: row.listing.status,
        viewerRole: "SELLER",
        actorName: row.requester.name?.trim() || null,
        requestStatus: row.status,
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
          listingId: row.listing.id,
          listingTitle: row.listing.title,
          listingStatus: row.listing.status,
          viewerRole: "BUYER",
          actorName: sellerName,
          requestStatus: "ACCEPTED",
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
            listingId: row.listing.id,
            listingTitle: row.listing.title,
            listingStatus: row.listing.status,
            viewerRole: "BUYER",
            actorName: sellerName,
            requestStatus: "ACCEPTED",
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
          listingId: row.listing.id,
          listingTitle: row.listing.title,
          listingStatus: row.listing.status,
          viewerRole: "BUYER",
          actorName: sellerName,
          requestStatus: "REJECTED",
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

function shouldIncludeContactEvents(category?: NotificationCategoryFilter): boolean {
  return !category || category === "ALL" || category === "CONTACT_REQUESTS";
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

  const [counts, incomingRows, outgoingRows] = await Promise.all([
    getContactRequestCounts(normalizedUserId),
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
  ]);

  const entries = includeContactEvents
    ? [
        ...deriveSellerActivity(
          incomingRows as SelectedNotificationRequestRow[],
          normalizedUserId
        ),
        ...deriveBuyerActivity(
          outgoingRows as SelectedNotificationRequestRow[],
          normalizedUserId
        ),
      ].sort(compareActivityEntries)
    : [];

  const total = entries.length;
  const skip = (query.page - 1) * query.limit;
  const notifications = entries
    .slice(skip, skip + query.limit)
    .map((entry) => entry.item);

  return {
    feedMode: "DERIVED_ACTIVITY",
    notifications,
    pendingIncomingCount: counts.incomingPending,
    counts,
    pagination: buildPaginationMeta(query.page, query.limit, total),
  };
}

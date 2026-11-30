import type {
  NotificationActivityItemDTO,
  NotificationsFeedResponseDTO,
} from "@/lib/notifications/registry";
import {
  DEFAULT_NOTIFICATIONS_PAGE,
  MAX_NOTIFICATIONS_PAGE,
  NOTIFICATION_CATEGORIES,
  type NotificationCategoryFilter,
} from "@/lib/validators/notification";

export interface NotificationsDashboardState {
  category: NotificationCategoryFilter;
  page: number;
}

type RawValue = string | string[] | undefined;

function firstValue(value: RawValue): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function parseNotificationsPageState(params: {
  category?: RawValue;
  page?: RawValue;
}): NotificationsDashboardState {
  const rawCategory = firstValue(params.category)?.toUpperCase();
  const category: NotificationCategoryFilter =
    rawCategory &&
    (NOTIFICATION_CATEGORIES as readonly string[]).includes(rawCategory)
      ? (rawCategory as NotificationCategoryFilter)
      : "ALL";

  const rawPage = firstValue(params.page);
  const parsedPage = rawPage && /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;
  const page =
    Number.isSafeInteger(parsedPage) &&
    parsedPage >= 1 &&
    parsedPage <= MAX_NOTIFICATIONS_PAGE
      ? parsedPage
      : DEFAULT_NOTIFICATIONS_PAGE;

  return { category, page };
}

export function buildNotificationsDashboardHref(
  current: NotificationsDashboardState,
  patch: Partial<NotificationsDashboardState>
): string {
  const next = { ...current, ...patch };
  const search = new URLSearchParams();
  if (next.category !== "ALL") search.set("category", next.category);
  if (next.page !== 1) search.set("page", String(next.page));
  const query = search.toString();
  return `/dashboard/notifications${query ? `?${query}` : ""}`;
}

export function formatNotificationTimestamp(occurredAt: string | null): string {
  if (!occurredAt) {
    return "Date unavailable";
  }

  const parsed = new Date(occurredAt);
  if (Number.isNaN(parsed.getTime())) {
    return "Date unavailable";
  }

  const formatted = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(parsed);

  return `${formatted} UTC`;
}

export interface PresentedNotificationActivity {
  title: string;
  summary: string;
  statusLabel: string;
  tone: "warning" | "accent" | "destructive" | "neutral";
  actionLabel: string;
  timestampLabel: string;
}

export function describeNotificationActivity(
  item: NotificationActivityItemDTO
): PresentedNotificationActivity {
  const timestampLabel = formatNotificationTimestamp(item.occurredAt);

  if (item.type === "LISTING_MODERATED") {
    return {
      title: "Listing removed by moderation",
      summary: `Your listing "${item.listingTitle}" was removed under Khoj community policy guidelines.`,
      statusLabel: "Removed",
      tone: "warning",
      actionLabel: "View your listings",
      timestampLabel,
    };
  }

  if (item.type === "REPORT_RESOLVED") {
    const isReviewed = item.reportStatus === "REVIEWED";
    return {
      title: isReviewed ? "Report reviewed" : "Report dismissed",
      summary: isReviewed
        ? `Moderators reviewed your report regarding "${item.listingTitle}".`
        : `Moderators reviewed and dismissed your report regarding "${item.listingTitle}".`,
      statusLabel: isReviewed ? "Reviewed" : "Dismissed",
      tone: "neutral",
      actionLabel: item.listingStatus !== "REMOVED" ? "View listing" : "View activity",
      timestampLabel,
    };
  }

  if (item.type === "LOST_FOUND_CLAIM_SUBMITTED") {
    const claimant = item.actorName?.trim() || "A campus member";
    return {
      title: "New ownership claim",
      summary: `${claimant} submitted a claim for "${item.listingTitle}".`,
      statusLabel: item.requiresAction ? "Needs review" : "Claim received",
      tone: item.requiresAction ? "warning" : "neutral",
      actionLabel: item.requiresAction ? "Review claim" : "View claim",
      timestampLabel,
    };
  }

  const finder = item.actorName?.trim() || "The finder";

  if (item.type === "LOST_FOUND_CLAIM_APPROVED") {
    return {
      title: "Ownership claim approved",
      summary: `${finder} approved your claim for "${item.listingTitle}".`,
      statusLabel: "Approved",
      tone: "accent",
      actionLabel: "View approved claim",
      timestampLabel,
    };
  }

  if (item.type === "LOST_FOUND_CLAIM_REJECTED") {
    return {
      title: "Ownership claim declined",
      summary: `${finder} declined your claim for "${item.listingTitle}".`,
      statusLabel: "Declined",
      tone: "destructive",
      actionLabel: "View claim",
      timestampLabel,
    };
  }

  if (item.type === "LOST_FOUND_CONTACT_SHARED") {
    return {
      title: "Recovery contact shared",
      summary: item.hasActiveDisclosure
        ? `${finder} shared recovery contact details for "${item.listingTitle}".`
        : `Recovery contact access for "${item.listingTitle}" is no longer available.`,
      statusLabel: item.hasActiveDisclosure ? "Available" : "Unavailable",
      tone: item.hasActiveDisclosure ? "accent" : "neutral",
      actionLabel: item.hasActiveDisclosure
        ? "Reveal contact"
        : "View recovery status",
      timestampLabel,
    };
  }

  if (item.type === "CONTACT_REQUEST_RECEIVED") {
    const buyer = item.actorName?.trim() || "A campus buyer";
    const statusLabel = item.requiresAction
      ? "Needs reply"
      : item.requestStatus === "ACCEPTED"
        ? "Accepted"
        : item.requestStatus === "REJECTED"
          ? "Declined"
          : "Listing removed";

    return {
      title: "New incoming contact request",
      summary: `${buyer} requested contact for "${item.listingTitle}".`,
      statusLabel,
      tone: item.requiresAction
        ? "warning"
        : item.requestStatus === "ACCEPTED"
          ? "accent"
          : "neutral",
      actionLabel: item.requiresAction ? "Review request" : "View request",
      timestampLabel,
    };
  }

  const seller = item.actorName?.trim() || "The seller";

  if (item.type === "CONTACT_REQUEST_ACCEPTED") {
    return {
      title: "Contact request accepted",
      summary: item.hasActiveDisclosure
        ? `${seller} accepted your request and shared a contact channel for "${item.listingTitle}".`
        : `${seller} accepted your contact request for "${item.listingTitle}".`,
      statusLabel: "Accepted",
      tone: "accent",
      actionLabel: item.hasActiveDisclosure ? "Reveal contact" : "View request",
      timestampLabel,
    };
  }

  if (item.type === "CONTACT_DISCLOSURE_REVOKED") {
    return {
      title: "Contact sharing revoked",
      summary: `${seller} revoked access to shared contact info for "${item.listingTitle}".`,
      statusLabel: "Revoked",
      tone: "warning",
      actionLabel: "View status",
      timestampLabel,
    };
  }

  return {
    title: "Contact request declined",
    summary: `${seller} declined your contact request for "${item.listingTitle}".`,
    statusLabel: "Declined",
    tone: "destructive",
    actionLabel: "View status",
    timestampLabel,
  };
}

export type FetchNotificationsResult =
  | { ok: true; data: NotificationsFeedResponseDTO }
  | {
      ok: false;
      status: number;
      message: string;
      unauthenticated: boolean;
    };

export async function fetchNotificationsFeed(options?: {
  page?: number;
  limit?: number;
  category?: NotificationCategoryFilter;
  signal?: AbortSignal;
}): Promise<FetchNotificationsResult> {
  const search = new URLSearchParams();
  if (options?.page) search.set("page", String(options.page));
  if (options?.limit) search.set("limit", String(options.limit));
  if (options?.category && options.category !== "ALL") {
    search.set("category", options.category);
  }

  const query = search.toString();
  const url = `/api/notifications${query ? `?${query}` : ""}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: options?.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    return {
      ok: false,
      status: 0,
      message: "Network error while loading notifications.",
      unauthenticated: false,
    };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const serverMessage =
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : "Unable to load notifications right now.";

    return {
      ok: false,
      status: response.status,
      message: serverMessage,
      unauthenticated: response.status === 401,
    };
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !Array.isArray((body as { notifications?: unknown }).notifications) ||
    typeof (body as { pendingIncomingCount?: unknown }).pendingIncomingCount !==
      "number"
  ) {
    return {
      ok: false,
      status: 500,
      message: "Received an unexpected response from notifications service.",
      unauthenticated: false,
    };
  }

  return {
    ok: true,
    data: body as NotificationsFeedResponseDTO,
  };
}

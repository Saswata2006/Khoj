import type {
  ListingStatus,
  ListingType,
  ModerationActionType,
  ReportReason,
  ReportStatus,
} from "@prisma/client";
import type {
  AdminListingRemovalResultDTO,
  AdminReportDecisionResultDTO,
  AdminReportDetailDTO,
  ModerationActionDTO,
  PaginatedModerationActionsDTO,
} from "@/lib/services/moderation";

export interface ReportSubmitResult {
  ok: boolean;
  status: number;
  error?: string;
  requiresAuth?: boolean;
  alreadyReported?: boolean;
  retryAfterSeconds?: number;
}

export interface FetchReportDetailResult {
  ok: boolean;
  status: number;
  data?: AdminReportDetailDTO;
  error?: string;
}

export interface ModerationMutationResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  recoveredState?: boolean;
  shouldRefresh?: boolean;
}

export interface FetchModerationActionsResult {
  ok: boolean;
  status: number;
  data?: PaginatedModerationActionsDTO;
  error?: string;
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof (payload as { error?: unknown }).error === "string"
  ) {
    return (payload as { error: string }).error;
  }
  return fallback;
}

function parseRetryAfter(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw || !/^\d+$/.test(raw.trim())) return undefined;
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function buildReportLoginHref(redirectTo: string): string {
  const safePath =
    redirectTo.startsWith("/") && !redirectTo.startsWith("//")
      ? redirectTo
      : "/";
  return `/login?redirectTo=${encodeURIComponent(safePath)}`;
}

export async function submitListingReport(input: {
  listingId: string;
  reason: ReportReason;
  description?: string;
}): Promise<ReportSubmitResult> {
  let response: Response;
  try {
    response = await fetch("/api/reports", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        listingId: input.listingId,
        reason: input.reason,
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
      }),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      error: "Network error while submitting report. Please try again.",
    };
  }

  const payload = await response.json().catch(() => null);
  if (response.ok) {
    return { ok: true, status: response.status };
  }

  const retryAfterSeconds = parseRetryAfter(response);
  return {
    ok: false,
    status: response.status,
    requiresAuth: response.status === 401,
    alreadyReported: response.status === 409,
    retryAfterSeconds,
    error: extractErrorMessage(
      payload,
      "Unable to submit report right now. Please try again."
    ),
  };
}

export async function fetchAdminReportDetail(
  reportId: string,
  signal?: AbortSignal
): Promise<FetchReportDetailResult> {
  let response: Response;
  try {
    response = await fetch(
      `/api/admin/reports/${encodeURIComponent(reportId)}`,
      {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal,
      }
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    return {
      ok: false,
      status: 0,
      error: "Network error while loading report details.",
    };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || typeof payload !== "object") {
    return {
      ok: false,
      status: response.status,
      error: extractErrorMessage(
        payload,
        "Unable to load report details right now."
      ),
    };
  }

  return {
    ok: true,
    status: response.status,
    data: payload as AdminReportDetailDTO,
  };
}

/**
 * Submits a report moderation decision. On ambiguous 5xx/network errors, performs
 * a single read-only authoritative lookup instead of retrying the mutation.
 */
export async function submitAdminReportDecision(
  reportId: string,
  body:
    | { action: "DISMISS"; reason: string }
    | { action: "RESOLVE_NO_REMOVAL"; reason: string }
    | { action: "REMOVE_LISTING"; reason: string; confirmRemoval: true }
): Promise<ModerationMutationResult<AdminReportDecisionResultDTO>> {
  let response: Response;
  try {
    response = await fetch(
      `/api/admin/reports/${encodeURIComponent(reportId)}`,
      {
        method: "PATCH",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }
    );
  } catch {
    // Ambiguous network error: read authoritative state once without retrying mutation
    try {
      const recovery = await fetchAdminReportDetail(reportId);
      if (recovery.ok && recovery.data && recovery.data.report.status !== "PENDING") {
        return {
          ok: false,
          status: 409,
          recoveredState: true,
          shouldRefresh: true,
          error: `Connection interrupted, but the report is now ${recovery.data.report.status}. Refreshing state.`,
        };
      }
    } catch {
      // Ignore recovery failure and fall back to generic message
    }
    return {
      ok: false,
      status: 0,
      error:
        "Network error before confirmation. Refresh report details before trying again.",
    };
  }

  const payload = await response.json().catch(() => null);
  if (response.ok && payload && typeof payload === "object") {
    return {
      ok: true,
      status: response.status,
      shouldRefresh: true,
      data: payload as AdminReportDecisionResultDTO,
    };
  }

  if (response.status >= 500) {
    try {
      const recovery = await fetchAdminReportDetail(reportId);
      if (recovery.ok && recovery.data && recovery.data.report.status !== "PENDING") {
        return {
          ok: false,
          status: 409,
          recoveredState: true,
          shouldRefresh: true,
          error: `Server response was interrupted, but the report is now ${recovery.data.report.status}.`,
        };
      }
    } catch {
      // Fall through to sanitized server error
    }
  }

  return {
    ok: false,
    status: response.status,
    shouldRefresh: response.status === 409,
    error: extractErrorMessage(
      payload,
      "Unable to complete report moderation."
    ),
  };
}

export async function fetchModerationActions(
  params: {
    listingId?: string;
    reportId?: string;
    actionType?: ModerationActionType | "ALL";
    page?: number;
    limit?: number;
  },
  signal?: AbortSignal
): Promise<FetchModerationActionsResult> {
  const search = new URLSearchParams();
  if (params.listingId) search.set("listingId", params.listingId);
  if (params.reportId) search.set("reportId", params.reportId);
  if (params.actionType && params.actionType !== "ALL") {
    search.set("actionType", params.actionType);
  }
  if (params.page) search.set("page", String(params.page));
  if (params.limit) search.set("limit", String(params.limit));

  const query = search.toString();
  let response: Response;
  try {
    response = await fetch(
      `/api/admin/moderation-actions${query ? `?${query}` : ""}`,
      {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal,
      }
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    return {
      ok: false,
      status: 0,
      error: "Network error while loading moderation audit history.",
    };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || typeof payload !== "object") {
    return {
      ok: false,
      status: response.status,
      error: extractErrorMessage(
        payload,
        "Unable to load moderation audit history."
      ),
    };
  }

  return {
    ok: true,
    status: response.status,
    data: payload as PaginatedModerationActionsDTO,
  };
}

/**
 * Administratively removes a listing. Performs one read-only audit lookup on
 * ambiguous failure rather than retrying the destructive mutation.
 */
export async function submitAdminRemoveListing(
  listingId: string,
  body: { reason: string; confirmRemoval: true }
): Promise<ModerationMutationResult<AdminListingRemovalResultDTO>> {
  let response: Response;
  try {
    response = await fetch(
      `/api/admin/listings/${encodeURIComponent(listingId)}/remove`,
      {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }
    );
  } catch {
    try {
      const recovery = await fetchModerationActions({
        listingId,
        actionType: "REMOVE_LISTING",
        page: 1,
        limit: 1,
      });
      if (
        recovery.ok &&
        recovery.data?.actions[0]?.listing.status === "REMOVED"
      ) {
        return {
          ok: false,
          status: 409,
          recoveredState: true,
          shouldRefresh: true,
          error:
            "Connection was interrupted, but authoritative audit logs show this listing is now REMOVED.",
        };
      }
    } catch {
      // Ignore recovery failure
    }
    return {
      ok: false,
      status: 0,
      error:
        "Network error before confirmation. Refresh the listing overview before retrying.",
    };
  }

  const payload = await response.json().catch(() => null);
  if (response.ok && payload && typeof payload === "object") {
    return {
      ok: true,
      status: response.status,
      shouldRefresh: true,
      data: payload as AdminListingRemovalResultDTO,
    };
  }

  if (response.status >= 500) {
    try {
      const recovery = await fetchModerationActions({
        listingId,
        actionType: "REMOVE_LISTING",
        page: 1,
        limit: 1,
      });
      if (
        recovery.ok &&
        recovery.data?.actions[0]?.listing.status === "REMOVED"
      ) {
        return {
          ok: false,
          status: 409,
          recoveredState: true,
          shouldRefresh: true,
          error:
            "Server response was interrupted, but authoritative audit logs confirm this listing is now REMOVED.",
        };
      }
    } catch {
      // Fall through
    }
  }

  return {
    ok: false,
    status: response.status,
    shouldRefresh: response.status === 409,
    error: extractErrorMessage(payload, "Unable to remove listing."),
  };
}

export type {
  ListingStatus,
  ListingType,
  ModerationActionDTO,
  ModerationActionType,
  ReportReason,
  ReportStatus,
};

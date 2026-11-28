export type ContactDecisionStatus = "ACCEPTED" | "REJECTED";
export type ContactChannelValue = "WHATSAPP" | "PHONE" | "EMAIL";
export type ContactDecisionInput =
  | { status: "REJECTED" }
  | {
      status: "ACCEPTED";
      disclosure: {
        channel: ContactChannelValue;
        value: string;
        consent: true;
      };
    };
export type ContactDecisionRecoveryOutcome =
  | "CONFIRMED_REQUESTED"
  | "CONFIRMED_OPPOSITE"
  | "STILL_PENDING"
  | "UNAVAILABLE";

export interface ContactDecisionResult {
  ok: boolean;
  status: number;
  error?: string;
  requiresAuth?: boolean;
  shouldRefresh?: boolean;
  resolvedStatus?: "PENDING" | "ACCEPTED" | "REJECTED";
  outcome: ContactDecisionRecoveryOutcome;
}

function safeError(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const error = (payload as Record<string, unknown>).error;
  return typeof error === "string" ? error : null;
}

function requestState(payload: unknown): {
  status?: ContactDecisionResult["resolvedStatus"];
  hasActiveDisclosure: boolean;
} {
  if (!payload || typeof payload !== "object") {
    return { hasActiveDisclosure: false };
  }
  const request = (payload as Record<string, unknown>).contactRequest;
  if (!request || typeof request !== "object") {
    return { hasActiveDisclosure: false };
  }
  const status = (request as Record<string, unknown>).status;
  const disclosure = (request as Record<string, unknown>).contactDisclosure;
  const hasActiveDisclosure =
    Boolean(disclosure) &&
    typeof disclosure === "object" &&
    (disclosure as Record<string, unknown>).status === "AVAILABLE" &&
    (disclosure as Record<string, unknown>).canRevealContact === true;
  return {
    status:
      status === "PENDING" || status === "ACCEPTED" || status === "REJECTED"
        ? status
        : undefined,
    hasActiveDisclosure,
  };
}

export async function recoverContactDecision(
  requestId: string,
  expectedStatus: ContactDecisionStatus
): Promise<ContactDecisionResult> {
  try {
    const response = await fetch(
      `/api/contact-requests/${encodeURIComponent(requestId)}`,
      { cache: "no-store" }
    );
    const payload = await response.json().catch(() => null);
    const state = requestState(payload);
    const resolvedStatus = state.status;
    if (response.ok && resolvedStatus) {
      if (resolvedStatus === "PENDING") {
        return {
          ok: false,
          status: response.status,
          resolvedStatus,
          outcome: "STILL_PENDING",
          error: "The request is still pending. Please try again.",
        };
      }
      if (resolvedStatus !== expectedStatus) {
        const actual = resolvedStatus === "ACCEPTED" ? "accepted" : "declined";
        return {
          ok: false,
          status: response.status,
          resolvedStatus,
          outcome: "CONFIRMED_OPPOSITE",
          shouldRefresh: true,
          error: `This request was already ${actual} before your decision completed.`,
        };
      }
      if (expectedStatus === "ACCEPTED" && !state.hasActiveDisclosure) {
        return {
          ok: false,
          status: response.status,
          resolvedStatus,
          outcome: "UNAVAILABLE",
          shouldRefresh: true,
          error:
            "The request is accepted, but active contact-sharing consent could not be confirmed.",
        };
      }
      return {
        ok: true,
        status: response.status,
        resolvedStatus,
        outcome: "CONFIRMED_REQUESTED",
        shouldRefresh: true,
      };
    }
    return {
      ok: false,
      status: response.status,
      requiresAuth: response.status === 401,
      shouldRefresh: response.status === 404,
      outcome: "UNAVAILABLE",
      error: safeError(payload) || "Unable to confirm the latest request state.",
    };
  } catch {
    return {
      ok: false,
      status: 0,
      outcome: "UNAVAILABLE",
      error: "Unable to confirm the latest request state. Check your connection and refresh.",
    };
  }
}

export async function submitContactDecision(
  requestId: string,
  input: ContactDecisionInput
): Promise<ContactDecisionResult> {
  const status = input.status;
  let response: Response;
  try {
    response = await fetch(
      `/api/contact-requests/${encodeURIComponent(requestId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }
    );
  } catch {
    return recoverContactDecision(requestId, status);
  }

  const payload = await response.json().catch(() => null);
  const state = requestState(payload);
  const resolvedStatus = state.status;
  if (
    response.ok &&
    resolvedStatus === status &&
    (status !== "ACCEPTED" || state.hasActiveDisclosure)
  ) {
    return {
      ok: true,
      status: response.status,
      resolvedStatus,
      outcome: "CONFIRMED_REQUESTED",
      shouldRefresh: true,
    };
  }

  if (response.ok && status === "ACCEPTED" && !state.hasActiveDisclosure) {
    return {
      ok: false,
      status: response.status,
      resolvedStatus,
      outcome: "UNAVAILABLE",
      shouldRefresh: true,
      error:
        "The request was accepted, but active contact-sharing consent was not confirmed.",
    };
  }

  if (response.status === 409) {
    return recoverContactDecision(requestId, status);
  }

  const fallback: Record<number, string> = {
    401: "Your session expired. Please sign in again.",
    403: "Only the listing seller can decide this request.",
    404: "This contact request is no longer available.",
    500: "We could not update this request right now. Please try again.",
  };

  return {
    ok: false,
    status: response.status,
    error: safeError(payload) || fallback[response.status] || "Unable to update contact request.",
    requiresAuth: response.status === 401,
    shouldRefresh: response.status === 404,
    outcome: "UNAVAILABLE",
  };
}

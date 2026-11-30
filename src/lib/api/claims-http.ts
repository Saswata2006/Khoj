import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError } from "@/lib/authorization";
import { NO_STORE_HEADERS, parseJsonBody } from "@/lib/api/listings-http";
import { extractContactRequestClientIp } from "@/lib/api/contact-requests-http";
import { ClaimServiceError, isClaimServiceError } from "@/lib/services/claims";

export { NO_STORE_HEADERS, parseJsonBody, extractContactRequestClientIp };

export function verifyClaimViewer(request: Request, userId: string) {
  const expected = request.headers.get("X-Khoj-Viewer");
  if (expected !== null && expected !== userId) throw new ClaimServiceError("Account changed. Refresh the page.", 403);
}

const OPTIONAL_CLAIM_QUERY_KEYS = new Set(["status", "page", "limit"]);

/**
 * Parses URL query parameters for claim list endpoints while preserving unknown
 * or duplicate keys so `.strict()` Zod schemas fail closed with HTTP 400.
 */
export function claimsSearchParamsToRecord(
  requestUrl: string
): Record<string, string | string[]> {
  const url = new URL(requestUrl);
  const query: Record<string, string | string[]> = {};

  for (const key of new Set(url.searchParams.keys())) {
    const rawValues = url.searchParams.getAll(key);
    const values = OPTIONAL_CLAIM_QUERY_KEYS.has(key)
      ? rawValues.filter((value) => value !== "")
      : rawValues;

    if (values.length === 1) {
      query[key] = values[0];
    } else if (values.length > 1) {
      query[key] = values;
    }
  }

  return query;
}

/**
 * Maps authorization, claim service (including 429 Retry-After), and Zod
 * validation errors into sanitized `Cache-Control: no-store` JSON responses.
 */
export function handleClaimRouteError(
  error: unknown,
  fallbackMessage: string
): NextResponse {
  if (isAuthorizationError(error)) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }

  if (isClaimServiceError(error)) {
    const headers: Record<string, string> = {
      ...NO_STORE_HEADERS,
      ...(error.status === 429 && error.retryAfterSeconds !== undefined
        ? { "Retry-After": String(error.retryAfterSeconds) }
        : {}),
    };
    return NextResponse.json(
      { error: error.message },
      { status: error.status, headers }
    );
  }

  if (error instanceof ZodError) {
    const message =
      error.issues[0]?.message ?? "Invalid ownership claim parameters.";
    return NextResponse.json(
      { error: message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    { error: fallbackMessage },
    { status: 500, headers: NO_STORE_HEADERS }
  );
}

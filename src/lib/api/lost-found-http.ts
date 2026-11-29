import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError } from "@/lib/authorization";
import {
  NO_STORE_HEADERS,
  parseJsonBody,
  readBoundedRequestBytes,
} from "@/lib/api/listings-http";
import { extractContactRequestClientIp } from "@/lib/api/contact-requests-http";
import { isListingServiceError } from "@/lib/services/listings";
import { isLostFoundServiceError } from "@/lib/services/lost-found";
import { ImageValidationError } from "@/lib/validators/image";

export {
  NO_STORE_HEADERS,
  parseJsonBody,
  readBoundedRequestBytes,
  extractContactRequestClientIp,
};

const EMPTY_OPTIONAL_LOST_FOUND_QUERY_KEYS = new Set([
  "q",
  "type",
  "category",
  "location",
  "status",
  "sort",
  "page",
  "limit",
]);

/**
 * Extracts URL query parameters into a record while stripping empty values only
 * for recognized optional Lost & Found filter keys and preserving unsupported
 * or duplicate keys so `.strict()` Zod schemas fail closed with HTTP 400.
 */
export function lostFoundSearchParamsToRecord(
  requestUrl: string
): Record<string, string | string[]> {
  const url = new URL(requestUrl);
  const query: Record<string, string | string[]> = {};

  for (const key of new Set(url.searchParams.keys())) {
    const rawValues = url.searchParams.getAll(key);
    const values = EMPTY_OPTIONAL_LOST_FOUND_QUERY_KEYS.has(key)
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
 * Maps authorization, Lost & Found service (including 429 Retry-After), and Zod
 * errors into sanitized `Cache-Control: no-store` HTTP responses.
 */
export function handleLostFoundRouteError(
  error: unknown,
  fallbackMessage: string
): NextResponse {
  if (isAuthorizationError(error)) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }

  if (isLostFoundServiceError(error)) {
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

  if (isListingServiceError(error)) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }

  if (error instanceof ImageValidationError) {
    return NextResponse.json(
      { error: error.message },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (error instanceof ZodError) {
    const message =
      error.issues[0]?.message ?? "Invalid Lost & Found request parameters.";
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

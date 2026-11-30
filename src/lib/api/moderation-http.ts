import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAuthorizationError } from "@/lib/authorization";
import {
  NO_STORE_HEADERS,
  readBoundedRequestBytes,
} from "@/lib/api/listings-http";
import { extractContactRequestClientIp } from "@/lib/api/contact-requests-http";
import { isModerationServiceError } from "@/lib/services/moderation";
import { isReportServiceError } from "@/lib/services/reports";
import { MAX_REPORT_JSON_BYTES } from "@/lib/validators/moderation";

export { NO_STORE_HEADERS, extractContactRequestClientIp };

const OPTIONAL_MODERATION_QUERY_KEYS = new Set([
  "listingId",
  "reportId",
  "actorId",
  "actionType",
  "q",
  "page",
  "limit",
]);

/**
 * Extracts query parameters for `GET /api/admin/moderation-actions`,
 * stripping empty optional filter keys while preserving unknown/duplicate keys
 * so `.strict()` Zod schemas fail closed with HTTP 400.
 */
export function moderationSearchParamsToRecord(
  requestUrl: string
): Record<string, unknown> {
  const url = new URL(requestUrl);
  const query: Record<string, unknown> = {};

  for (const key of new Set(url.searchParams.keys())) {
    const rawValues = url.searchParams.getAll(key);
    const values = OPTIONAL_MODERATION_QUERY_KEYS.has(key)
      ? rawValues.filter((value) => value !== "")
      : rawValues;

    if (values.length === 1) {
      const value = values[0];
      if (key === "page" || key === "limit") {
        query[key] = /^\d+$/.test(value) ? Number(value) : value;
      } else {
        query[key] = value;
      }
    } else if (values.length > 1) {
      query[key] = values;
    }
  }

  return query;
}

/**
 * Parses a strictly bounded JSON object body (<= 16 KiB) for report and
 * moderation endpoints. Rejects oversized bodies (`413`), malformed JSON (`400`),
 * and non-object payloads (`400`).
 */
export async function parseModerationJsonBody(
  request: Request
): Promise<
  { ok: true; data: Record<string, unknown> } | { ok: false; response: NextResponse }
> {
  const bounded = await readBoundedRequestBytes(
    request,
    MAX_REPORT_JSON_BYTES,
    "Request body exceeds maximum allowed size."
  );
  if (!bounded.ok) {
    return bounded;
  }

  try {
    const rawText =
      bounded.bytes !== null
        ? new TextDecoder("utf-8", { fatal: true }).decode(bounded.bytes)
        : await request.text();

    if (rawText.trim() === "") {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Request body is required." },
          { status: 400, headers: NO_STORE_HEADERS }
        ),
      };
    }

    const parsed: unknown = JSON.parse(rawText);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Request body must be a JSON object." },
          { status: 400, headers: NO_STORE_HEADERS }
        ),
      };
    }

    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400, headers: NO_STORE_HEADERS }
      ),
    };
  }
}

/**
 * Maps authorization, report, moderation, and Zod validation errors into
 * sanitized `Cache-Control: no-store` HTTP responses.
 */
export function handleModerationRouteError(
  error: unknown,
  fallbackMessage: string
): NextResponse {
  if (isAuthorizationError(error)) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }

  if (isReportServiceError(error)) {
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

  if (isModerationServiceError(error)) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }

  if (error instanceof ZodError) {
    const message =
      error.issues[0]?.message ?? "Invalid moderation request parameters.";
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

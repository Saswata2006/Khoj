import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runScheduledCleanup } from "@/lib/services/maintenance";

const MIN_CRON_SECRET_LENGTH = 32;
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function isValidBearerToken(authHeader: string | null, expectedSecret: string): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const presented = authHeader.slice("Bearer ".length);
  if (!presented) {
    return false;
  }
  return timingSafeEqual(sha256(presented), sha256(expectedSecret));
}

/**
 * Authenticated Vercel Cron / operator maintenance endpoint.
 *
 * - Authorizes strictly via `Authorization: Bearer <CRON_SECRET>` using constant-time comparison.
 * - `CRON_SECRET` is a reusable bearer credential, not a cryptographically signed one-time request.
 * - Never trusts sessions, roles, User-Agent, query strings, or proxy headers.
 * - Ignores all client-supplied parameters.
 */
export async function GET(request: Request) {
  const configuredSecret = process.env.CRON_SECRET?.trim() ?? "";
  if (configuredSecret.length < MIN_CRON_SECRET_LENGTH) {
    return NextResponse.json(
      { error: "Scheduled maintenance is unavailable." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  if (!isValidBearerToken(request.headers.get("authorization"), configuredSecret)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const result = await runScheduledCleanup();
    const status =
      result.status === "FAILED"
        ? 500
        : result.status === "PARTIAL"
          ? 207
          : 200;

    return NextResponse.json(result, {
      status,
      headers: NO_STORE_HEADERS,
    });
  } catch {
    return NextResponse.json(
      {
        status: "FAILED",
        error: "Scheduled maintenance failed.",
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

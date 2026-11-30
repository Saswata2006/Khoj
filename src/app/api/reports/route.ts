import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  extractContactRequestClientIp,
  handleModerationRouteError,
  NO_STORE_HEADERS,
  parseModerationJsonBody,
} from "@/lib/api/moderation-http";
import { createListingReport } from "@/lib/services/reports";

/**
 * POST /api/reports
 * Submits a moderation report for a Marketplace or Lost & Found listing
 * owned by another user.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsedBody = await parseModerationJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const clientIp = extractContactRequestClientIp(request);
    const report = await createListingReport(
      user.id,
      parsedBody.data,
      clientIp
    );

    return NextResponse.json(
      { report },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleModerationRouteError(
      error,
      "Unable to submit listing report."
    );
  }
}

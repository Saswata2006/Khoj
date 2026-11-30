import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authorization";
import {
  handleModerationRouteError,
  moderationSearchParamsToRecord,
  NO_STORE_HEADERS,
} from "@/lib/api/moderation-http";
import { listModerationActions } from "@/lib/services/moderation";

/**
 * GET /api/admin/moderation-actions
 * Queries paginated append-only moderation audit history for admins.
 */
export async function GET(request: Request) {
  try {
    await requireAdmin();
    const query = moderationSearchParamsToRecord(request.url);
    const result = await listModerationActions(query);

    return NextResponse.json(result, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return handleModerationRouteError(
      error,
      "Unable to load moderation audit history."
    );
  }
}

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authorization";
import {
  handleModerationRouteError,
  NO_STORE_HEADERS,
  parseModerationJsonBody,
} from "@/lib/api/moderation-http";
import { adminRemoveListing } from "@/lib/services/moderation";

interface AdminListingRemoveRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/listings/[id]/remove
 * Administratively soft-removes a listing (`REMOVED`), revoking active
 * disclosures, resolving pending reports, and recording an immutable audit entry.
 */
export async function POST(
  request: Request,
  context: AdminListingRemoveRouteContext
) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const parsedBody = await parseModerationJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const result = await adminRemoveListing(id, parsedBody.data);

    return NextResponse.json(result, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return handleModerationRouteError(
      error,
      "Unable to remove listing."
    );
  }
}

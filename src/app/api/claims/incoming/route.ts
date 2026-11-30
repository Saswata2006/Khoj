import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  claimsSearchParamsToRecord,
  handleClaimRouteError,
  NO_STORE_HEADERS,
} from "@/lib/api/claims-http";
import { getIncomingClaims } from "@/lib/services/claims";

/**
 * GET /api/claims/incoming
 * Returns paginated ownership claims received by the authenticated found-item reporter.
 */
export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const query = claimsSearchParamsToRecord(request.url);
    const result = await getIncomingClaims(user.id, query);
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleClaimRouteError(error, "Unable to load incoming claims.");
  }
}

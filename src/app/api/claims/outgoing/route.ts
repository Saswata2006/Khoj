import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  claimsSearchParamsToRecord,
  handleClaimRouteError,
  NO_STORE_HEADERS,
} from "@/lib/api/claims-http";
import { getOutgoingClaims } from "@/lib/services/claims";

/**
 * GET /api/claims/outgoing
 * Returns paginated ownership claims submitted by the authenticated claimant.
 */
export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const query = claimsSearchParamsToRecord(request.url);
    const result = await getOutgoingClaims(user.id, query);
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleClaimRouteError(error, "Unable to load your submitted claims.");
  }
}

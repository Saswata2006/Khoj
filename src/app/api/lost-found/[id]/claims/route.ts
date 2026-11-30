import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  extractContactRequestClientIp,
  handleClaimRouteError,
  verifyClaimViewer,
  NO_STORE_HEADERS,
  parseJsonBody,
} from "@/lib/api/claims-http";
import {
  createOwnershipClaim,
  getClaimantClaimForFoundPost,
} from "@/lib/services/claims";

interface LostFoundClaimsRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/lost-found/[id]/claims
 * Returns only the authenticated claimant's own claim for this FOUND post (`null` if none).
 */
export async function GET(
  request: Request,
  context: LostFoundClaimsRouteContext
) {
  try {
    const user = await requireUser();
    verifyClaimViewer(request, user.id);
    const { id } = await context.params;
    const claim = await getClaimantClaimForFoundPost(id, user.id);

    return NextResponse.json(
      { claim },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleClaimRouteError(error, "Unable to load your claim status.");
  }
}

/**
 * POST /api/lost-found/[id]/claims
 * Submits a private ownership claim (`PENDING`) for an active `FOUND` item post.
 */
export async function POST(
  request: Request,
  context: LostFoundClaimsRouteContext
) {
  try {
    const user = await requireUser();
    verifyClaimViewer(request, user.id);
    const { id } = await context.params;

    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const clientIp = extractContactRequestClientIp(request);
    const claim = await createOwnershipClaim(
      id,
      user.id,
      parsedBody.data,
      clientIp
    );

    return NextResponse.json(
      { claim },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleClaimRouteError(
      error,
      "Unable to submit ownership claim."
    );
  }
}

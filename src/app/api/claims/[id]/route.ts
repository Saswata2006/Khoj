import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  handleClaimRouteError,
  verifyClaimViewer,
  NO_STORE_HEADERS,
  parseJsonBody,
} from "@/lib/api/claims-http";
import { decideOwnershipClaim, getClaimById } from "@/lib/services/claims";

interface ClaimDetailRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/claims/[id]
 * Retrieves one ownership claim scoped strictly to its claimant or found-item reporter.
 */
export async function GET(
  request: Request,
  context: ClaimDetailRouteContext
) {
  try {
    const user = await requireUser();
    verifyClaimViewer(request, user.id);
    const { id } = await context.params;
    const claim = await getClaimById(id, user.id);

    return NextResponse.json(
      { claim },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleClaimRouteError(error, "Unable to load ownership claim.");
  }
}

/**
 * PATCH /api/claims/[id]
 * Transitions a `PENDING` ownership claim to `APPROVED` or `REJECTED` strictly
 * by the authenticated found-item reporter on an active `FOUND` post.
 */
export async function PATCH(
  request: Request,
  context: ClaimDetailRouteContext
) {
  try {
    const user = await requireUser();
    verifyClaimViewer(request, user.id);
    const { id } = await context.params;

    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const claim = await decideOwnershipClaim(id, user.id, parsedBody.data);
    return NextResponse.json(
      { claim },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleClaimRouteError(error, "Unable to decide ownership claim.");
  }
}

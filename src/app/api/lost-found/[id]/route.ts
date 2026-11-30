import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  handleLostFoundRouteError,
  NO_STORE_HEADERS,
  parseJsonBody,
} from "@/lib/api/lost-found-http";
import {
  getPublicLostFoundPostById,
  removeOwnedLostFoundPost,
  updateOwnedLostFoundPost,
} from "@/lib/services/lost-found";

interface LostFoundRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/lost-found/[id]
 * Returns public details for a `LOST` or `FOUND` post (`ACTIVE` or `RESOLVED`).
 * Returns `404` for `REMOVED` posts, `SALE` listings, or unknown identifiers.
 */
export async function GET(_request: Request, context: LostFoundRouteContext) {
  try {
    const { id } = await context.params;
    const post = await getPublicLostFoundPostById(id);

    if (!post) {
      return NextResponse.json(
        { error: "Lost & Found post not found." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { post },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleLostFoundRouteError(
      error,
      "Unable to load Lost & Found post."
    );
  }
}

/**
 * PATCH /api/lost-found/[id]
 * Updates an owned `ACTIVE` Lost & Found post or transitions it to `RESOLVED`.
 */
export async function PATCH(request: Request, context: LostFoundRouteContext) {
  try {
    const user = await requireUser();
    const { id } = await context.params;

    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const post = await updateOwnedLostFoundPost(id, user.id, parsedBody.data);
    return NextResponse.json(
      { post },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleLostFoundRouteError(
      error,
      "Unable to update Lost & Found post."
    );
  }
}

/**
 * DELETE /api/lost-found/[id]
 * Soft-removes an owned Lost & Found post by transitioning `status` to `"REMOVED"`.
 */
export async function DELETE(
  _request: Request,
  context: LostFoundRouteContext
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;

    const post = await removeOwnedLostFoundPost(id, user.id);
    return NextResponse.json(
      { post },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleLostFoundRouteError(
      error,
      "Unable to remove Lost & Found post."
    );
  }
}

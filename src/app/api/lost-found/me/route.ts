import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  handleLostFoundRouteError,
  lostFoundSearchParamsToRecord,
  NO_STORE_HEADERS,
} from "@/lib/api/lost-found-http";
import { getUserLostFoundPosts } from "@/lib/services/lost-found";

/**
 * GET /api/lost-found/me
 * Returns paginated `LOST` and `FOUND` posts created by the authenticated user.
 */
export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const query = lostFoundSearchParamsToRecord(request.url);
    const result = await getUserLostFoundPosts(user.id, query);
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleLostFoundRouteError(
      error,
      "Unable to load your Lost & Found posts."
    );
  }
}

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  extractContactRequestClientIp,
  handleLostFoundRouteError,
  lostFoundSearchParamsToRecord,
  NO_STORE_HEADERS,
  parseJsonBody,
} from "@/lib/api/lost-found-http";
import {
  createLostFoundPost,
  getPublicLostFoundPosts,
} from "@/lib/services/lost-found";

/**
 * GET /api/lost-found
 * Returns paginated public Lost & Found posts (`type` in `["LOST", "FOUND"]`,
 * `status` defaulting to `"ACTIVE"`, excluding `"REMOVED"` and `"SALE"` listings).
 */
export async function GET(request: Request) {
  try {
    const query = lostFoundSearchParamsToRecord(request.url);
    const result = await getPublicLostFoundPosts(query);
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleLostFoundRouteError(
      error,
      "Unable to load Lost & Found posts."
    );
  }
}

/**
 * POST /api/lost-found
 * Creates a new `LOST` or `FOUND` post (`price: null`, `status: "ACTIVE"`)
 * owned strictly by the authenticated user.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const clientIp = extractContactRequestClientIp(request);
    const post = await createLostFoundPost(user.id, parsedBody.data, clientIp);
    return NextResponse.json(
      { post },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleLostFoundRouteError(
      error,
      "Unable to create Lost & Found post."
    );
  }
}

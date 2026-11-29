import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  handleContactRequestRouteError,
  NO_STORE_HEADERS,
} from "@/lib/api/contact-requests-http";
import { getUserNotifications } from "@/lib/services/notifications";
import { notificationSearchParamsToRecord } from "@/lib/validators/notification";

/**
 * GET /api/notifications
 * Returns a privacy-safe derived activity feed and pending incoming request
 * count scoped strictly to the authenticated user. Never cached.
 */
export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const query = notificationSearchParamsToRecord(request.url);
    const result = await getUserNotifications(user.id, query);
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleContactRequestRouteError(
      error,
      "Unable to load notifications."
    );
  }
}

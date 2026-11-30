import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authorization";
import {
  handleModerationRouteError,
  NO_STORE_HEADERS,
  parseModerationJsonBody,
} from "@/lib/api/moderation-http";
import {
  decideAdminReport,
  getAdminReportDetail,
} from "@/lib/services/moderation";

interface AdminReportRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/admin/reports/[id]
 * Retrieves privacy-minimal admin report details including description and
 * listing moderation audit history.
 */
export async function GET(
  _request: Request,
  context: AdminReportRouteContext
) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const detail = await getAdminReportDetail(id);

    return NextResponse.json(detail, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return handleModerationRouteError(
      error,
      "Unable to load report details."
    );
  }
}

/**
 * PATCH /api/admin/reports/[id]
 * Decides a pending report (`DISMISS`, `RESOLVE_NO_REMOVAL`, or `REMOVE_LISTING`).
 */
export async function PATCH(
  request: Request,
  context: AdminReportRouteContext
) {
  try {
    await requireAdmin();
    const { id } = await context.params;
    const parsedBody = await parseModerationJsonBody(request);
    if (!parsedBody.ok) {
      return parsedBody.response;
    }

    const result = await decideAdminReport(id, parsedBody.data);

    return NextResponse.json(result, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return handleModerationRouteError(
      error,
      "Unable to complete report moderation."
    );
  }
}

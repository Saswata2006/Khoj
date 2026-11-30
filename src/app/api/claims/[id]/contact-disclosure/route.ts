import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  handleClaimRouteError,
  NO_STORE_HEADERS,
  parseJsonBody,
  verifyClaimViewer,
} from "@/lib/api/claims-http";
import {
  createClaimDisclosure,
  getClaimDisclosureMetadata,
  revealClaimDisclosure,
  revokeClaimDisclosure,
} from "@/lib/services/claim-disclosures";
import { ClaimServiceError } from "@/lib/services/claims";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET defaults to intentional plaintext reveal. `?mode=metadata` is the safe,
 * non-decrypting status check used during initial UI rendering and recovery.
 */
export async function GET(request: Request, context: RouteContext) {
  try {
    const user = await requireUser();
    verifyClaimViewer(request, user.id);
    const { id } = await context.params;
    const url = new URL(request.url);
    const keys = [...new Set(url.searchParams.keys())];
    if (keys.some((key) => key !== "mode") || url.searchParams.getAll("mode").length > 1) {
      throw new ClaimServiceError("Invalid recovery contact query.", 400);
    }
    const mode = url.searchParams.get("mode");
    if (mode !== null && mode !== "metadata") {
      throw new ClaimServiceError("Invalid recovery contact query.", 400);
    }
    const contactDisclosure =
      mode === "metadata"
        ? await getClaimDisclosureMetadata(id, user.id)
        : await revealClaimDisclosure(id, user.id);
    return NextResponse.json(
      { contactDisclosure },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return handleClaimRouteError(
      error,
      "Unable to retrieve recovery contact information.",
    );
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await requireUser();
    verifyClaimViewer(request, user.id);
    const body = await parseJsonBody(request);
    if (!body.ok) return body.response;
    const { id } = await context.params;
    const contactDisclosure = await createClaimDisclosure(id, user.id, body.data);
    return NextResponse.json(
      { contactDisclosure },
      { status: 201, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return handleClaimRouteError(error, "Unable to share recovery contact information.");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const user = await requireUser();
    verifyClaimViewer(request, user.id);
    const { id } = await context.params;
    const contactDisclosure = await revokeClaimDisclosure(id, user.id);
    return NextResponse.json(
      { contactDisclosure },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return handleClaimRouteError(error, "Unable to revoke recovery contact access.");
  }
}

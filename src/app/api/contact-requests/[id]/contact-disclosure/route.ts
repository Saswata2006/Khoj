import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  getActiveContactDisclosure,
  revokeContactDisclosure,
} from "@/lib/services/contact-requests";
import {
  handleContactRequestRouteError,
  NO_STORE_HEADERS,
} from "@/lib/api/contact-requests-http";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Plaintext is returned only here and only to an authorized participant. */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const contactDisclosure = await getActiveContactDisclosure(id, user.id);
    return NextResponse.json(
      { contactDisclosure },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleContactRequestRouteError(
      error,
      "Unable to retrieve contact information."
    );
  }
}

/** Seller-only terminal revocation; encrypted payload bytes are erased. */
export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const contactDisclosure = await revokeContactDisclosure(id, user.id);
    return NextResponse.json(
      { contactDisclosure },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleContactRequestRouteError(
      error,
      "Unable to revoke contact access."
    );
  }
}

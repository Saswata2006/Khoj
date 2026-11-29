import { NextResponse } from "next/server";
import { requireUser } from "@/lib/authorization";
import {
  handleLostFoundRouteError,
  NO_STORE_HEADERS,
} from "@/lib/api/lost-found-http";
import { deleteImageFromOwnedLostFoundPost } from "@/lib/services/listing-images";

interface LostFoundImageItemRouteContext {
  params: Promise<{ id: string; imageId: string }>;
}

/**
 * DELETE /api/lost-found/[id]/images/[imageId]
 * Removes an image from an owned ACTIVE LOST or FOUND post and deletes
 * the remote Cloudinary asset. Prevents cross-post image deletion.
 */
export async function DELETE(
  _request: Request,
  context: LostFoundImageItemRouteContext
) {
  try {
    const user = await requireUser();
    const { id, imageId } = await context.params;

    const deleted = await deleteImageFromOwnedLostFoundPost(id, imageId, user.id);
    return NextResponse.json(
      {
        deleted: true,
        imageId: deleted.id,
        ...(deleted.remoteCleanupPending
          ? {
              remoteCleanupPending: true,
              notice:
                "Photo removed from your post. Remote asset cleanup could not be confirmed immediately and is flagged for reconciliation.",
            }
          : {}),
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return handleLostFoundRouteError(
      error,
      "Unable to delete Lost & Found post image."
    );
  }
}

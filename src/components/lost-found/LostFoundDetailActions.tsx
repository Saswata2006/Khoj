import { ClaimSubmission } from "@/components/claims/ClaimSubmission";
import Link from "next/link";
import {
  CheckCircle2,
  Edit3,
  HandHelping,
  LayoutList,
  LogIn,
} from "lucide-react";
import {
  buildLostFoundLoginHref,
  type LostFoundTypeValue,
} from "@/lib/lost-found-ui";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface LostFoundDetailActionsProps {
  postId: string;
  type: LostFoundTypeValue;
  status: "ACTIVE" | "RESOLVED" | "REMOVED" | "SOLD";
  isOwner: boolean;
  isAuthenticated: boolean;
  viewerId?: string;
}

export function LostFoundDetailActions({
  postId,
  type,
  status,
  isOwner,
  isAuthenticated,
  viewerId,
}: LostFoundDetailActionsProps) {
  const loginHref = buildLostFoundLoginHref(`/lost-found/${postId}`);

  if (isOwner) {
    return (
      <div className="space-y-3 rounded-xl border border-[#27272A] bg-[#141418] p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#FAFAFA]">
            Owner Controls
          </span>
          <Badge variant={status === "ACTIVE" ? "accent" : "outline"}>
            {status === "RESOLVED" ? "Resolved" : "Active"}
          </Badge>
        </div>

        <p className="text-xs leading-relaxed text-[#A1A1AA]">
          {status === "ACTIVE"
            ? "Edit details, update photos, or mark the post resolved once the item has been recovered or returned."
            : "This post is marked resolved. Resolved posts cannot be edited, though you can review or remove them from My Lost & Found."}
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          {status === "ACTIVE" && (
            <Link
              href={`/lost-found/${postId}/edit`}
              className={cn(
                buttonVariants({ variant: "accent", size: "sm" }),
                "flex-1 inline-flex items-center justify-center gap-1.5"
              )}
            >
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Edit Post</span>
            </Link>
          )}
          <Link
            href="/dashboard/lost-found"
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "flex-1 inline-flex items-center justify-center gap-1.5"
            )}
          >
            <LayoutList className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Manage in Dashboard</span>
          </Link>
        </div>
      </div>
    );
  }

  if (type === "FOUND" && isAuthenticated && viewerId) {
    return <ClaimSubmission key={viewerId + postId} viewerId={viewerId} postId={postId} active={status === "ACTIVE"} />;
  }

  if (status !== "ACTIVE") {
    return (
      <div className="space-y-2 rounded-xl border border-[#27272A] bg-[#141418] p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
          <CheckCircle2 className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
          <span>Post Marked Resolved</span>
        </div>
        <p className="text-xs leading-relaxed text-[#A1A1AA]">
          The poster marked this item as recovered or returned. New ownership
          claims and finder handoff actions are closed.
        </p>
      </div>
    );
  }

  if (type === "FOUND") {
    return <Link className={buttonVariants({ variant: "accent" })} href={loginHref}>Sign in to claim this item</Link>;
  }

  return (
    <div className="space-y-3 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/8 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#FAFAFA]">
          <HandHelping className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />
          <span>Found This Item?</span>
        </span>

      </div>

      <p className="text-xs leading-relaxed text-[#A1A1AA]">
        Ownership claims are available on found-item posts. Keep private contact details off the public board.
      </p>

      {!isAuthenticated && (
        <Link
          href={loginHref}
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "w-full inline-flex items-center justify-center gap-1.5"
          )}
        >
          <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sign in to Khoj</span>
        </Link>
      )}
    </div>
  );
}

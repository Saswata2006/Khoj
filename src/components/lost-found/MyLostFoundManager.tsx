"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Edit3,
  ExternalLink,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import {
  buildDashboardLostFoundHref,
  getCategoryLabel,
  getLostFoundStatusMeta,
  getLostFoundTypeMeta,
  removeLostFoundPostRequest,
  resolveLostFoundPostRequest,
  type CloudinaryDeliveryPolicy,
  type DashboardLostFoundState,
  type LostFoundPaginationMeta,
  type LostFoundPostClientDTO,
  type LostFoundStatusValue,
  type LostFoundTypeValue,
} from "@/lib/lost-found-ui";
import { cn, formatDate } from "@/lib/utils";
import { MarketplaceImage } from "@/components/marketplace/MarketplaceImage";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export interface MyLostFoundManagerProps {
  initialPosts: LostFoundPostClientDTO[];
  initialPagination: LostFoundPaginationMeta;
  state: DashboardLostFoundState;
  initialError?: string | null;
  deliveryPolicy?: CloudinaryDeliveryPolicy;
}

type PendingConfirmation =
  | { action: "resolve"; postId: string; title: string }
  | { action: "remove"; postId: string; title: string };

const TYPE_FILTERS: Array<{
  label: string;
  value: LostFoundTypeValue | undefined;
}> = [
  { label: "All Posts", value: undefined },
  { label: "Lost", value: "LOST" },
  { label: "Found", value: "FOUND" },
];

const STATUS_FILTERS: Array<{
  label: string;
  value: LostFoundStatusValue | undefined;
}> = [
  { label: "All", value: undefined },
  { label: "Active", value: "ACTIVE" },
  { label: "Resolved", value: "RESOLVED" },
  { label: "Removed", value: "REMOVED" },
];

export function MyLostFoundManager({
  initialPosts,
  initialPagination,
  state,
  initialError = null,
  deliveryPolicy,
}: MyLostFoundManagerProps) {
  const router = useRouter();
  const [posts, setPosts] = useState<LostFoundPostClientDTO[]>(initialPosts);
  const [pendingAction, setPendingAction] =
    useState<PendingConfirmation | null>(null);
  const [mutatingPostId, setMutatingPostId] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [mutationSuccess, setMutationSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingAction) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !mutatingPostId) {
        setPendingAction(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingAction, mutatingPostId]);

  const handleConfirm = async () => {
    if (!pendingAction || mutatingPostId) return;

    const current = pendingAction;
    setMutatingPostId(current.postId);
    setMutationError(null);
    setMutationSuccess(null);

    const res =
      current.action === "resolve"
        ? await resolveLostFoundPostRequest(current.postId)
        : await removeLostFoundPostRequest(current.postId);

    setMutatingPostId(null);

    if (!res.ok) {
      setMutationError(
        res.error ?? "Unable to update Lost & Found post right now."
      );
      setPendingAction(null);
      return;
    }

    const nextStatus: LostFoundStatusValue =
      current.action === "resolve" ? "RESOLVED" : "REMOVED";
    setPosts((prev) =>
      prev
        .map((item) =>
          item.id === current.postId ? { ...item, status: nextStatus } : item
        )
        .filter((item) => (!state.status ? true : item.status === state.status))
    );

    setMutationSuccess(
      current.action === "resolve"
        ? `"${current.title}" was marked resolved (recovered or returned).`
        : `"${current.title}" was removed from public discovery.`
    );
    setPendingAction(null);
    router.refresh();
  };

  return (
    <div className="space-y-5">
      {/* Type & Status Filter Controls */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#27272A] bg-[#111113] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Filter your posts by Lost or Found type"
          className="inline-flex rounded-xl bg-[#09090B] p-1 gap-1"
        >
          {TYPE_FILTERS.map((tab) => {
            const selected = state.type === tab.value;
            return (
              <Link
                key={tab.label}
                role="tab"
                aria-selected={selected}
                href={buildDashboardLostFoundHref(state, {
                  type: tab.value,
                  page: 1,
                })}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                  selected
                    ? "border-[#10B981]/30 bg-[#10B981]/12 text-[#34D399]"
                    : "border-transparent text-[#A1A1AA] hover:text-[#FAFAFA]"
                )}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>

        <nav
          aria-label="Filter your posts by status"
          className="flex flex-wrap gap-1.5"
        >
          {STATUS_FILTERS.map((filter) => {
            const selected = state.status === filter.value;
            return (
              <Link
                key={filter.label}
                href={buildDashboardLostFoundHref(state, {
                  status: filter.value,
                  page: 1,
                })}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                  selected
                    ? "border-[#3F3F46] bg-[#27272A] text-[#FAFAFA]"
                    : "border-[#27272A] text-[#A1A1AA] hover:border-[#3F3F46] hover:text-[#FAFAFA]"
                )}
              >
                {filter.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {mutationSuccess && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-[#10B981]/30 bg-[#10B981]/10 px-4 py-3 text-xs text-[#34D399]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{mutationSuccess}</span>
        </div>
      )}

      {mutationError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{mutationError}</span>
        </div>
      )}

      {initialError ? (
        <div
          role="alert"
          className="rounded-2xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-6 text-center"
        >
          <AlertCircle className="mx-auto h-6 w-6 text-[#FCA5A5]" />
          <h2 className="mt-2 font-semibold text-[#FAFAFA]">
            Lost &amp; Found posts unavailable
          </h2>
          <p className="mt-1 text-sm text-[#FCA5A5]">{initialError}</p>
        </div>
      ) : posts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#3F3F46] bg-[#111113] px-6 py-12 text-center">
          <Compass className="mx-auto h-7 w-7 text-[#71717A]" aria-hidden="true" />
          <h2 className="mt-3 font-semibold text-[#FAFAFA]">
            No Lost &amp; Found posts found
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#A1A1AA]">
            Report a misplaced or found belonging to coordinate recovery with
            your community.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link
              href="/lost-found/create?type=LOST"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Plus className="h-3.5 w-3.5 text-[#FBBF24]" />
              <span>Report Lost Item</span>
            </Link>
            <Link
              href="/lost-found/create?type=FOUND"
              className={buttonVariants({ variant: "accent", size: "sm" })}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Report Found Item</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {posts.map((post) => {
            const typeMeta = getLostFoundTypeMeta(post.type);
            const statusMeta = getLostFoundStatusMeta(post.status);
            const isActive = post.status === "ACTIVE";
            const isRemoved = post.status === "REMOVED";
            const isMutating = mutatingPostId === post.id;

            return (
              <Card
                key={post.id}
                className="overflow-hidden border-[#27272A] bg-[#111113] surface-specular"
              >
                <CardContent className="grid gap-4 p-4 sm:grid-cols-[120px_minmax(0,1fr)] sm:p-5">
                  <div className="relative aspect-4/3 overflow-hidden rounded-xl border border-[#27272A] bg-[#141417]">
                    <MarketplaceImage
                      src={post.images[0]?.imageUrl ?? null}
                      alt={`Photo of ${post.title}`}
                      sizes="120px"
                      placeholderLabel="No photo"
                      deliveryPolicy={deliveryPolicy}
                    />
                  </div>

                  <div className="flex flex-col justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={typeMeta.badgeVariant}>
                          {typeMeta.shortLabel}
                        </Badge>
                        <Badge variant={statusMeta.variant}>
                          {statusMeta.label}
                        </Badge>
                        <span className="font-mono text-[10px] text-[#71717A]">
                          {getCategoryLabel(post.category)}
                        </span>
                      </div>
                      <h2 className="font-heading text-base font-semibold text-[#FAFAFA]">
                        {post.title}
                      </h2>
                      <p className="text-xs text-[#A1A1AA]">
                        {post.location} · Posted {formatDate(post.createdAt)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-[#27272A] pt-3">
                      {!isRemoved && (
                        <Link
                          href={`/lost-found/${post.id}`}
                          className={cn(
                            buttonVariants({ variant: "outline", size: "xs" }),
                            "inline-flex items-center gap-1"
                          )}
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>View Post</span>
                        </Link>
                      )}
                      {isActive && (
                        <>
                          <Link
                            href={`/lost-found/${post.id}/edit`}
                            className={cn(
                              buttonVariants({ variant: "outline", size: "xs" }),
                              "inline-flex items-center gap-1"
                            )}
                          >
                            <Edit3 className="h-3 w-3" />
                            <span>Edit</span>
                          </Link>
                          <Button
                            type="button"
                            variant="accent"
                            size="xs"
                            disabled={isMutating}
                            onClick={() =>
                              setPendingAction({
                                action: "resolve",
                                postId: post.id,
                                title: post.title,
                              })
                            }
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Mark as Resolved</span>
                          </Button>
                        </>
                      )}
                      {!isRemoved && (
                        <Button
                          type="button"
                          variant="destructive"
                          size="xs"
                          disabled={isMutating}
                          onClick={() =>
                            setPendingAction({
                              action: "remove",
                              postId: post.id,
                              title: post.title,
                            })
                          }
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Remove Post</span>
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {initialPagination.totalPages > 1 && !initialError && (
        <nav
          aria-label="My Lost & Found pagination"
          className="flex items-center justify-between rounded-2xl border border-[#27272A] bg-[#111113] p-3"
        >
          <Link
            href={buildDashboardLostFoundHref(state, {
              page: Math.max(1, initialPagination.page - 1),
            })}
            aria-disabled={!initialPagination.hasPreviousPage}
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              !initialPagination.hasPreviousPage &&
                "pointer-events-none opacity-40"
            )}
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Previous</span>
          </Link>
          <span className="font-mono text-xs text-[#A1A1AA]">
            Page {initialPagination.page} of {initialPagination.totalPages}
          </span>
          <Link
            href={buildDashboardLostFoundHref(state, {
              page: Math.min(
                initialPagination.totalPages,
                initialPagination.page + 1
              ),
            })}
            aria-disabled={!initialPagination.hasNextPage}
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              !initialPagination.hasNextPage && "pointer-events-none opacity-40"
            )}
          >
            <span>Next</span>
            <ChevronRight className="h-4 w-4" />
          </Link>
        </nav>
      )}

      {/* Confirmation Dialog */}
      {pendingAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lf-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !mutatingPostId) {
              setPendingAction(null);
            }
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[#27272A] bg-[#141418] p-6 shadow-2xl surface-specular space-y-4">
            <h2
              id="lf-confirm-title"
              className="font-heading text-lg font-semibold text-[#FAFAFA]"
            >
              {pendingAction.action === "resolve"
                ? "Mark post as resolved?"
                : "Remove this Lost & Found post?"}
            </h2>
            <p className="text-sm leading-relaxed text-[#A1A1AA]">
              {pendingAction.action === "resolve"
                ? `"${pendingAction.title}" will be marked as resolved, indicating the item has been recovered or returned. This status does not assert automatic ownership verification and blocks further edits.`
                : `"${pendingAction.title}" will be removed from public Lost & Found discovery immediately and cannot be restored from this page.`}
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(mutatingPostId)}
                onClick={() => setPendingAction(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={
                  pendingAction.action === "resolve" ? "accent" : "destructive"
                }
                size="sm"
                disabled={Boolean(mutatingPostId)}
                onClick={() => void handleConfirm()}
              >
                {mutatingPostId ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Working...</span>
                  </>
                ) : pendingAction.action === "resolve" ? (
                  "Confirm Resolved"
                ) : (
                  "Confirm Removal"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

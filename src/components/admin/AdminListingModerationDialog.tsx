"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { formatAdminDate } from "@/lib/admin-ui";
import {
  fetchModerationActions,
  submitAdminRemoveListing,
  type ModerationActionDTO,
} from "@/lib/moderation-ui";
import {
  MAX_MODERATION_REASON_LENGTH,
  MIN_MODERATION_REASON_LENGTH,
  MODERATION_ACTION_LABELS,
} from "@/lib/validators/moderation";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

export interface AdminListingModerationDialogProps {
  listing: {
    id: string;
    title: string;
    type: "SALE" | "LOST" | "FOUND";
    status: "ACTIVE" | "SOLD" | "RESOLVED" | "REMOVED";
    owner: { id: string; name: string };
  };
}

const AUDIT_PAGE_SIZE = 5;

export function AdminListingModerationDialog({
  listing,
}: AdminListingModerationDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actions, setActions] = useState<ModerationActionDTO[]>([]);
  const [pagination, setPagination] = useState({
    page: 1,
    totalPages: 0,
    total: 0,
    hasPreviousPage: false,
    hasNextPage: false,
  });
  const [reason, setReason] = useState("");
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [removedLocally, setRemovedLocally] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);

  const loadAuditHistory = useCallback(
    async (targetPage: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setLoadError(null);

      try {
        const result = await fetchModerationActions(
          {
            listingId: listing.id,
            page: targetPage,
            limit: AUDIT_PAGE_SIZE,
          },
          controller.signal
        );
        if (controller.signal.aborted) return;

        if (result.ok && result.data) {
          setActions(result.data.actions);
          setPagination({
            page: result.data.pagination.page,
            totalPages: result.data.pagination.totalPages,
            total: result.data.pagination.total,
            hasPreviousPage: result.data.pagination.hasPreviousPage,
            hasNextPage: result.data.pagination.hasNextPage,
          });
        } else {
          setLoadError(
            result.error ?? "Unable to load moderation audit history."
          );
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setLoadError("Unable to load moderation audit history.");
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [listing.id]
  );

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    fetchModerationActions(
      {
        listingId: listing.id,
        page,
        limit: AUDIT_PAGE_SIZE,
      },
      controller.signal
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok && result.data) {
          setActions(result.data.actions);
          setPagination({
            page: result.data.pagination.page,
            totalPages: result.data.pagination.totalPages,
            total: result.data.pagination.total,
            hasPreviousPage: result.data.pagination.hasPreviousPage,
            hasNextPage: result.data.pagination.hasNextPage,
          });
          setLoadError(null);
        } else {
          setLoadError(
            result.error ?? "Unable to load moderation audit history."
          );
        }
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setLoadError("Unable to load moderation audit history.");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [open, page, listing.id]);

  const localStatus = removedLocally ? "REMOVED" : listing.status;
  const trimmedReason = reason.trim();
  const reasonTooShort = trimmedReason.length < MIN_MODERATION_REASON_LENGTH;
  const reasonTooLong = trimmedReason.length > MAX_MODERATION_REASON_LENGTH;
  const isRemoved = localStatus === "REMOVED";

  async function handleRemove(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || submitting || isRemoved) return;

    if (reasonTooShort || reasonTooLong) {
      setMutationError(
        `Moderation reason must be ${MIN_MODERATION_REASON_LENGTH}–${MAX_MODERATION_REASON_LENGTH} characters.`
      );
      return;
    }
    if (!confirmRemoval) {
      setMutationError(
        "Please check the confirmation box before removing this listing."
      );
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setMutationError(null);
    setSuccessMessage(null);

    try {
      const result = await submitAdminRemoveListing(listing.id, {
        reason: trimmedReason,
        confirmRemoval: true,
      });

      if (result.ok && result.data) {
        setRemovedLocally(true);
        setReason("");
        setConfirmRemoval(false);
        setSuccessMessage(
          `Listing removed and ${result.data.resolvedPendingReportsCount} pending report(s) marked reviewed.`
        );
        setPage(1);
        await loadAuditHistory(1);
        router.refresh();
        return;
      }

      setMutationError(result.error ?? "Unable to remove listing.");
      if (result.shouldRefresh) {
        await loadAuditHistory(1);
        router.refresh();
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant={isRemoved ? "outline" : "destructive"}
        size="xs"
        onClick={() => {
          setMutationError(null);
          setSuccessMessage(null);
          setLoadError(null);
          setLoading(true);
          setConfirmRemoval(false);
          setPage(1);
          setOpen(true);
        }}
        className="gap-1"
      >
        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{isRemoved ? "Audit" : "Moderate"}</span>
      </Button>

      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!submitting) {
            setOpen(nextOpen);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
              <span>Listing Moderation &amp; Audit History</span>
            </DialogTitle>
            <DialogDescription>
              &ldquo;{listing.title}&rdquo; ({listing.type}) · Owner:{" "}
              {listing.owner.name}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 px-5 py-4 text-sm">
            <div className="flex items-center justify-between rounded-xl border border-[#27272A] bg-[#111113] px-4 py-3">
              <span className="text-xs text-[#A1A1AA]">Current status</span>
              <Badge
                variant={
                  localStatus === "REMOVED"
                    ? "destructive"
                    : localStatus === "ACTIVE"
                      ? "accent"
                      : "secondary"
                }
              >
                {localStatus}
              </Badge>
            </div>

            {successMessage && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl border border-[#10B981]/35 bg-[#10B981]/10 p-3 text-xs text-[#34D399]"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{successMessage}</span>
              </div>
            )}

            {!isRemoved && (
              <form
                onSubmit={handleRemove}
                className="space-y-3 rounded-xl border border-[#EF4444]/30 bg-[#111113] p-4"
              >
                <div className="flex items-start gap-2 text-xs text-[#FCA5A5]">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]"
                    aria-hidden="true"
                  />
                  <p>
                    Administrative soft removal hides this listing publicly,
                    permanently revokes and erases active contact/recovery
                    disclosures, closes pending reports on this listing, and
                    records an immutable audit entry.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`remove-reason-${listing.id}`}
                      className="block text-xs font-medium text-[#FAFAFA]"
                    >
                      Mandatory moderation reason
                    </label>
                    <span className="font-mono text-[11px] text-[#71717A]">
                      {reason.length}/{MAX_MODERATION_REASON_LENGTH}
                    </span>
                  </div>
                  <textarea
                    id={`remove-reason-${listing.id}`}
                    value={reason}
                    disabled={submitting}
                    maxLength={MAX_MODERATION_REASON_LENGTH}
                    rows={3}
                    onChange={(event) => {
                      setReason(event.target.value);
                      if (mutationError) setMutationError(null);
                    }}
                    placeholder="Record internal policy rationale (10–500 chars)..."
                    className="w-full rounded-lg border border-[#27272A] bg-[#18181B] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] outline-none focus:border-[#10B981] focus:ring-3 focus:ring-[#10B981]/25"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-[#FAFAFA]">
                  <input
                    type="checkbox"
                    checked={confirmRemoval}
                    disabled={submitting}
                    onChange={(event) => setConfirmRemoval(event.target.checked)}
                    className="h-4 w-4 accent-[#EF4444]"
                  />
                  <span>
                    I confirm this listing violates policy and should be removed.
                  </span>
                </label>

                {mutationError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-[#EF4444]/35 bg-[#EF4444]/10 p-2.5 text-xs text-[#FCA5A5]"
                  >
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{mutationError}</span>
                  </div>
                )}

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="destructive"
                    size="sm"
                    disabled={
                      submitting ||
                      reasonTooShort ||
                      reasonTooLong ||
                      !confirmRemoval
                    }
                    className="gap-1.5"
                  >
                    {submitting ? (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {submitting ? "Removing..." : "Remove Listing"}
                    </span>
                  </Button>
                </div>
              </form>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
                  Audit History ({pagination.total})
                </h3>
              </div>

              {loading ? (
                <div className="space-y-2">
                  <Skeleton className="h-14 w-full rounded-xl" />
                  <Skeleton className="h-14 w-full rounded-xl" />
                </div>
              ) : loadError ? (
                <div
                  role="alert"
                  className="space-y-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]"
                >
                  <p>{loadError}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => loadAuditHistory(page)}
                  >
                    Retry
                  </Button>
                </div>
              ) : actions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#27272A] p-3 text-xs text-[#71717A]">
                  No moderation actions recorded for this listing.
                </p>
              ) : (
                <>
                  <ul className="space-y-2">
                    {actions.map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded-xl border border-[#27272A] bg-[#111113] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[#FAFAFA]">
                            {MODERATION_ACTION_LABELS[entry.actionType]}
                          </span>
                          <span className="text-[11px] text-[#71717A]">
                            {formatAdminDate(entry.createdAt)} · {entry.actor.name}
                          </span>
                        </div>
                        <p className="mt-1 text-[#A1A1AA]">{entry.reason}</p>
                      </li>
                    ))}
                  </ul>

                  {pagination.totalPages > 1 && (
                    <div className="flex items-center justify-between pt-1 text-xs">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={!pagination.hasPreviousPage}
                        onClick={() => {
                          setLoading(true);
                          setPage((p) => Math.max(1, p - 1));
                        }}
                      >
                        Previous
                      </Button>
                      <span className="font-mono text-[11px] text-[#71717A]">
                        Page {pagination.page} of {pagination.totalPages}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={!pagination.hasNextPage}
                        onClick={() => {
                          setLoading(true);
                          setPage((p) => p + 1);
                        }}
                      >
                        Next
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <DialogFooter>
            <DialogClose
              disabled={submitting}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Close
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

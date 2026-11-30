"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Loader2,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { formatAdminDate } from "@/lib/admin-ui";
import {
  fetchAdminReportDetail,
  submitAdminReportDecision,
} from "@/lib/moderation-ui";
import type { AdminReportDetailDTO } from "@/lib/services/moderation";
import {
  getReportReasonLabel,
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

export interface AdminReportReviewDialogProps {
  reportId: string;
  status: "PENDING" | "REVIEWED" | "DISMISSED";
}

export function AdminReportReviewDialog({
  reportId,
  status,
}: AdminReportReviewDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminReportDetailDTO | null>(null);
  const [reason, setReason] = useState("");
  const [selectedAction, setSelectedAction] = useState<
    "DISMISS" | "RESOLVE_NO_REMOVAL" | "REMOVE_LISTING"
  >("DISMISS");
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);

  const loadDetail = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadError(null);

    try {
      const result = await fetchAdminReportDetail(reportId, controller.signal);
      if (controller.signal.aborted) return;

      if (result.ok && result.data) {
        setDetail(result.data);
      } else {
        setLoadError(result.error ?? "Unable to load report details.");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setLoadError("Unable to load report details right now.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [reportId]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    fetchAdminReportDetail(reportId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok && result.data) {
          setDetail(result.data);
          setLoadError(null);
        } else {
          setLoadError(result.error ?? "Unable to load report details.");
        }
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setLoadError("Unable to load report details right now.");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [open, reportId]);

  const trimmedReason = reason.trim();
  const reasonTooShort = trimmedReason.length < MIN_MODERATION_REASON_LENGTH;
  const reasonTooLong = trimmedReason.length > MAX_MODERATION_REASON_LENGTH;
  const isListingRemoved = detail?.listing.status === "REMOVED";
  const isPending = detail?.report.status === "PENDING";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || submitting || !detail || !isPending) return;

    if (reasonTooShort || reasonTooLong) {
      setMutationError(
        `Moderation reason must be ${MIN_MODERATION_REASON_LENGTH}–${MAX_MODERATION_REASON_LENGTH} characters.`
      );
      return;
    }

    if (selectedAction === "REMOVE_LISTING" && !confirmRemoval) {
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
      const payload =
        selectedAction === "REMOVE_LISTING"
          ? ({
              action: "REMOVE_LISTING",
              reason: trimmedReason,
              confirmRemoval: true,
            } as const)
          : ({
              action: selectedAction,
              reason: trimmedReason,
            } as const);

      const result = await submitAdminReportDecision(reportId, payload);

      if (result.ok && result.data) {
        setSuccessMessage(
          selectedAction === "REMOVE_LISTING"
            ? `Listing removed and ${result.data.resolvedPendingReportsCount} pending report(s) marked reviewed.`
            : `Report marked ${result.data.report.status}.`
        );
        setReason("");
        setConfirmRemoval(false);
        await loadDetail();
        router.refresh();
        return;
      }

      setMutationError(result.error ?? "Unable to complete moderation action.");
      if (result.shouldRefresh) {
        await loadDetail();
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
        variant={status === "PENDING" ? "accent" : "outline"}
        size="xs"
        onClick={() => {
          setMutationError(null);
          setSuccessMessage(null);
          setLoadError(null);
          setLoading(true);
          setSelectedAction("DISMISS");
          setConfirmRemoval(false);
          setOpen(true);
        }}
        className="gap-1"
      >
        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{status === "PENDING" ? "Review" : "View"}</span>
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
              <ShieldAlert className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
              <span>Report Moderation Review</span>
            </DialogTitle>
            <DialogDescription>
              Privacy-minimal review. Ownership evidence and encrypted contact
              disclosures are never exposed to administrators.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 px-5 py-4 text-sm">
            {loading ? (
              <div className="space-y-3" aria-label="Loading report details">
                <Skeleton className="h-20 w-full rounded-xl" />
                <Skeleton className="h-28 w-full rounded-xl" />
                <Skeleton className="h-24 w-full rounded-xl" />
              </div>
            ) : loadError ? (
              <div
                role="alert"
                className="space-y-3 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 p-4 text-xs text-[#FCA5A5]"
              >
                <div className="flex items-center gap-2 font-medium">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{loadError}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => loadDetail()}
                >
                  Retry
                </Button>
              </div>
            ) : detail ? (
              <>
                <div className="rounded-xl border border-[#27272A] bg-[#111113] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#FAFAFA]">
                      {getReportReasonLabel(detail.report.reason)}
                    </span>
                    <Badge
                      variant={
                        detail.report.status === "PENDING"
                          ? "warning"
                          : detail.report.status === "REVIEWED"
                            ? "accent"
                            : "secondary"
                      }
                    >
                      {detail.report.status}
                    </Badge>
                  </div>

                  {detail.report.legacyReason && (
                    <p className="rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2.5 py-1.5 text-xs text-[#FCD34D]">
                      Legacy reason: {detail.report.legacyReason}
                    </p>
                  )}

                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#E4E4E7]">
                    {detail.report.description ||
                      "No additional reporter description provided."}
                  </p>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#71717A]">
                    <span>Reporter: {detail.reporter.name}</span>
                    <span>Submitted: {formatAdminDate(detail.report.createdAt)}</span>
                    {detail.report.decidedAt && (
                      <span>
                        Decided: {formatAdminDate(detail.report.decidedAt)}
                        {detail.report.decidedBy
                          ? ` by ${detail.report.decidedBy.name}`
                          : ""}
                      </span>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-[#27272A] bg-[#111113] p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium text-[#FAFAFA]">
                      {detail.listing.title}
                    </p>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline">{detail.listing.type}</Badge>
                      <Badge
                        variant={
                          detail.listing.status === "REMOVED"
                            ? "destructive"
                            : detail.listing.status === "ACTIVE"
                              ? "accent"
                              : "secondary"
                        }
                      >
                        {detail.listing.status}
                      </Badge>
                    </div>
                  </div>
                  <p className="text-xs text-[#A1A1AA]">
                    Owner: {detail.listing.owner.name} · Category:{" "}
                    {detail.listing.category}
                  </p>
                  <p className="text-[11px] text-[#71717A]">
                    {detail.listing.counts.reports} total reports (
                    {detail.listing.counts.pendingReports} pending) ·{" "}
                    {detail.listing.counts.claims} claims ·{" "}
                    {detail.listing.counts.contactRequests} contact requests
                  </p>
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

                {isPending && (
                  <form
                    onSubmit={handleSubmit}
                    className="space-y-3 rounded-xl border border-[#27272A] bg-[#111113] p-4"
                  >
                    <div className="space-y-1.5">
                      <span className="block text-xs font-medium text-[#FAFAFA]">
                        Moderation decision
                      </span>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <Button
                          type="button"
                          size="xs"
                          variant={
                            selectedAction === "DISMISS" ? "accent" : "outline"
                          }
                          disabled={submitting}
                          onClick={() => {
                            setSelectedAction("DISMISS");
                            setConfirmRemoval(false);
                            setMutationError(null);
                          }}
                          className="justify-start gap-1.5"
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Dismiss Report</span>
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant={
                            selectedAction === "RESOLVE_NO_REMOVAL"
                              ? "accent"
                              : "outline"
                          }
                          disabled={submitting}
                          onClick={() => {
                            setSelectedAction("RESOLVE_NO_REMOVAL");
                            setConfirmRemoval(false);
                            setMutationError(null);
                          }}
                          className="justify-start gap-1.5"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Keep Listing</span>
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant={
                            selectedAction === "REMOVE_LISTING"
                              ? "destructive"
                              : "outline"
                          }
                          disabled={submitting || isListingRemoved}
                          onClick={() => {
                            setSelectedAction("REMOVE_LISTING");
                            setMutationError(null);
                          }}
                          className="justify-start gap-1.5"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Remove Listing</span>
                        </Button>
                      </div>
                      {isListingRemoved && (
                        <p className="text-[11px] text-[#71717A]">
                          This listing is already REMOVED. Choose Dismiss or Keep
                          Listing (Mark Reviewed) to close this report.
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`mod-reason-${reportId}`}
                          className="block text-xs font-medium text-[#FAFAFA]"
                        >
                          Mandatory moderation reason
                        </label>
                        <span className="font-mono text-[11px] text-[#71717A]">
                          {reason.length}/{MAX_MODERATION_REASON_LENGTH}
                        </span>
                      </div>
                      <textarea
                        id={`mod-reason-${reportId}`}
                        value={reason}
                        disabled={submitting}
                        maxLength={MAX_MODERATION_REASON_LENGTH}
                        rows={3}
                        onChange={(event) => {
                          setReason(event.target.value);
                          if (mutationError) setMutationError(null);
                        }}
                        placeholder="Record internal policy rationale (10–500 chars). Do not include personal contact info or ownership proof."
                        className="w-full rounded-lg border border-[#27272A] bg-[#18181B] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] outline-none focus:border-[#10B981] focus:ring-3 focus:ring-[#10B981]/25"
                      />
                    </div>

                    {selectedAction === "REMOVE_LISTING" && (
                      <div className="space-y-2 rounded-lg border border-[#EF4444]/35 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">
                        <div className="flex items-start gap-2">
                          <AlertTriangle
                            className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]"
                            aria-hidden="true"
                          />
                          <p>
                            Removing this listing hides it publicly, permanently
                            revokes and erases active contact/recovery disclosures,
                            transitions all pending reports on this listing to
                            REVIEWED, and appends an immutable audit record.
                          </p>
                        </div>
                        <label className="flex items-center gap-2 font-medium text-[#FAFAFA]">
                          <input
                            type="checkbox"
                            checked={confirmRemoval}
                            disabled={submitting}
                            onChange={(event) =>
                              setConfirmRemoval(event.target.checked)
                            }
                            className="h-4 w-4 accent-[#EF4444]"
                          />
                          <span>
                            I confirm this listing should be removed immediately.
                          </span>
                        </label>
                      </div>
                    )}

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
                        variant={
                          selectedAction === "REMOVE_LISTING"
                            ? "destructive"
                            : "accent"
                        }
                        size="sm"
                        disabled={
                          submitting ||
                          reasonTooShort ||
                          reasonTooLong ||
                          (selectedAction === "REMOVE_LISTING" && !confirmRemoval)
                        }
                        className="gap-1.5"
                      >
                        {submitting && (
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin"
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {submitting
                            ? "Saving..."
                            : selectedAction === "REMOVE_LISTING"
                              ? "Confirm Listing Removal"
                              : selectedAction === "DISMISS"
                                ? "Confirm Dismissal"
                                : "Confirm Reviewed"}
                        </span>
                      </Button>
                    </div>
                  </form>
                )}

                <div className="space-y-2">
                  <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
                    Listing Moderation Audit History
                  </h3>
                  {detail.auditHistory.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#27272A] p-3 text-xs text-[#71717A]">
                      No prior moderation actions recorded for this listing.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {detail.auditHistory.map((entry) => (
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
                  )}
                </div>
              </>
            ) : null}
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

"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Flag,
  Loader2,
  LogIn,
} from "lucide-react";
import {
  buildReportLoginHref,
  submitListingReport,
} from "@/lib/moderation-ui";
import {
  MAX_REPORT_DESCRIPTION_LENGTH,
  MIN_REPORT_OTHER_DESCRIPTION_LENGTH,
  REPORT_REASON_LABELS,
  REPORT_REASONS,
  type ReportReasonValue,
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
import { cn } from "@/lib/utils";

export interface ReportListingDialogProps {
  listingId: string;
  listingTitle: string;
  listingType: "SALE" | "LOST" | "FOUND";
  isAuthenticated: boolean;
  isOwner: boolean;
  initialHasReported: boolean;
  redirectTo: string;
}

export function ReportListingDialog({
  listingId,
  listingTitle,
  listingType,
  isAuthenticated,
  isOwner,
  initialHasReported,
  redirectTo,
}: ReportListingDialogProps) {
  const [open, setOpen] = useState(false);
  const [hasReported, setHasReported] = useState(initialHasReported);
  const [reason, setReason] = useState<ReportReasonValue>("SCAM_OR_FRAUD");
  const [description, setDescription] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [requiresReauth, setRequiresReauth] = useState(false);
  const inFlightRef = useRef(false);

  if (isOwner) {
    return null;
  }

  const targetNoun = listingType === "SALE" ? "listing" : "post";
  const loginHref = buildReportLoginHref(redirectTo);

  if (!isAuthenticated) {
    return (
      <div className="pt-1">
        <Link
          href={loginHref}
          className={cn(
            buttonVariants({ variant: "ghost", size: "sm" }),
            "w-full justify-center gap-1.5 text-xs text-[#A1A1AA] hover:text-[#FAFAFA]"
          )}
        >
          <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sign in to report this {targetNoun}</span>
        </Link>
      </div>
    );
  }

  if (hasReported) {
    return (
      <div
        role="status"
        className="flex items-center justify-between gap-2 rounded-lg border border-[#27272A] bg-[#18181B]/70 px-3 py-2 text-xs text-[#A1A1AA]"
      >
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
          <span>You reported this {targetNoun}</span>
        </span>
        <Badge variant="outline">Submitted</Badge>
      </div>
    );
  }

  const trimmedDescription = description.trim();
  const needsOtherDescription =
    reason === "OTHER" &&
    trimmedDescription.length < MIN_REPORT_OTHER_DESCRIPTION_LENGTH;
  const exceedsLength =
    trimmedDescription.length > MAX_REPORT_DESCRIPTION_LENGTH;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || isSubmitting) return;

    if (needsOtherDescription) {
      setErrorMessage(
        `Please enter at least ${MIN_REPORT_OTHER_DESCRIPTION_LENGTH} characters when selecting Other.`
      );
      return;
    }

    if (exceedsLength) {
      setErrorMessage(
        `Description must be ${MAX_REPORT_DESCRIPTION_LENGTH} characters or fewer.`
      );
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);
    setErrorMessage(null);
    setRequiresReauth(false);

    try {
      const result = await submitListingReport({
        listingId,
        reason,
        ...(trimmedDescription ? { description: trimmedDescription } : {}),
      });

      if (result.ok) {
        setHasReported(true);
        setOpen(false);
        setDescription("");
        return;
      }

      if (result.alreadyReported) {
        setHasReported(true);
        setOpen(false);
        return;
      }

      setRequiresReauth(Boolean(result.requiresAuth));
      setErrorMessage(
        result.retryAfterSeconds
          ? `${result.error ?? "Too many reports."} Try again in ${result.retryAfterSeconds}s.`
          : result.error ?? "Unable to submit report."
      );
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          setErrorMessage(null);
          setRequiresReauth(false);
          setOpen(true);
        }}
        className="w-full justify-center gap-1.5 text-xs text-[#A1A1AA] hover:text-[#FCA5A5]"
      >
        <Flag className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Report this {targetNoun}</span>
      </Button>

      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!isSubmitting) {
            setOpen(nextOpen);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Flag className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
              <span>Report {targetNoun}</span>
            </DialogTitle>
            <DialogDescription>
              Flag &ldquo;{listingTitle}&rdquo; for confidential moderator review.
              Your identity is never shared with the poster.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
            <div className="space-y-1.5">
              <label
                htmlFor={`report-reason-${listingId}`}
                className="block text-xs font-medium text-[#FAFAFA]"
              >
                Reason
              </label>
              <select
                id={`report-reason-${listingId}`}
                value={reason}
                disabled={isSubmitting}
                onChange={(event) => {
                  setReason(event.target.value as ReportReasonValue);
                  setErrorMessage(null);
                }}
                className="h-9 w-full rounded-lg border border-[#27272A] bg-[#111113] px-3 text-sm text-[#FAFAFA] outline-none focus:border-[#10B981] focus:ring-3 focus:ring-[#10B981]/25"
              >
                {REPORT_REASONS.map((option) => (
                  <option key={option} value={option}>
                    {REPORT_REASON_LABELS[option]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`report-description-${listingId}`}
                  className="block text-xs font-medium text-[#FAFAFA]"
                >
                  Additional details{" "}
                  {reason === "OTHER" ? (
                    <span className="text-[#FBBF24]">(required)</span>
                  ) : (
                    <span className="text-[#71717A]">(optional)</span>
                  )}
                </label>
                <span className="font-mono text-[11px] text-[#71717A]">
                  {description.length}/{MAX_REPORT_DESCRIPTION_LENGTH}
                </span>
              </div>
              <textarea
                id={`report-description-${listingId}`}
                value={description}
                disabled={isSubmitting}
                maxLength={MAX_REPORT_DESCRIPTION_LENGTH}
                rows={4}
                onChange={(event) => {
                  setDescription(event.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder={
                  reason === "OTHER"
                    ? "Describe the policy concern (at least 10 characters)..."
                    : "Optional context to help moderators review quickly..."
                }
                className="w-full rounded-lg border border-[#27272A] bg-[#111113] px-3 py-2 text-sm text-[#FAFAFA] placeholder:text-[#71717A] outline-none focus:border-[#10B981] focus:ring-3 focus:ring-[#10B981]/25"
              />
              {reason === "OTHER" && (
                <p className="text-[11px] text-[#A1A1AA]">
                  Minimum {MIN_REPORT_OTHER_DESCRIPTION_LENGTH} characters required
                  for Other reports.
                </p>
              )}
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="space-y-2 rounded-lg border border-[#EF4444]/35 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
                {requiresReauth && (
                  <Link
                    href={loginHref}
                    className="inline-flex font-medium text-[#FAFAFA] underline underline-offset-2"
                  >
                    Sign in again
                  </Link>
                )}
              </div>
            )}

            <DialogFooter className="-mx-5 -mb-4 mt-2">
              <DialogClose
                disabled={isSubmitting}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Cancel
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                size="sm"
                disabled={isSubmitting || needsOtherDescription || exceedsLength}
                className="gap-1.5"
              >
                {isSubmitting && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                )}
                <span>{isSubmitting ? "Submitting..." : "Submit Report"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

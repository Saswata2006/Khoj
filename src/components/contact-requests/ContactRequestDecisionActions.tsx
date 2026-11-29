"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  LoaderCircle,
  LockKeyhole,
  UserRound,
  X,
} from "lucide-react";
import {
  submitContactDecision,
  type ContactChannelValue,
  type ContactDecisionInput,
  type ContactDecisionStatus,
} from "@/lib/contact-request-decision-ui";
import { validateContactValue } from "@/lib/contact-disclosure-ui";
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
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface ContactRequestDecisionActionsProps {
  requestId: string;
  listingTitle: string;
  buyerName: string;
  canAccept: boolean;
}

export function ContactRequestDecisionActions({
  requestId,
  listingTitle,
  buyerName,
  canAccept,
}: ContactRequestDecisionActionsProps) {
  const router = useRouter();
  const contactInputId = useId();
  const consentInputId = useId();
  const inFlightRef = useRef(false);
  const [decision, setDecision] = useState<ContactDecisionStatus | null>(null);
  const [channel, setChannel] = useState<ContactChannelValue>("WHATSAPP");
  const [contactValue, setContactValue] = useState("");
  const [contactTouched, setContactTouched] = useState(false);
  const [consent, setConsent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [requiresAuth, setRequiresAuth] = useState(false);
  const contactValidation = validateContactValue(channel, contactValue);

  function resetAcceptanceFields() {
    setChannel("WHATSAPP");
    setContactValue("");
    setContactTouched(false);
    setConsent(false);
  }

  function closeDecisionDialog() {
    setDecision(null);
    resetAcceptanceFields();
  }

  async function handleDecision() {
    if (!decision || inFlightRef.current) return;

    let input: ContactDecisionInput;
    if (decision === "ACCEPTED") {
      setContactTouched(true);
      if (!contactValidation.valid) {
        setError(contactValidation.error);
        return;
      }
      if (!consent) {
        setError("Confirm your explicit consent before sharing contact information.");
        return;
      }
      input = {
        status: "ACCEPTED",
        disclosure: {
          channel,
          value: contactValidation.value,
          consent: true,
        },
      };
    } else {
      input = { status: "REJECTED" };
    }

    inFlightRef.current = true;
    setIsSubmitting(true);
    setError(null);
    setRequiresAuth(false);

    const result = await submitContactDecision(requestId, input);
    if (result.ok) {
      const finalStatus = result.resolvedStatus ?? decision;
      setSuccess(
        finalStatus === "ACCEPTED"
          ? "Request accepted and contact sharing confirmed."
          : "Request declined."
      );
      closeDecisionDialog();
      router.refresh();
    } else {
      setError(result.error ?? "Unable to update contact request.");
      setRequiresAuth(Boolean(result.requiresAuth));
      if (result.shouldRefresh) router.refresh();
    }

    setIsSubmitting(false);
    inFlightRef.current = false;
  }

  const accepting = decision === "ACCEPTED";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="accent"
          disabled={!canAccept || isSubmitting || Boolean(success)}
          onClick={() => {
            setError(null);
            resetAcceptanceFields();
            setDecision("ACCEPTED");
          }}
        >
          <Check aria-hidden="true" />
          Accept
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={isSubmitting || Boolean(success)}
          onClick={() => {
            setError(null);
            resetAcceptanceFields();
            setDecision("REJECTED");
          }}
        >
          <X aria-hidden="true" />
          Decline
        </Button>
      </div>

      {!canAccept && !success && (
        <p className="text-[11px] leading-relaxed text-[#FBBF24]">
          This listing is no longer active. You may decline the pending request,
          but it cannot be accepted.
        </p>
      )}

      {success && (
        <p role="status" className="text-xs leading-relaxed text-[#34D399]">
          {success}
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 p-2.5 text-xs text-[#FCA5A5]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {error}{" "}
            {requiresAuth && (
              <Link
                href="/login?redirectTo=%2Fdashboard%2Fcontact-requests"
                className="font-semibold text-[#FAFAFA] underline hover:text-[#34D399]"
              >
                Sign in again
              </Link>
            )}
          </span>
        </div>
      )}

      <Dialog
        open={decision !== null}
        onOpenChange={(open) => {
          if (!open && !isSubmitting) closeDecisionDialog();
        }}
      >
        <DialogContent className={accepting ? "max-w-xl" : undefined}>
          <DialogHeader>
            <DialogTitle>
              {accepting ? "Share contact with this buyer?" : "Decline contact request?"}
            </DialogTitle>
            <DialogDescription>
              {accepting
                ? `Approve ${buyerName}’s request about “${listingTitle}”?`
                : `Decline ${buyerName}’s request about “${listingTitle}”? This decision is final.`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 px-5 py-4 text-sm text-[#A1A1AA]">
            {accepting ? (
              <>
                <div className="flex items-center gap-3 rounded-xl border border-[#27272A] bg-[#111113] p-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#10B981]/25 bg-[#10B981]/10 text-sm font-semibold text-[#34D399]">
                    {buyerName
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0])
                      .join("")
                      .toUpperCase() || <UserRound className="h-4 w-4" aria-hidden="true" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-[#71717A]">
                      Intended buyer
                    </p>
                    <p className="truncate font-medium text-[#FAFAFA]">{buyerName}</p>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
                  <div className="space-y-1.5">
                    <label htmlFor={`${contactInputId}-channel`} className="text-xs font-medium text-[#D4D4D8]">
                      Contact channel
                    </label>
                    <Select
                      id={`${contactInputId}-channel`}
                      value={channel}
                      disabled={isSubmitting}
                      onChange={(event) => {
                        setChannel(event.target.value as ContactChannelValue);
                        setContactTouched(false);
                        setConsent(false);
                        setError(null);
                      }}
                    >
                      <option value="WHATSAPP">WhatsApp</option>
                      <option value="PHONE">Phone</option>
                      <option value="EMAIL">Email</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor={contactInputId} className="text-xs font-medium text-[#D4D4D8]">
                      Contact information
                    </label>
                    <Input
                      id={contactInputId}
                      type={channel === "EMAIL" ? "email" : "tel"}
                      inputMode={channel === "EMAIL" ? "email" : "tel"}
                      autoComplete="off"
                      value={contactValue}
                      disabled={isSubmitting}
                      placeholder={
                        channel === "EMAIL" ? "you@example.com" : "+919876543210"
                      }
                      aria-describedby={`${contactInputId}-help`}
                      aria-invalid={contactTouched && !contactValidation.valid}
                      onBlur={() => setContactTouched(true)}
                      onChange={(event) => {
                        setContactValue(event.target.value);
                        setConsent(false);
                        setError(null);
                      }}
                    />
                    <p
                      id={`${contactInputId}-help`}
                      className={cn(
                        "text-[11px] leading-relaxed",
                        contactTouched && !contactValidation.valid
                          ? "text-[#FCA5A5]"
                          : "text-[#71717A]"
                      )}
                    >
                      {contactTouched && !contactValidation.valid
                        ? contactValidation.error
                        : channel === "EMAIL"
                          ? "Enter the email address you intentionally want to share."
                          : "Use international E.164 format beginning with + and country code."}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-[#10B981]/20 bg-[#10B981]/8 p-3">
                  <div className="flex items-start gap-2.5">
                    <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-[#34D399]" aria-hidden="true" />
                    <p className="text-xs leading-relaxed text-[#A1A1AA]">
                      Khoj will share only the contact value entered above with this buyer for this request.
                      Your authentication email and other profile information remain private.
                    </p>
                  </div>
                </div>

                <label
                  htmlFor={consentInputId}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#27272A] bg-[#111113] p-3 focus-within:border-[#10B981] focus-within:ring-3 focus-within:ring-[#10B981]/20"
                >
                  <input
                    id={consentInputId}
                    type="checkbox"
                    checked={consent}
                    disabled={isSubmitting || !contactValidation.valid}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#10B981]"
                    onChange={(event) => {
                      setConsent(event.target.checked);
                      setError(null);
                    }}
                  />
                  <span className="text-xs leading-relaxed text-[#D4D4D8]">
                    I explicitly consent to sharing this contact information with {buyerName}. I understand
                    that revoking access later blocks future retrieval through Khoj, but cannot erase
                    information the buyer has already copied or saved.
                  </span>
                </label>
              </>
            ) : (
              <p>
                The buyer will see that the request was declined and cannot send
                another request for this listing.
              </p>
            )}
            {error && <p className="text-xs text-[#FCA5A5]">{error}</p>}
          </div>

          <DialogFooter>
            <DialogClose
              disabled={isSubmitting}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Cancel
            </DialogClose>
            <Button
              type="button"
              size="sm"
              variant={accepting ? "accent" : "destructive"}
              disabled={
                isSubmitting ||
                (accepting && (!contactValidation.valid || !consent))
              }
              onClick={handleDecision}
            >
              {isSubmitting && (
                <LoaderCircle className="animate-spin" aria-hidden="true" />
              )}
              {isSubmitting
                ? "Confirming..."
                : accepting
                  ? "Accept & Share Contact"
                  : "Decline Request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

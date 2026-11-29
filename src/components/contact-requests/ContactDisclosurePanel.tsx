"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  LoaderCircle,
  LockKeyhole,
  ShieldOff,
} from "lucide-react";
import {
  contactChannelLabel,
  revealContactDisclosure,
  revokeContactDisclosureAccess,
  type RevealedContact,
} from "@/lib/contact-disclosure-ui";
import type { ContactChannelValue } from "@/lib/contact-request-decision-ui";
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

type DisclosureStatus =
  | "PENDING_SELLER_RESPONSE"
  | "AVAILABLE"
  | "REVOKED"
  | "LEGACY_ACCEPTED_NO_CONSENT"
  | "REQUEST_REJECTED";

interface ContactDisclosurePanelProps {
  requestId: string;
  status: DisclosureStatus;
  channel: ContactChannelValue | null;
  consentedAt: string | null;
  viewerRole: "BUYER" | "SELLER";
  listingStatus: "ACTIVE" | "SOLD" | "RESOLVED" | "REMOVED";
  message: string;
  compact?: boolean;
}

export function ContactDisclosurePanel(props: ContactDisclosurePanelProps) {
  return (
    <ContactDisclosurePanelStateful
      key={`${props.requestId}:${props.status}:${props.listingStatus}`}
      {...props}
    />
  );
}

function ContactDisclosurePanelStateful({
  requestId,
  status,
  channel,
  consentedAt,
  viewerRole,
  listingStatus,
  message,
  compact = false,
}: ContactDisclosurePanelProps) {
  const router = useRouter();
  const [revealed, setRevealed] = useState<RevealedContact | null>(null);
  const [isRevealing, setIsRevealing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [isRevoking, setIsRevoking] = useState(false);
  const revealGenerationRef = useRef(0);
  const revealControllerRef = useRef<AbortController | null>(null);
  const revokeInFlightRef = useRef(false);

  function clearPlaintext() {
    revealGenerationRef.current += 1;
    revealControllerRef.current?.abort();
    revealControllerRef.current = null;
    setRevealed(null);
    setCopied(false);
    setIsRevealing(false);
  }

  useEffect(() => {
    return () => {
      revealGenerationRef.current += 1;
      revealControllerRef.current?.abort();
    };
  }, []);

  async function handleReveal() {
    if (isRevealing || status !== "AVAILABLE" || listingStatus === "REMOVED") return;
    clearPlaintext();
    const generation = revealGenerationRef.current;
    const controller = new AbortController();
    revealControllerRef.current = controller;
    setIsRevealing(true);
    setError(null);

    const result = await revealContactDisclosure(requestId, controller.signal);
    if (generation !== revealGenerationRef.current || controller.signal.aborted) return;
    revealControllerRef.current = null;
    setIsRevealing(false);
    if (result.ok) {
      setRevealed(result.disclosure);
    } else {
      setError(result.error);
      if (result.revoked) router.refresh();
    }
  }

  async function handleCopy() {
    if (!revealed) return;
    try {
      await navigator.clipboard.writeText(revealed.value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Copy failed. Select the contact value and copy it manually.");
    }
  }

  async function handleRevoke() {
    if (revokeInFlightRef.current) return;
    revokeInFlightRef.current = true;
    setIsRevoking(true);
    setError(null);
    const result = await revokeContactDisclosureAccess(requestId);
    if (result.ok && result.confirmedRevoked) {
      clearPlaintext();
      setRevokeOpen(false);
      router.refresh();
    } else {
      setError(result.error ?? "Unable to revoke contact access.");
    }
    setIsRevoking(false);
    revokeInFlightRef.current = false;
  }

  if (status !== "AVAILABLE" || listingStatus === "REMOVED") {
    const displayMessage =
      listingStatus === "REMOVED"
        ? "Contact access is unavailable because this listing was removed."
        : message;
    return (
      <div
        className={cn(
          "rounded-xl border p-3 text-xs leading-relaxed",
          status === "REVOKED" || listingStatus === "REMOVED"
            ? "border-[#EF4444]/25 bg-[#EF4444]/8 text-[#FCA5A5]"
            : "border-[#27272A] bg-[#18181B] text-[#A1A1AA]"
        )}
      >
        <div className="flex items-start gap-2">
          {status === "REVOKED" || listingStatus === "REMOVED" ? (
            <ShieldOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{displayMessage}</span>
        </div>
      </div>
    );
  }

  const actionLabel =
    revealed?.channel === "WHATSAPP"
      ? "Open WhatsApp"
      : revealed?.channel === "PHONE"
        ? "Call Seller"
        : "Email Seller";

  return (
    <div className={cn("rounded-xl border border-[#10B981]/25 bg-[#10B981]/8 p-3", !compact && "sm:p-4")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <LockKeyhole className="h-3.5 w-3.5 text-[#34D399]" aria-hidden="true" />
            <span className="text-xs font-semibold text-[#FAFAFA]">
              Shared {contactChannelLabel(channel)}
            </span>
            <Badge variant="accent">Active</Badge>
          </div>
          {consentedAt && (
            <p className="mt-1 text-[10px] text-[#71717A]">
              Consented {new Date(consentedAt).toLocaleString("en-IN")}
            </p>
          )}
        </div>
      </div>

      {!revealed ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-3"
          disabled={isRevealing}
          onClick={handleReveal}
        >
          {isRevealing ? <LoaderCircle className="animate-spin" /> : <Eye />}
          {isRevealing ? "Revealing..." : "Reveal Contact"}
        </Button>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="rounded-lg border border-[#27272A] bg-[#09090B] p-3">
            <p className="break-all font-mono text-sm text-[#FAFAFA]">{revealed.value}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={handleCopy}>
              {copied ? <Check /> : <Copy />}
              {copied ? "Copied" : "Copy Contact"}
            </Button>
            <a
              href={revealed.href}
              target={revealed.channel === "WHATSAPP" ? "_blank" : undefined}
              rel={revealed.channel === "WHATSAPP" ? "noopener noreferrer" : undefined}
              className={cn(buttonVariants({ variant: "accent", size: "sm" }), "inline-flex")}
            >
              <ExternalLink aria-hidden="true" />
              {actionLabel}
            </a>
            <Button type="button" size="sm" variant="ghost" onClick={clearPlaintext}>
              <EyeOff />
              Hide Contact
            </Button>
          </div>
        </div>
      )}

      {viewerRole === "SELLER" && (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          className="mt-3"
          onClick={() => setRevokeOpen(true)}
        >
          <ShieldOff />
          Revoke Access
        </Button>
      )}

      {error && <p role="alert" className="mt-3 text-xs text-[#FCA5A5]">{error}</p>}

      <Dialog open={revokeOpen} onOpenChange={(open) => !isRevoking && setRevokeOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke contact access?</DialogTitle>
            <DialogDescription>
              This permanently blocks future access through Khoj for this request.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 px-5 py-4 text-sm leading-relaxed text-[#A1A1AA]">
            <p>The encrypted contact payload will be erased from active storage.</p>
            <p>Information the buyer already copied or saved cannot be remotely erased.</p>
            <p>Re-sharing is not available in the current MVP.</p>
          </div>
          <DialogFooter>
            <DialogClose disabled={isRevoking} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
              Cancel
            </DialogClose>
            <Button type="button" variant="destructive" size="sm" disabled={isRevoking} onClick={handleRevoke}>
              {isRevoking && <LoaderCircle className="animate-spin" />}
              {isRevoking ? "Revoking..." : "Revoke Permanently"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

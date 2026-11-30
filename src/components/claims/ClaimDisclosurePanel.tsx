"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  ShieldOff,
} from "lucide-react";
import type { ContactChannelValue } from "@/lib/contact-request-decision-ui";
import { contactChannelLabel, validateContactValue } from "@/lib/contact-disclosure-ui";
import {
  requestClaimDisclosureMetadata,
  revealClaimContact,
  revokeClaimContact,
  shareClaimDisclosure,
  type ClaimDisclosureMetadata,
  type RevealedClaimContact,
} from "@/lib/claim-disclosure-ui";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export function ClaimDisclosurePanel({
  claimId,
  viewerId,
}: {
  claimId: string;
  viewerId: string;
}) {
  const inputId = useId();
  const consentId = useId();
  const [state, setState] = useState<ClaimDisclosureMetadata | null>(null);
  const [revealed, setRevealed] = useState<RevealedClaimContact | null>(null);
  const [channel, setChannel] = useState<ContactChannelValue>("WHATSAPP");
  const [value, setValue] = useState("");
  const [consent, setConsent] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const mutation = useRef(false);
  const validation = validateContactValue(channel, value);

  function clearPlaintext() {
    generation.current += 1;
    controller.current?.abort();
    controller.current = null;
    setRevealed(null);
    setCopied(false);
  }

  useEffect(() => {
    const request = new AbortController();
    requestClaimDisclosureMetadata(claimId, viewerId, request.signal)
      .then((next) => !request.signal.aborted && setState(next))
      .catch((cause) => !request.signal.aborted && setError(cause instanceof Error ? cause.message : "Unable to load recovery contact status."));
    return () => {
      request.abort();
      clearPlaintext();
    };
  }, [claimId, viewerId]);

  async function reveal() {
    if (busy || state?.status !== "AVAILABLE") return;
    clearPlaintext();
    const requestGeneration = generation.current;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError("");
    try {
      const contact = await revealClaimContact(claimId, viewerId, request.signal);
      if (!request.signal.aborted && requestGeneration === generation.current) setRevealed(contact);
    } catch (cause) {
      if (!request.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Unable to reveal recovery contact.");
        requestClaimDisclosureMetadata(claimId, viewerId, request.signal)
          .then((next) => {
            if (
              !request.signal.aborted &&
              requestGeneration === generation.current
            ) {
              setState(next);
            }
          })
          .catch(() => {});
      }
    } finally {
      if (!request.signal.aborted && requestGeneration === generation.current) setBusy(false);
    }
  }

  async function share() {
    if (mutation.current || !validation.valid || !consent) return;
    mutation.current = true;
    setBusy(true);
    setError("");
    const request = new AbortController();
    controller.current = request;
    try {
      const next = await shareClaimDisclosure(
        claimId,
        viewerId,
        { channel, value: validation.value, consent: true },
        request.signal,
      );
      setState(next);
      setShareOpen(false);
      setValue("");
      setConsent(false);
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to share recovery contact.");
    } finally {
      mutation.current = false;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  async function revoke() {
    if (mutation.current) return;
    mutation.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await revokeClaimContact(claimId, viewerId);
      clearPlaintext();
      setState(next);
      setRevokeOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to revoke recovery contact.");
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }

  if (!state) return <p role="status" className="text-xs text-muted-foreground">Checking secure recovery contact…</p>;

  const terminalCopy =
    state.status === "EXPIRED"
      ? "This recovery contact has expired. It cannot be renewed in the current version."
      : state.status === "REVOKED"
        ? "The finder revoked recovery contact access and the encrypted payload was erased."
        : state.status === "CLOSED"
          ? "Recovery contact is unavailable because this found-item post is closed."
          : state.status === "NOT_SHARED"
            ? "No recovery contact has been shared. Sharing is optional."
            : null;

  return (
    <section className="space-y-3 rounded-xl border border-[#10B981]/25 bg-[#10B981]/8 p-3" aria-label="Secure recovery contact">
      <div className="flex items-center gap-2 text-xs font-semibold"><LockKeyhole className="h-4 w-4 text-[#34D399]" />Secure recovery contact</div>
      {terminalCopy && <p className="text-xs text-muted-foreground">{terminalCopy}</p>}
      {state.canShare && (
        <Button size="sm" variant="accent" onClick={() => { setError(""); setShareOpen(true); }}>Share Contact</Button>
      )}
      {state.status === "AVAILABLE" && (
        <>
          <p className="text-xs text-muted-foreground">
            {contactChannelLabel(state.channel)} shared · expires {state.expiresAt ? new Date(state.expiresAt).toLocaleString("en-IN") : "within seven days"}
          </p>
          {!revealed ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={reveal}>{busy ? <LoaderCircle className="animate-spin" /> : <Eye />}{busy ? "Revealing…" : "Reveal Contact"}</Button>
          ) : (
            <div className="space-y-2">
              <p className="break-all rounded-lg border bg-background p-3 font-mono text-sm">{revealed.value}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(revealed.value); setCopied(true); } catch { setError("Copy failed. Select and copy the value manually."); } }}>{copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy"}</Button>
                <a className={cn(buttonVariants({ variant: "accent", size: "sm" }), "inline-flex")} href={revealed.href} target={revealed.channel === "WHATSAPP" ? "_blank" : undefined} rel={revealed.channel === "WHATSAPP" ? "noopener noreferrer" : undefined}><ExternalLink />{revealed.channel === "PHONE" ? "Call" : revealed.channel === "EMAIL" ? "Email" : "Open WhatsApp"}</a>
                <Button size="sm" variant="ghost" onClick={clearPlaintext}><EyeOff />Hide</Button>
              </div>
            </div>
          )}
          {state.canRevoke && <Button size="sm" variant="destructive" onClick={() => setRevokeOpen(true)}><ShieldOff />Revoke Access</Button>}
        </>
      )}
      <p className="text-xs text-muted-foreground">Meet in a public, well-lit place and tell someone you trust about the handover.</p>
      {error && <p role="alert" className="text-xs text-[#FCA5A5]">{error}</p>}

      <Dialog open={shareOpen} onOpenChange={(open) => { if (!busy) { setShareOpen(open); if (!open) { setValue(""); setConsent(false); } } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Share recovery contact?</DialogTitle><DialogDescription>Optional access for this approved claimant only. It expires after seven days.</DialogDescription></DialogHeader>
          <div className="space-y-4 px-5 py-4 text-sm">
            <label className="block">Channel<Select className="mt-2" value={channel} onChange={(event) => { setChannel(event.target.value as ContactChannelValue); setValue(""); setConsent(false); }}><option value="WHATSAPP">WhatsApp</option><option value="PHONE">Phone</option><option value="EMAIL">Email</option></Select></label>
            <label htmlFor={inputId} className="block">Contact value<Input id={inputId} className="mt-2" value={value} autoComplete="off" placeholder={channel === "EMAIL" ? "you@example.com" : "+919876543210"} onChange={(event) => { setValue(event.target.value); setConsent(false); }} /></label>
            {value && !validation.valid && <p className="text-xs text-amber-300">{validation.error}</p>}
            <label htmlFor={consentId} className="flex items-start gap-2"><input id={consentId} type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /><span>I explicitly consent to share this manually entered contact with this claimant for up to seven days.</span></label>
            <p className="text-xs text-muted-foreground">Khoj does not use your login email. Revocation blocks future Khoj access, but cannot erase information already copied.</p>
          </div>
          <DialogFooter><DialogClose disabled={busy} className={buttonVariants({ variant: "outline", size: "sm" })}>Cancel</DialogClose><Button size="sm" variant="accent" disabled={busy || !validation.valid || !consent} onClick={share}>{busy ? "Sharing…" : "Confirm Sharing"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={revokeOpen} onOpenChange={(open) => !busy && setRevokeOpen(open)}>
        <DialogContent><DialogHeader><DialogTitle>Revoke recovery contact?</DialogTitle><DialogDescription>This permanently blocks future access through Khoj.</DialogDescription></DialogHeader><div className="space-y-2 px-5 py-4 text-sm text-muted-foreground"><p>The encrypted contact payload will be erased.</p><p>Information already copied cannot be remotely erased.</p><p>Re-sharing is not available in this MVP.</p></div><DialogFooter><DialogClose disabled={busy} className={buttonVariants({ variant: "outline", size: "sm" })}>Cancel</DialogClose><Button size="sm" variant="destructive" disabled={busy} onClick={revoke}>{busy ? "Revoking…" : "Revoke Permanently"}</Button></DialogFooter></DialogContent>
      </Dialog>
    </section>
  );
}

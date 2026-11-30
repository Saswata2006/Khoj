"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { claimError, mutateClaim, requestClaim } from "@/lib/claim-ui";
import type { ClaimDecisionStatusValue } from "@/lib/validators/claim";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ClaimSession } from "./ClaimSession";
import { ClaimDisclosurePanel } from "./ClaimDisclosurePanel";

type Props = { id: string; viewerId: string; title: string };
export function ClaimReview(props: Props) {
  return (
    <ClaimSession viewerId={props.viewerId}>
      <ReviewDialog key={props.id} {...props} />
    </ClaimSession>
  );
}

function ReviewDialog(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        View claim details
      </DialogTrigger>
      {open && (
        <DialogContent className="max-h-[90dvh] overflow-auto">
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            <DialogDescription>Private ownership review</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 p-5">
            <Evidence {...props} />
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
function Evidence({ id, viewerId }: Props) {
  const path = "/api/claims/" + encodeURIComponent(id);
  const router = useRouter();
  const [detail, setDetail] =
    useState<Awaited<ReturnType<typeof requestClaim>>>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [decision, setDecision] = useState<ClaimDecisionStatusValue | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const mutation = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    requestClaim(path, viewerId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        const validProof =
          typeof result?.proof === "string" || result?.proof === null;
        if (result?.id !== id || !validProof) throw new Error();
        setDetail(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(claimError(e));
      });
    return () => {
      controller.abort();
      mutation.current?.abort();
      setDetail(null);
    };
  }, [path, viewerId, id, attempt]);
  async function decide() {
    if (
      !decision ||
      mutation.current ||
      detail?.viewerRole !== "REPORTER" ||
      !detail.lifecycle.canDecide
    )
      return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await mutateClaim(path, viewerId, controller.signal, {
        status: decision,
      });
      if (controller.signal.aborted) return;
      setDetail({
        ...result,
        proof: detail.proof,
        proofState: detail.proofState,
        proofExpiresAt: result.proofExpiresAt ?? detail.proofExpiresAt,
        proofErasedAt: result.proofErasedAt ?? detail.proofErasedAt,
      });
      setDecision(null);
      setNote(
        result.status === decision
          ? "Decision confirmed."
          : "Your decision was not confirmed. Current status: " +
              result.status +
              ".",
      );
      router.refresh();
    } catch (e) {
      if (!controller.signal.aborted) {
        setDetail(null);
        setDecision(null);
        setError(claimError(e));
      }
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  if (!detail)
    return error ? (
      <div role="alert">
        {error}{" "}
        <Button
          onClick={() => {
            setError("");
            setAttempt((a) => a + 1);
          }}
        >
          Retry
        </Button>
      </div>
    ) : (
      <p role="status">Loading private evidence…</p>
    );
  const proofState =
    detail.proofState ??
    (typeof detail.proof === "string" ? "AVAILABLE" : "LEGACY_UNAVAILABLE");
  const canApprove =
    detail.lifecycle.canDecide &&
    detail.lifecycle.canApprove !== false &&
    proofState === "AVAILABLE";
  const canReject =
    detail.lifecycle.canDecide && detail.lifecycle.canReject !== false;
  const expiryDate =
    detail.proofExpiresAt &&
    !Number.isNaN(new Date(detail.proofExpiresAt).getTime())
      ? new Date(detail.proofExpiresAt).toLocaleString("en-IN")
      : null;

  return (
    <>
      <p className="text-sm">
        {detail.status} · Post {detail.listing.status.toLowerCase()}
      </p>
      <p className="text-sm text-muted-foreground">
        {detail.lifecycle.message}
      </p>
      <h3 className="font-medium">Ownership evidence</h3>
      {proofState === "AVAILABLE" && typeof detail.proof === "string" ? (
        <div className="space-y-1.5">
          <p className="whitespace-pre-wrap break-words rounded-lg border bg-background p-3">
            {detail.proof}
          </p>
          {expiryDate && (
            <p className="text-xs text-muted-foreground">
              Evidence retained until {expiryDate} (erased earlier if post closes).
            </p>
          )}
        </div>
      ) : (
        <p
          role="status"
          className="rounded-lg border border-dashed border-[#3F3F46] bg-[#141418] p-3 text-xs text-[#A1A1AA]"
        >
          {proofState === "EXPIRED"
            ? "Ownership evidence expired after the retention window and is no longer available. Approval is disabled, though you may still decline this claim."
            : proofState === "ERASED"
              ? "Ownership evidence has been permanently erased after post closure or retention expiry."
              : "Ownership evidence is unavailable for this historical claim."}
        </p>
      )}
      {detail.status !== "PENDING" && (
        <p className="text-xs">
          {detail.decidedAt &&
          !Number.isNaN(new Date(detail.decidedAt).getTime())
            ? `Decided ${new Date(detail.decidedAt).toLocaleString("en-IN")}`
            : "Decision time was not recorded."}
        </p>
      )}
      {detail.status === "APPROVED" && (
        <ClaimDisclosurePanel claimId={id} viewerId={viewerId} />
      )}
      {note && <p role="status">{note}</p>}
      {detail.viewerRole === "REPORTER" && detail.lifecycle.canDecide && (
        <div className="flex gap-2">
          <Button
            variant="accent"
            disabled={!canApprove}
            onClick={() => setDecision("APPROVED")}
          >
            Approve claim
          </Button>
          <Button
            variant="outline"
            disabled={!canReject}
            onClick={() => setDecision("REJECTED")}
          >
            Reject claim
          </Button>
        </div>
      )}
      <Dialog
        open={decision !== null}
        onOpenChange={(next) => {
          if (!next && !busy) setDecision(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {decision === "APPROVED"
                ? "Approve this claim?"
                : "Reject this claim?"}
            </DialogTitle>
            <DialogDescription>
              {decision === "APPROVED"
                ? "Other pending claims will be rejected. The post stays active until you return the item and mark it resolved."
                : "The claimant will see this final decision and cannot resubmit for this post."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => setDecision(null)}
            >
              Cancel
            </Button>
            <Button disabled={busy} variant="accent" onClick={decide}>
              {busy ? "Saving…" : "Confirm decision"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

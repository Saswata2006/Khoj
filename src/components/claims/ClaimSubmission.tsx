"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  claimProofSchema,
  MAX_CLAIM_PROOF_LENGTH,
  MIN_CLAIM_PROOF_LENGTH,
} from "@/lib/validators/claim";
import { claimError, mutateClaim, requestClaim } from "@/lib/claim-ui";
import { ClaimSession } from "./ClaimSession";
import { ClaimDisclosurePanel } from "./ClaimDisclosurePanel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type Props = { viewerId: string; postId: string; active: boolean };
export function ClaimSubmission(props: Props) {
  return (
    <ClaimSession viewerId={props.viewerId}>
      <Submission key={props.postId} {...props} />
    </ClaimSession>
  );
}

function Submission({ postId, viewerId, active }: Props) {
  const path = "/api/lost-found/" + encodeURIComponent(postId) + "/claims";
  const router = useRouter();
  const [claim, setClaim] =
    useState<Awaited<ReturnType<typeof requestClaim>>>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [proof, setProof] = useState("");
  const [busy, setBusy] = useState(false);
  const flight = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    requestClaim(path, viewerId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setClaim(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(claimError(e));
      });
    return () => {
      controller.abort();
      flight.current?.abort();
    };
  }, [path, viewerId, attempt]);

  const validation = claimProofSchema.safeParse(proof);
  async function submit() {
    if (!active || claim !== null || flight.current || !validation.success)
      return;
    const controller = new AbortController();
    flight.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await mutateClaim(path, viewerId, controller.signal, {
        proof: validation.data,
      });
      if (controller.signal.aborted) return;
      setProof("");
      setClaim(result);
      setOpen(false);
      router.refresh();
    } catch (e) {
      if (!controller.signal.aborted) setError(claimError(e));
    } finally {
      flight.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  if (claim === undefined)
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
      <p role="status">Checking your claim…</p>
    );
  if (claim)
    return (
      <div className="space-y-2 text-sm">
        <p role="status">Ownership claim · {claim.status}</p>
        <p>{claim.lifecycle.message}</p>
        {claim.status === "APPROVED" && (
          <ClaimDisclosurePanel claimId={claim.id} viewerId={viewerId} />
        )}
        <Link
          className="text-emerald-400 underline"
          href="/dashboard/claims?tab=outgoing"
        >
          My submitted claims
        </Link>
      </div>
    );
  if (!active) return <p>This post is closed to new ownership claims.</p>;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!flight.current) {
          setOpen(next);
          setError("");
          setProof("");
        }
      }}
    >
      <DialogTrigger render={<Button variant="accent" />}>
        Submit ownership claim
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Claim this found item</DialogTitle>
          <DialogDescription>
            Describe a unique marking, hidden feature, or other detail the
            reporter can check.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 p-5">
          <label className="block text-sm">
            Private ownership evidence
            <textarea
              className="mt-2 block min-h-32 w-full rounded-lg border bg-background p-3 focus-visible:outline-emerald-400"
              autoComplete="off"
              value={proof}
              maxLength={MAX_CLAIM_PROOF_LENGTH}
              disabled={busy}
              onChange={(e) => setProof(e.target.value)}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            {proof.trim().length} / {MAX_CLAIM_PROOF_LENGTH} characters ·
            minimum {MIN_CLAIM_PROOF_LENGTH}
          </p>
          <p className="text-sm">
            Only you and the reporter can review this evidence. Leave out
            passwords, OTPs, government identification numbers, financial
            information, private addresses and unnecessary personal details.
          </p>
          {proof && !validation.success && (
            <p className="text-xs text-amber-300">
              {validation.error.issues[0].message}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              setProof("");
            }}
          >
            Cancel
          </Button>
          <Button
            variant="accent"
            disabled={busy || !validation.success}
            onClick={submit}
          >
            {busy ? "Submitting…" : "Submit claim"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

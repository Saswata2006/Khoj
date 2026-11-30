import type { ClaimDTO, ClaimProofState } from "@/lib/services/claims";
import type { ClaimDecisionStatusValue } from "@/lib/validators/claim";

type ClaimResponse = Pick<
  ClaimDTO,
  | "id"
  | "claimantId"
  | "status"
  | "decidedAt"
  | "viewerRole"
  | "reporter"
  | "listingId"
  | "listing"
  | "lifecycle"
> & {
  proof?: string | null;
  proofState?: ClaimProofState;
  proofExpiresAt?: Date | string | null;
  proofErasedAt?: Date | string | null;
};

class ClaimHttpError extends Error {
  constructor(readonly status: number) {
    super(
      (
        {
          400: "Check your evidence and try again.",
          401: "Your session has expired. Sign in again.",
          403: "Your account cannot perform this action.",
          404: "This claim or post is unavailable.",
          409: "The claim or post has changed. Review its current status.",
          429: "Too many attempts. Please wait before trying again.",
          503: "Ownership evidence is temporarily unavailable. Please try again later.",
        } as Record<number, string>
      )[status] ?? "Unable to confirm the claim. Please try again.",
    );
  }
}

export async function requestClaim(
  path: string,
  viewerId: string,
  signal: AbortSignal,
  method = "GET",
  body?: object,
): Promise<ClaimResponse | null> {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    signal,
    headers: { "Content-Type": "application/json", "X-Khoj-Viewer": viewerId },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new ClaimHttpError(response.status);
  const { claim } = await response.json();
  signal.throwIfAborted();
  if (claim === null && method === "GET") return null;
  if (
    !claim ||
    !["PENDING", "APPROVED", "REJECTED"].includes(claim.status) ||
    !(claim.viewerRole === "CLAIMANT"
      ? claim.claimantId === viewerId
      : claim.viewerRole === "REPORTER" && claim.reporter?.id === viewerId)
  )
    throw new ClaimHttpError(403);
  return claim;
}

export function claimError(error: unknown) {
  return error instanceof ClaimHttpError
    ? error.message
    : "Unable to confirm the claim. Check your connection and try again.";
}

export async function mutateClaim(
  path: string,
  viewerId: string,
  signal: AbortSignal,
  input: { proof: string } | { status: ClaimDecisionStatusValue },
) {
  try {
    const result = await requestClaim(
      path,
      viewerId,
      signal,
      "proof" in input ? "POST" : "PATCH",
      input,
    );
    if (!result) throw new Error();
    return result;
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof ClaimHttpError &&
        error.status < 500 &&
        error.status !== 409)
    )
      throw error;
    const actual = await requestClaim(path, viewerId, signal);
    if (!actual) throw error;
    return actual;
  }
}

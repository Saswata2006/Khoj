import type { ContactChannelValue } from "@/lib/contact-request-decision-ui";
import { validateSafeContactLink } from "@/lib/contact-disclosure-ui";

export type ClaimDisclosureState =
  | "NOT_SHARED"
  | "AVAILABLE"
  | "EXPIRED"
  | "REVOKED"
  | "CLOSED";

export interface ClaimDisclosureMetadata {
  status: ClaimDisclosureState;
  channel: ContactChannelValue | null;
  consentedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  canReveal: boolean;
  canShare: boolean;
  canRevoke: boolean;
}

export interface RevealedClaimContact {
  channel: ContactChannelValue;
  value: string;
  href: string;
  consentedAt: string;
  expiresAt: string;
}

const STATES = new Set<ClaimDisclosureState>([
  "NOT_SHARED",
  "AVAILABLE",
  "EXPIRED",
  "REVOKED",
  "CLOSED",
]);

function headers(viewerId: string) {
  return { "Content-Type": "application/json", "X-Khoj-Viewer": viewerId };
}

function basePath(claimId: string) {
  return `/api/claims/${encodeURIComponent(claimId)}/contact-disclosure`;
}

function parseMetadata(value: unknown): ClaimDisclosureMetadata | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.status !== "string" ||
    !STATES.has(row.status as ClaimDisclosureState) ||
    (row.channel !== null &&
      row.channel !== "PHONE" &&
      row.channel !== "WHATSAPP" &&
      row.channel !== "EMAIL") ||
    typeof row.canReveal !== "boolean" ||
    typeof row.canShare !== "boolean" ||
    typeof row.canRevoke !== "boolean"
  ) {
    return null;
  }
  for (const key of ["consentedAt", "expiresAt", "revokedAt"] as const) {
    if (row[key] !== null && typeof row[key] !== "string") return null;
  }
  return row as unknown as ClaimDisclosureMetadata;
}

async function payload(response: Response) {
  return response.json().catch(() => null) as Promise<Record<string, unknown> | null>;
}

function errorMessage(response: Response, body: Record<string, unknown> | null) {
  if (response.status < 500 && typeof body?.error === "string") return body.error;
  return "Unable to confirm recovery contact access. Check your connection and try again.";
}

export async function requestClaimDisclosureMetadata(
  claimId: string,
  viewerId: string,
  signal?: AbortSignal,
): Promise<ClaimDisclosureMetadata> {
  const response = await fetch(`${basePath(claimId)}?mode=metadata`, {
    cache: "no-store",
    signal,
    headers: headers(viewerId),
  });
  const body = await payload(response);
  if (!response.ok) throw new Error(errorMessage(response, body));
  const parsed = parseMetadata(body?.contactDisclosure);
  if (!parsed) throw new Error("Invalid recovery contact response.");
  return parsed;
}

export async function shareClaimDisclosure(
  claimId: string,
  viewerId: string,
  input: { channel: ContactChannelValue; value: string; consent: true },
  signal?: AbortSignal,
): Promise<ClaimDisclosureMetadata> {
  try {
    const response = await fetch(basePath(claimId), {
      method: "POST",
      cache: "no-store",
      signal,
      headers: headers(viewerId),
      body: JSON.stringify(input),
    });
    const body = await payload(response);
    if (!response.ok) throw new Error(errorMessage(response, body));
    const parsed = parseMetadata(body?.contactDisclosure);
    if (!parsed || parsed.status !== "AVAILABLE") throw new Error();
    return parsed;
  } catch (error) {
    if (signal?.aborted) throw error;
    const actual = await requestClaimDisclosureMetadata(claimId, viewerId, signal);
    if (actual.status === "AVAILABLE") return actual;
    throw error;
  }
}

export async function revealClaimContact(
  claimId: string,
  viewerId: string,
  signal?: AbortSignal,
): Promise<RevealedClaimContact> {
  const response = await fetch(basePath(claimId), {
    cache: "no-store",
    signal,
    headers: headers(viewerId),
  });
  const body = await payload(response);
  if (!response.ok) throw new Error(errorMessage(response, body));
  const value = body?.contactDisclosure;
  if (!value || typeof value !== "object") throw new Error("Invalid recovery contact response.");
  const row = value as Record<string, unknown>;
  if (
    (row.channel !== "PHONE" && row.channel !== "WHATSAPP" && row.channel !== "EMAIL") ||
    typeof row.value !== "string" ||
    typeof row.href !== "string" ||
    typeof row.consentedAt !== "string" ||
    typeof row.expiresAt !== "string" ||
    !validateSafeContactLink(row.channel, row.value, row.href)
  ) {
    throw new Error("Unsafe recovery contact response.");
  }
  return row as unknown as RevealedClaimContact;
}

export async function revokeClaimContact(
  claimId: string,
  viewerId: string,
): Promise<ClaimDisclosureMetadata> {
  try {
    const response = await fetch(basePath(claimId), {
      method: "DELETE",
      cache: "no-store",
      headers: headers(viewerId),
    });
    const body = await payload(response);
    if (!response.ok) throw new Error(errorMessage(response, body));
    const parsed = parseMetadata(body?.contactDisclosure);
    if (!parsed || !["REVOKED", "EXPIRED", "CLOSED"].includes(parsed.status)) {
      throw new Error();
    }
    return parsed;
  } catch (error) {
    const actual = await requestClaimDisclosureMetadata(claimId, viewerId);
    if (["REVOKED", "EXPIRED", "CLOSED"].includes(actual.status)) return actual;
    throw error;
  }
}

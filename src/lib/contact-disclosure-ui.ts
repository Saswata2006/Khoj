import type { ContactChannelValue } from "@/lib/contact-request-decision-ui";

export interface RevealedContact {
  channel: ContactChannelValue;
  value: string;
  href: string;
  consentedAt: string;
}

export type DisclosureActionResult =
  | { ok: true; disclosure: RevealedContact }
  | { ok: false; status: number; error: string; revoked?: boolean };

const E164 = /^\+[1-9]\d{7,14}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateContactValue(
  channel: ContactChannelValue,
  rawValue: string
): { valid: true; value: string } | { valid: false; error: string } {
  const value = rawValue.trim();
  if (!value) return { valid: false, error: "Enter the contact information to share." };
  if (channel === "EMAIL") {
    if (
      value.length > 254 ||
      /[\u0000-\u001F\u007F]/.test(value) ||
      !EMAIL.test(value)
    ) {
      return { valid: false, error: "Enter a valid email address." };
    }
    return { valid: true, value };
  }
  if (!E164.test(value)) {
    return {
      valid: false,
      error: "Use canonical E.164 format, for example +919876543210.",
    };
  }
  return { valid: true, value };
}

export function validateSafeContactLink(
  channel: ContactChannelValue,
  value: string,
  href: string
): boolean {
  const valid = validateContactValue(channel, value);
  if (!valid.valid) return false;
  if (channel === "PHONE") return href === `tel:${valid.value}`;
  if (channel === "WHATSAPP") {
    return href === `https://wa.me/${valid.value.slice(1)}`;
  }
  return href === `mailto:${encodeURIComponent(valid.value)}`;
}

function safeError(payload: unknown, status: number, fallback: string): string {
  if (status >= 500 || status < 400) return fallback;
  if (payload && typeof payload === "object") {
    const error = (payload as Record<string, unknown>).error;
    if (typeof error === "string" && error.length <= 240) return error;
  }
  return fallback;
}

export async function revealContactDisclosure(
  requestId: string,
  signal?: AbortSignal
): Promise<DisclosureActionResult> {
  try {
    const response = await fetch(
      `/api/contact-requests/${encodeURIComponent(requestId)}/contact-disclosure`,
      { method: "GET", cache: "no-store", signal }
    );
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const retry = response.headers.get("Retry-After");
      const suffix = response.status === 429 && retry ? ` Try again in ${retry} seconds.` : "";
      return {
        ok: false,
        status: response.status,
        revoked: response.status === 410,
        error:
          safeError(
            payload,
            response.status,
            "Unable to reveal contact information."
          ) + suffix,
      };
    }

    const raw =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).contactDisclosure
        : null;
    if (!raw || typeof raw !== "object") throw new Error("Invalid response");
    const record = raw as Record<string, unknown>;
    const channel = record.channel;
    const value = record.value;
    const href = record.href;
    const consentedAt = record.consentedAt;
    if (
      (channel !== "PHONE" && channel !== "WHATSAPP" && channel !== "EMAIL") ||
      typeof value !== "string" ||
      typeof href !== "string" ||
      typeof consentedAt !== "string" ||
      !validateSafeContactLink(channel, value, href)
    ) {
      throw new Error("Unsafe disclosure response");
    }
    return { ok: true, disclosure: { channel, value, href, consentedAt } };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { ok: false, status: 0, error: "Contact reveal cancelled." };
    }
    return {
      ok: false,
      status: 0,
      error: "Unable to reveal contact information. Check your connection and try again.",
    };
  }
}

export async function revokeContactDisclosureAccess(
  requestId: string
): Promise<{ ok: boolean; status: number; error?: string; confirmedRevoked?: boolean }> {
  try {
    const response = await fetch(
      `/api/contact-requests/${encodeURIComponent(requestId)}/contact-disclosure`,
      { method: "DELETE" }
    );
    const payload = await response.json().catch(() => null);
    if (response.ok) {
      const disclosure =
        payload && typeof payload === "object"
          ? (payload as Record<string, unknown>).contactDisclosure
          : null;
      if (
        disclosure &&
        typeof disclosure === "object" &&
        (disclosure as Record<string, unknown>).status === "REVOKED"
      ) {
        return { ok: true, status: response.status, confirmedRevoked: true };
      }
    }
    return {
      ok: false,
      status: response.status,
      error: safeError(
        payload,
        response.status,
        "Unable to revoke contact access."
      ),
    };
  } catch {
    return recoverRevocationState(requestId);
  }
}

export async function recoverRevocationState(
  requestId: string
): Promise<{ ok: boolean; status: number; error?: string; confirmedRevoked?: boolean }> {
  try {
    const response = await fetch(`/api/contact-requests/${encodeURIComponent(requestId)}`, {
      cache: "no-store",
    });
    const payload = await response.json().catch(() => null);
    const request =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>).contactRequest
        : null;
    const disclosure =
      request && typeof request === "object"
        ? (request as Record<string, unknown>).contactDisclosure
        : null;
    if (
      response.ok &&
      disclosure &&
      typeof disclosure === "object" &&
      (disclosure as Record<string, unknown>).status === "REVOKED"
    ) {
      return { ok: true, status: response.status, confirmedRevoked: true };
    }
    return {
      ok: false,
      status: response.status,
      error: "Revocation could not be confirmed. Refresh before trying again.",
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: "Revocation could not be confirmed. Check your connection and refresh.",
    };
  }
}

export function contactChannelLabel(channel: ContactChannelValue | null): string {
  if (channel === "WHATSAPP") return "WhatsApp";
  if (channel === "PHONE") return "Phone";
  if (channel === "EMAIL") return "Email";
  return "Contact";
}

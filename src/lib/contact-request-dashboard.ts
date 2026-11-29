import type { ContactStatus } from "@prisma/client";
import {
  DEFAULT_CONTACT_REQUEST_PAGE,
  type ContactRequestStatusValue,
} from "@/lib/validators/contact-request";

export type ContactRequestTab = "incoming" | "sent";
export type ContactRequestFilter = "ALL" | ContactRequestStatusValue;

export interface ContactRequestDashboardState {
  tab: ContactRequestTab;
  status: ContactRequestFilter;
  page: number;
}

type RawValue = string | string[] | undefined;

function firstValue(value: RawValue): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function parseContactRequestDashboardState(params: {
  tab?: RawValue;
  status?: RawValue;
  page?: RawValue;
}): ContactRequestDashboardState {
  const rawTab = firstValue(params.tab);
  const tab: ContactRequestTab = rawTab === "sent" ? "sent" : "incoming";

  const rawStatus = firstValue(params.status)?.toUpperCase();
  const status: ContactRequestFilter =
    rawStatus === "PENDING" ||
    rawStatus === "ACCEPTED" ||
    rawStatus === "REJECTED"
      ? rawStatus
      : "ALL";

  const rawPage = firstValue(params.page);
  const parsedPage = rawPage && /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;
  const page =
    Number.isSafeInteger(parsedPage) && parsedPage >= 1 && parsedPage <= 1000
      ? parsedPage
      : DEFAULT_CONTACT_REQUEST_PAGE;

  return { tab, status, page };
}

export function buildContactRequestDashboardHref(
  current: ContactRequestDashboardState,
  patch: Partial<ContactRequestDashboardState>
): string {
  const next = { ...current, ...patch };
  const search = new URLSearchParams();
  if (next.tab !== "incoming") search.set("tab", next.tab);
  if (next.status !== "ALL") search.set("status", next.status);
  if (next.page !== 1) search.set("page", String(next.page));
  const query = search.toString();
  return `/dashboard/contact-requests${query ? `?${query}` : ""}`;
}

export function contactRequestStatusLabel(status: ContactStatus): string {
  return status === "REJECTED"
    ? "Declined"
    : status.charAt(0) + status.slice(1).toLowerCase();
}

export function canDecideContactRequest(
  status: ContactStatus,
  listingStatus: "ACTIVE" | "SOLD" | "RESOLVED" | "REMOVED"
): boolean {
  return status === "PENDING" && listingStatus !== "REMOVED";
}

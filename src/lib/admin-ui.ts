import {
  ADMIN_MAX_PAGE,
  adminListingsQuerySchema,
  adminReportsQuerySchema,
  adminUsersQuerySchema,
  type AdminListingsQuery,
  type AdminReportsQuery,
  type AdminUsersQuery,
} from "@/lib/validators/admin";

type RawValue = string | string[] | undefined;
type RawParams = Record<string, RawValue>;

function first(value: RawValue): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function page(value: RawValue): number {
  const raw = first(value);
  if (!raw || !/^\d+$/.test(raw)) return 1;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= ADMIN_MAX_PAGE
    ? parsed
    : 1;
}

function enumValue<T extends string>(
  value: RawValue,
  allowed: readonly T[],
  fallback: T
): T {
  const normalized = first(value)?.toUpperCase();
  return normalized && (allowed as readonly string[]).includes(normalized)
    ? (normalized as T)
    : fallback;
}

function query(value: RawValue): string {
  return (first(value) ?? "").trim().slice(0, 80);
}

export function parseAdminUsersState(params: RawParams): AdminUsersQuery {
  return adminUsersQuerySchema.parse({
    q: query(params.q),
    role: enumValue(params.role, ["ALL", "USER", "ADMIN"], "ALL"),
    verified: enumValue(
      params.verified,
      ["ALL", "VERIFIED", "UNVERIFIED"],
      "ALL"
    ),
    page: page(params.page),
  });
}

export function parseAdminListingsState(params: RawParams): AdminListingsQuery {
  return adminListingsQuerySchema.parse({
    q: query(params.q),
    type: enumValue(params.type, ["ALL", "SALE", "LOST", "FOUND"], "ALL"),
    status: enumValue(
      params.status,
      ["ALL", "ACTIVE", "SOLD", "RESOLVED", "REMOVED"],
      "ALL"
    ),
    page: page(params.page),
  });
}

export function parseAdminReportsState(params: RawParams): AdminReportsQuery {
  return adminReportsQuerySchema.parse({
    q: query(params.q),
    status: enumValue(
      params.status,
      ["ALL", "PENDING", "REVIEWED", "DISMISSED"],
      "ALL"
    ),
    page: page(params.page),
  });
}

export function buildAdminHref(
  path: "/admin/users" | "/admin/listings" | "/admin/reports",
  state: Record<string, string | number>,
  pageNumber: number
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...state, page: pageNumber })) {
    const serialized = String(value);
    if (
      serialized === "" ||
      serialized === "ALL" ||
      (key === "page" && serialized === "1")
    ) {
      continue;
    }
    search.set(key, serialized);
  }
  const suffix = search.toString();
  return `${path}${suffix ? `?${suffix}` : ""}`;
}

export function formatAdminDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

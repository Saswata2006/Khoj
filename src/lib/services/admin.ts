import "server-only";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdmin } from "@/lib/authorization";
import {
  adminListingsQuerySchema,
  adminReportsQuerySchema,
  adminUsersQuerySchema,
  type AdminListingsQuery,
  type AdminReportsQuery,
  type AdminUsersQuery,
} from "@/lib/validators/admin";
import { matchReportReasonsForSearch } from "@/lib/validators/moderation";

type CountRow = { status: string; _count: { _all: number } };
type ListingCountRow = {
  type: string;
  status: string;
  _count: { _all: number };
};

export interface AdminActivityDayDTO {
  day: string;
  users: number;
  marketplaceListings: number;
  lostFoundPosts: number;
  contactRequests: number;
  claims: number;
  reports: number;
}

export interface AdminDashboardDTO {
  users: { registered: number; verified: number };
  marketplace: Record<"total" | "ACTIVE" | "SOLD" | "REMOVED", number>;
  lostFound: Record<"total" | "ACTIVE" | "RESOLVED" | "REMOVED", number>;
  actionable: { contactRequests: number; claims: number };
  reports: Record<"total" | "PENDING" | "REVIEWED" | "DISMISSED", number>;
  activity: AdminActivityDayDTO[];
}

interface ActivityRow {
  day: string | Date;
  users: number | bigint;
  marketplaceListings: number | bigint;
  lostFoundPosts: number | bigint;
  contactRequests: number | bigint;
  claims: number | bigint;
  reports: number | bigint;
}

function safeCount(value: number | bigint | undefined): number {
  const count = typeof value === "bigint" ? Number(value) : value ?? 0;
  return Number.isSafeInteger(count) && count >= 0 ? count : 0;
}

function countStatus(rows: CountRow[], status: string): number {
  return safeCount(rows.find((row) => row.status === status)?._count._all);
}

function countListings(
  rows: ListingCountRow[],
  types: readonly string[],
  status?: string
): number {
  return rows
    .filter((row) => types.includes(row.type) && (!status || row.status === status))
    .reduce((total, row) => total + safeCount(row._count._all), 0);
}

function pagination(page: number, limit: number, total: number) {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasPreviousPage: page > 1,
    hasNextPage: page < totalPages,
  };
}

export async function getAdminDashboard(): Promise<AdminDashboardDTO> {
  await requireAdmin();

  const [
    registered,
    verified,
    listingCounts,
    actionableContactRequests,
    actionableClaims,
    reportCounts,
    activityRows,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { emailVerified: true } }),
    prisma.listing.groupBy({
      by: ["type", "status"],
      _count: { _all: true },
    }),
    prisma.contactRequest.count({
      where: {
        status: "PENDING",
        listing: { type: "SALE", status: "ACTIVE" },
      },
    }),
    prisma.claim.count({
      where: {
        status: "PENDING",
        listing: {
          type: { in: ["LOST", "FOUND"] },
          status: "ACTIVE",
          claims: { none: { status: "APPROVED" } },
        },
      },
    }),
    prisma.report.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.$queryRaw<ActivityRow[]>(Prisma.sql`
      WITH days AS (
        SELECT generate_series(
          date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - interval '6 days',
          date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
          interval '1 day'
        )::date AS day
      ), activity AS (
        SELECT "createdAt"::date AS day, 'users' AS kind, count(*) AS count FROM "users" WHERE "createdAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - interval '7 days' GROUP BY 1
        UNION ALL SELECT "createdAt"::date, 'marketplace', count(*) FROM "listings" WHERE "type" = 'SALE' AND "createdAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - interval '7 days' GROUP BY 1
        UNION ALL SELECT "createdAt"::date, 'lost_found', count(*) FROM "listings" WHERE "type" IN ('LOST', 'FOUND') AND "createdAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - interval '7 days' GROUP BY 1
        UNION ALL SELECT "createdAt"::date, 'contact_requests', count(*) FROM "contact_requests" WHERE "createdAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - interval '7 days' GROUP BY 1
        UNION ALL SELECT "createdAt"::date, 'claims', count(*) FROM "claims" WHERE "createdAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - interval '7 days' GROUP BY 1
        UNION ALL SELECT "createdAt"::date, 'reports', count(*) FROM "reports" WHERE "createdAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - interval '7 days' GROUP BY 1
      )
      SELECT
        to_char(days.day, 'YYYY-MM-DD') AS day,
        COALESCE(sum(activity.count) FILTER (WHERE activity.kind = 'users'), 0)::bigint AS users,
        COALESCE(sum(activity.count) FILTER (WHERE activity.kind = 'marketplace'), 0)::bigint AS "marketplaceListings",
        COALESCE(sum(activity.count) FILTER (WHERE activity.kind = 'lost_found'), 0)::bigint AS "lostFoundPosts",
        COALESCE(sum(activity.count) FILTER (WHERE activity.kind = 'contact_requests'), 0)::bigint AS "contactRequests",
        COALESCE(sum(activity.count) FILTER (WHERE activity.kind = 'claims'), 0)::bigint AS claims,
        COALESCE(sum(activity.count) FILTER (WHERE activity.kind = 'reports'), 0)::bigint AS reports
      FROM days LEFT JOIN activity ON activity.day = days.day
      GROUP BY days.day ORDER BY days.day ASC
    `),
  ]);

  const typedListingCounts = listingCounts as ListingCountRow[];
  const typedReportCounts = reportCounts as CountRow[];

  return {
    users: { registered, verified },
    marketplace: {
      total: countListings(typedListingCounts, ["SALE"]),
      ACTIVE: countListings(typedListingCounts, ["SALE"], "ACTIVE"),
      SOLD: countListings(typedListingCounts, ["SALE"], "SOLD"),
      REMOVED: countListings(typedListingCounts, ["SALE"], "REMOVED"),
    },
    lostFound: {
      total: countListings(typedListingCounts, ["LOST", "FOUND"]),
      ACTIVE: countListings(typedListingCounts, ["LOST", "FOUND"], "ACTIVE"),
      RESOLVED: countListings(
        typedListingCounts,
        ["LOST", "FOUND"],
        "RESOLVED"
      ),
      REMOVED: countListings(
        typedListingCounts,
        ["LOST", "FOUND"],
        "REMOVED"
      ),
    },
    actionable: {
      contactRequests: actionableContactRequests,
      claims: actionableClaims,
    },
    reports: {
      total: typedReportCounts.reduce(
        (total, row) => total + safeCount(row._count._all),
        0
      ),
      PENDING: countStatus(typedReportCounts, "PENDING"),
      REVIEWED: countStatus(typedReportCounts, "REVIEWED"),
      DISMISSED: countStatus(typedReportCounts, "DISMISSED"),
    },
    activity: activityRows.map((row) => ({
      day:
        typeof row.day === "string"
          ? row.day
          : row.day.toISOString().slice(0, 10),
      users: safeCount(row.users),
      marketplaceListings: safeCount(row.marketplaceListings),
      lostFoundPosts: safeCount(row.lostFoundPosts),
      contactRequests: safeCount(row.contactRequests),
      claims: safeCount(row.claims),
      reports: safeCount(row.reports),
    })),
  };
}

export async function listAdminUsers(input: AdminUsersQuery) {
  await requireAdmin();
  const query = adminUsersQuerySchema.parse(input);
  const where: Prisma.UserWhereInput = {
    ...(query.q
      ? { name: { contains: query.q, mode: "insensitive" } }
      : {}),
    ...(query.role !== "ALL" ? { role: query.role } : {}),
    ...(query.verified !== "ALL"
      ? { emailVerified: query.verified === "VERIFIED" }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: {
        id: true,
        name: true,
        role: true,
        emailVerified: true,
        createdAt: true,
        _count: { select: { listings: true, claims: true, reports: true } },
      },
    }),
  ]);

  return {
    users: rows.map((row) => ({
      id: row.id,
      name: row.name?.trim() || "Unnamed member",
      role: row.role,
      emailVerified: row.emailVerified,
      createdAt: row.createdAt.toISOString(),
      counts: row._count,
    })),
    pagination: pagination(query.page, query.limit, total),
  };
}

export async function listAdminListings(input: AdminListingsQuery) {
  await requireAdmin();
  const query = adminListingsQuerySchema.parse(input);
  const where: Prisma.ListingWhereInput = {
    ...(query.q
      ? { title: { contains: query.q, mode: "insensitive" } }
      : {}),
    ...(query.type !== "ALL" ? { type: query.type } : {}),
    ...(query.status !== "ALL" ? { status: query.status } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.listing.count({ where }),
    prisma.listing.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        category: true,
        createdAt: true,
        user: { select: { id: true, name: true } },
        _count: {
          select: { reports: true, claims: true, contactRequests: true },
        },
      },
    }),
  ]);

  return {
    listings: rows.map((row) => ({
      id: row.id,
      title: row.title,
      type: row.type,
      status: row.status,
      category: row.category,
      createdAt: row.createdAt.toISOString(),
      owner: { id: row.user.id, name: row.user.name?.trim() || "Unnamed member" },
      counts: row._count,
    })),
    pagination: pagination(query.page, query.limit, total),
  };
}

export async function listAdminReports(input: AdminReportsQuery) {
  await requireAdmin();
  const query = adminReportsQuerySchema.parse(input);
  const matchingReasons = query.q ? matchReportReasonsForSearch(query.q) : [];
  const where: Prisma.ReportWhereInput = {
    ...(query.q
      ? {
          OR: [
            ...(matchingReasons.length > 0
              ? [{ reason: { in: matchingReasons } }]
              : []),
            { legacyReason: { contains: query.q, mode: "insensitive" } },
            { listing: { title: { contains: query.q, mode: "insensitive" } } },
          ],
        }
      : {}),
    ...(query.status !== "ALL" ? { status: query.status } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.report.count({ where }),
    prisma.report.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: {
        id: true,
        reason: true,
        status: true,
        createdAt: true,
        reporter: { select: { id: true, name: true } },
        listing: {
          select: { id: true, title: true, type: true, status: true },
        },
      },
    }),
  ]);

  return {
    reports: rows.map((row) => ({
      id: row.id,
      reason: row.reason,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      reporter: {
        id: row.reporter.id,
        name: row.reporter.name?.trim() || "Unnamed member",
      },
      listing: row.listing,
    })),
    pagination: pagination(query.page, query.limit, total),
  };
}

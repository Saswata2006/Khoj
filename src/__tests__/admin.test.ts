import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/authorization", () => ({
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/prisma", () => {
  const client = {
    user: { count: vi.fn(), findMany: vi.fn() },
    listing: { count: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    contactRequest: { count: vi.fn() },
    claim: { count: vi.fn() },
    report: { count: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    $queryRaw: vi.fn(),
  };
  return { default: client, prisma: client };
});

import prisma from "@/lib/prisma";
import { requireAdmin } from "@/lib/authorization";
import {
  getAdminDashboard,
  listAdminListings,
  listAdminReports,
  listAdminUsers,
} from "@/lib/services/admin";
import {
  buildAdminHref,
  parseAdminListingsState,
  parseAdminReportsState,
  parseAdminUsersState,
} from "@/lib/admin-ui";

const admin = {
  id: "admin_1",
  name: "Admin",
  email: "admin@example.com",
  role: "ADMIN",
};

describe("admin authorization and metrics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireAdmin).mockResolvedValue(admin as never);
  });

  it("enforces admin authorization before dashboard data access", async () => {
    vi.mocked(requireAdmin).mockRejectedValueOnce(new Error("forbidden"));
    await expect(getAdminDashboard()).rejects.toThrow("forbidden");
    expect(prisma.user.count).not.toHaveBeenCalled();
  });

  it("maps real aggregate rows and seven-day creation activity accurately", async () => {
    vi.mocked(prisma.user.count)
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(8);
    vi.mocked(prisma.listing.groupBy).mockResolvedValueOnce([
      { type: "SALE", status: "ACTIVE", _count: { _all: 4 } },
      { type: "SALE", status: "SOLD", _count: { _all: 2 } },
      { type: "SALE", status: "REMOVED", _count: { _all: 1 } },
      { type: "LOST", status: "ACTIVE", _count: { _all: 3 } },
      { type: "FOUND", status: "RESOLVED", _count: { _all: 2 } },
    ] as never);
    vi.mocked(prisma.contactRequest.count).mockResolvedValueOnce(3);
    vi.mocked(prisma.claim.count).mockResolvedValueOnce(2);
    vi.mocked(prisma.report.groupBy).mockResolvedValueOnce([
      { status: "PENDING", _count: { _all: 5 } },
      { status: "REVIEWED", _count: { _all: 1 } },
    ] as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
      {
        day: "2026-11-30",
        users: 1,
        marketplaceListings: 2,
        lostFoundPosts: 3,
        contactRequests: 4,
        claims: 5,
        reports: 6,
      },
    ]);

    const result = await getAdminDashboard();
    expect(result).toMatchObject({
      users: { registered: 12, verified: 8 },
      marketplace: { total: 7, ACTIVE: 4, SOLD: 2, REMOVED: 1 },
      lostFound: { total: 5, ACTIVE: 3, RESOLVED: 2, REMOVED: 0 },
      actionable: { contactRequests: 3, claims: 2 },
      reports: { total: 6, PENDING: 5, REVIEWED: 1, DISMISSED: 0 },
    });
    expect(result.activity[0]).toMatchObject({ claims: 5, reports: 6 });
    expect(prisma.contactRequest.count).toHaveBeenCalledWith({
      where: { status: "PENDING", listing: { type: "SALE", status: "ACTIVE" } },
    });
    expect(prisma.claim.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: "PENDING" }),
    });
  });
});

describe("privacy-minimal admin management queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireAdmin).mockResolvedValue(admin as never);
  });

  it("filters and paginates users without selecting authentication email or private profile data", async () => {
    vi.mocked(prisma.user.count).mockResolvedValueOnce(21);
    vi.mocked(prisma.user.findMany).mockResolvedValueOnce([
      {
        id: "user_1",
        name: "Member",
        role: "USER",
        emailVerified: true,
        createdAt: new Date("2026-11-30T00:00:00Z"),
        _count: { listings: 2, claims: 1, reports: 0 },
      },
    ] as never);
    const result = await listAdminUsers({ q: "mem", role: "USER", verified: "VERIFIED", page: 2, limit: 20 });
    const call = vi.mocked(prisma.user.findMany).mock.calls[0][0];
    expect(call).toMatchObject({
      where: { name: { contains: "mem", mode: "insensitive" }, role: "USER", emailVerified: true },
      skip: 20,
      take: 20,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    expect(JSON.stringify(call?.select)).not.toMatch(/"email"|sessions|accounts|hostelBlock|location/);
    expect(result.pagination).toMatchObject({ page: 2, total: 21, totalPages: 2 });
  });

  it("projects listing summaries without descriptions, locations, proof, or disclosures", async () => {
    vi.mocked(prisma.listing.count).mockResolvedValueOnce(1);
    vi.mocked(prisma.listing.findMany).mockResolvedValueOnce([
      {
        id: "listing_1", title: "Bike", type: "SALE", status: "ACTIVE", category: "CYCLES",
        createdAt: new Date("2026-11-30T00:00:00Z"), user: { id: "user_1", name: "Seller" },
        _count: { reports: 0, claims: 0, contactRequests: 2 },
      },
    ] as never);
    await listAdminListings({ q: "bike", type: "SALE", status: "ACTIVE", page: 1, limit: 20 });
    const call = vi.mocked(prisma.listing.findMany).mock.calls[0][0];
    expect(call?.where).toEqual({ title: { contains: "bike", mode: "insensitive" }, type: "SALE", status: "ACTIVE" });
    expect(JSON.stringify(call?.select)).not.toMatch(/description|location|proof|disclosure|email|encrypted/i);
  });

  it("projects report queue metadata without report descriptions or reporter email and uses enum-safe search", async () => {
    vi.mocked(prisma.report.count).mockResolvedValueOnce(1);
    vi.mocked(prisma.report.findMany).mockResolvedValueOnce([
      {
        id: "report_1", reason: "PROHIBITED_ITEM", status: "PENDING", createdAt: new Date("2026-11-30T00:00:00Z"),
        reporter: { id: "user_1", name: "Reporter" }, listing: { id: "listing_1", title: "Item", type: "SALE", status: "ACTIVE" },
      },
    ] as never);
    const result = await listAdminReports({ q: "prohibited", status: "PENDING", page: 1, limit: 20 });
    const call = vi.mocked(prisma.report.findMany).mock.calls[0][0];
    expect(call?.where).toMatchObject({ status: "PENDING", OR: expect.any(Array) });
    const orClauses = (call?.where as { OR: Array<Record<string, unknown>> }).OR;
    expect(orClauses).toEqual(
      expect.arrayContaining([
        { reason: { in: ["PROHIBITED_ITEM"] } },
        { legacyReason: { contains: "prohibited", mode: "insensitive" } },
        { listing: { title: { contains: "prohibited", mode: "insensitive" } } },
      ])
    );
    expect(JSON.stringify(call?.select)).not.toMatch(/description|email|proof|contact|encrypted/i);
    expect(result.reports[0]).toMatchObject({ reason: "PROHIBITED_ITEM", status: "PENDING" });
  });

  it("enforces authorization independently for every management entry point", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new Error("forbidden"));
    await expect(listAdminUsers({ q: "", role: "ALL", verified: "ALL", page: 1, limit: 20 })).rejects.toThrow("forbidden");
    await expect(listAdminListings({ q: "", type: "ALL", status: "ALL", page: 1, limit: 20 })).rejects.toThrow("forbidden");
    await expect(listAdminReports({ q: "", status: "ALL", page: 1, limit: 20 })).rejects.toThrow("forbidden");
  });
});

describe("admin URL state", () => {
  it("normalizes invalid filters, duplicate values, and unsafe pages", () => {
    expect(parseAdminUsersState({ role: "owner", verified: ["VERIFIED", "ALL"], page: "0" })).toMatchObject({ role: "ALL", verified: "ALL", page: 1 });
    expect(parseAdminListingsState({ type: "found", status: "resolved", page: "2" })).toMatchObject({ type: "FOUND", status: "RESOLVED", page: 2 });
    expect(parseAdminReportsState({ status: "pending", q: "  spam  " })).toMatchObject({ status: "PENDING", q: "spam" });
  });

  it("builds deterministic pagination links while omitting default filters", () => {
    expect(buildAdminHref("/admin/listings", { q: "bike", type: "SALE", status: "ALL" }, 2)).toBe("/admin/listings?q=bike&type=SALE&page=2");
  });
});

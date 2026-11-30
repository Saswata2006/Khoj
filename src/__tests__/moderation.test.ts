import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockTx = {
  listing: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  report: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  moderationAction: {
    create: vi.fn(),
  },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
};

vi.mock("@/lib/prisma", () => {
  const client = {
    listing: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    report: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    moderationAction: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    contactRequest: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    claim: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    claimDisclosure: {
      findMany: vi.fn(),
    },
    rateLimit: {
      findUnique: vi.fn(),
      deleteMany: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(
      async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)
    ),
  };
  return { default: client, prisma: client };
});

vi.mock("@/lib/authorization", async () => {
  const { AuthorizationError, isAuthorizationError } = await vi.importActual<
    typeof import("@/lib/authorization")
  >("@/lib/authorization");
  return {
    getCurrentUser: vi.fn(),
    requireUser: vi.fn(),
    requireAdmin: vi.fn(),
    AuthorizationError,
    isAuthorizationError,
  };
});

vi.mock("next/navigation", () => ({
  useRouter: vi.fn(() => ({
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
  })),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children?: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...props }, children),
}));

vi.mock("@/lib/cloudinary", () => ({
  deleteCloudinaryAsset: vi.fn(),
  uploadMarketplaceImage: vi.fn(),
  getCloudinaryEnvironment: vi.fn(() => "test"),
  getCloudinaryPublicDeliveryPolicy: vi.fn(() => ({})),
}));

import prisma from "@/lib/prisma";
import {
  AuthorizationError,
  requireAdmin,
  requireUser,
} from "@/lib/authorization";
import { deleteCloudinaryAsset } from "@/lib/cloudinary";
import { POST as postReportRoute } from "@/app/api/reports/route";
import {
  GET as getAdminReportRoute,
  PATCH as patchAdminReportRoute,
} from "@/app/api/admin/reports/[id]/route";
import { POST as postAdminRemoveListingRoute } from "@/app/api/admin/listings/[id]/remove/route";
import { GET as getAdminModerationActionsRoute } from "@/app/api/admin/moderation-actions/route";
import { getContactRequestCounts } from "@/lib/services/contact-requests";
import { getUserNotifications } from "@/lib/services/notifications";
import { describeNotificationActivity } from "@/lib/notifications-ui";
import { submitAdminReportDecision } from "@/lib/moderation-ui";
import { ReportListingDialog } from "@/components/moderation/ReportListingDialog";
import { AdminReportReviewDialog } from "@/components/admin/AdminReportReviewDialog";
import { AdminListingModerationDialog } from "@/components/admin/AdminListingModerationDialog";

const reporterUser = {
  id: "usr_reporter_1",
  name: "Reporter One",
  email: "reporter@example.com",
  role: "USER",
};

const adminUser = {
  id: "usr_admin_1",
  name: "Mod Admin",
  email: "admin@example.com",
  role: "ADMIN",
};

const validListingId = "lst_target_123456";
const validReportId = "rpt_target_123456";

function allowRateLimits() {
  vi.mocked(prisma.$queryRaw).mockResolvedValue([
    { count: 1, windowStart: new Date(), lastAttemptAt: new Date() },
  ]);
}

describe("Day 7 Phase B2 — Report Submission & Validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    allowRateLimits();
    vi.mocked(requireUser).mockResolvedValue(reporterUser as never);
    vi.mocked(requireAdmin).mockResolvedValue(adminUser as never);
  });

  it("rejects unauthenticated report submission with 401 and no-store header", async () => {
    vi.mocked(requireUser).mockRejectedValueOnce(
      new AuthorizationError("Authentication required.", 401)
    );

    const res = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "SCAM_OR_FRAUD",
        }),
      })
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("enforces reportable listing statuses, blocks self-reporting, and hides REMOVED listings", async () => {
    // Missing / REMOVED -> 404
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: validListingId,
      userId: "usr_owner_1",
      type: "SALE",
      status: "REMOVED",
    } as never);
    const removedRes = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "SCAM_OR_FRAUD",
        }),
      })
    );
    expect(removedRes.status).toBe(404);

    // Self-report -> 400
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: validListingId,
      userId: reporterUser.id,
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    const selfRes = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "SPAM_OR_DUPLICATE",
        }),
      })
    );
    expect(selfRes.status).toBe(400);

    // SOLD SALE and RESOLVED LOST listings are reportable -> 201
    for (const target of [
      { type: "SALE", status: "SOLD" },
      { type: "LOST", status: "RESOLVED" },
    ]) {
      vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
        id: validListingId,
        userId: "usr_owner_1",
        ...target,
      } as never);
      vi.mocked(mockTx.report.findUnique).mockResolvedValueOnce(null);
      vi.mocked(mockTx.report.create).mockResolvedValueOnce({
        id: validReportId,
        listingId: validListingId,
        reason: "SCAM_OR_FRAUD",
        status: "PENDING",
        createdAt: new Date("2026-11-30T10:00:00Z"),
      } as never);

      const okRes = await postReportRoute(
        new Request("https://khoj.local/api/reports", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            listingId: validListingId,
            reason: "SCAM_OR_FRAUD",
          }),
        })
      );
      expect(okRes.status).toBe(201);
      expect(okRes.headers.get("cache-control")).toContain("no-store");
    }
  });

  it("blocks duplicate reports (409), enforces rate limits (429), and validates descriptions/mass assignment", async () => {
    // Mass assignment rejected
    const massAssignRes = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "SCAM_OR_FRAUD",
          status: "REVIEWED",
        }),
      })
    );
    expect(massAssignRes.status).toBe(400);

    // OTHER requires >= 10 char description
    const shortOtherRes = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "OTHER",
          description: "too short",
        }),
      })
    );
    expect(shortOtherRes.status).toBe(400);

    // Control character rejected
    const controlCharRes = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "HARASSMENT_OR_ABUSE",
          description: "Bad\u0007text",
        }),
      })
    );
    expect(controlCharRes.status).toBe(400);

    // Oversized body rejected 413
    const hugeRes = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "SPAM_OR_DUPLICATE",
          description: "a".repeat(20_000),
        }),
      })
    );
    expect(hugeRes.status).toBe(413);

    // Duplicate report -> 409
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: validListingId,
      userId: "usr_owner_1",
      type: "SALE",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.report.findUnique).mockResolvedValueOnce({
      id: validReportId,
    } as never);
    const dupRes = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "SCAM_OR_FRAUD",
        }),
      })
    );
    expect(dupRes.status).toBe(409);

    // Rate limit exceeded -> 429 + Retry-After
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([]);
    vi.mocked(prisma.rateLimit.findUnique).mockResolvedValueOnce({
      windowStart: new Date(),
      lastAttemptAt: new Date(),
      count: 10,
    } as never);
    const limitedRes = await postReportRoute(
      new Request("https://khoj.local/api/reports", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "203.0.113.10",
        },
        body: JSON.stringify({
          listingId: validListingId,
          reason: "SCAM_OR_FRAUD",
        }),
      })
    );
    expect(limitedRes.status).toBe(429);
    expect(Number(limitedRes.headers.get("retry-after"))).toBeGreaterThanOrEqual(
      1
    );
  });
});

describe("Day 7 Phase B2 — Admin Moderation, Locking & Atomic Disclosure Invalidation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.mocked(requireAdmin).mockResolvedValue(adminUser as never);
  });

  it("enforces requireAdmin() across all protected admin moderation endpoints", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(
      new AuthorizationError("Admin access required.", 403)
    );

    const getRes = await getAdminReportRoute(
      new Request(`https://khoj.local/api/admin/reports/${validReportId}`),
      { params: Promise.resolve({ id: validReportId }) }
    );
    expect(getRes.status).toBe(403);

    const patchRes = await patchAdminReportRoute(
      new Request(`https://khoj.local/api/admin/reports/${validReportId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "DISMISS",
          reason: "No policy violation found.",
        }),
      }),
      { params: Promise.resolve({ id: validReportId }) }
    );
    expect(patchRes.status).toBe(403);

    const removeRes = await postAdminRemoveListingRoute(
      new Request(
        `https://khoj.local/api/admin/listings/${validListingId}/remove`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            reason: "Prohibited item removed.",
            confirmRemoval: true,
          }),
        }
      ),
      { params: Promise.resolve({ id: validListingId }) }
    );
    expect(removeRes.status).toBe(403);

    const auditRes = await getAdminModerationActionsRoute(
      new Request("https://khoj.local/api/admin/moderation-actions")
    );
    expect(auditRes.status).toBe(403);
  });

  it("projects admin report detail without Claim.proof, disclosures, or email", async () => {
    vi.mocked(prisma.report.findUnique).mockResolvedValueOnce({
      id: validReportId,
      reason: "SCAM_OR_FRAUD",
      legacyReason: null,
      description: "Asking for advance UPI before meetup.",
      status: "PENDING",
      createdAt: new Date("2026-11-30T09:00:00Z"),
      updatedAt: new Date("2026-11-30T09:00:00Z"),
      decidedAt: null,
      decidedBy: null,
      reporter: { id: "usr_rep", name: "Ananya" },
      listing: {
        id: validListingId,
        title: "Cheap Laptop",
        type: "SALE",
        status: "ACTIVE",
        category: "ELECTRONICS",
        createdAt: new Date("2026-11-29T09:00:00Z"),
        user: { id: "usr_owner", name: "Rohan" },
        _count: { reports: 2, claims: 0, contactRequests: 3 },
      },
    } as never);
    vi.mocked(prisma.report.count).mockResolvedValueOnce(2);
    vi.mocked(prisma.moderationAction.findMany).mockResolvedValueOnce([]);

    const res = await getAdminReportRoute(
      new Request(`https://khoj.local/api/admin/reports/${validReportId}`),
      { params: Promise.resolve({ id: validReportId }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.report.description).toBe("Asking for advance UPI before meetup.");
    const selectJson = JSON.stringify(
      vi.mocked(prisma.report.findUnique).mock.calls[0]?.[0]?.select ?? {}
    );
    expect(selectJson).not.toMatch(/proof|encrypted|email|hostelBlock|location/i);
  });

  it("requires confirmRemoval: true, blocks terminal report re-decisions, and maps P2034 concurrency conflicts", async () => {
    // Missing confirmRemoval -> 400
    const missingConfirm = await patchAdminReportRoute(
      new Request(`https://khoj.local/api/admin/reports/${validReportId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "REMOVE_LISTING",
          reason: "Confirmed prohibited listing.",
        }),
      }),
      { params: Promise.resolve({ id: validReportId }) }
    );
    expect(missingConfirm.status).toBe(400);

    // Terminal report cannot be decided again -> 409
    vi.mocked(mockTx.$queryRaw).mockResolvedValueOnce([
      { id: validReportId, listingId: validListingId, status: "DISMISSED" },
    ]);
    const terminalRes = await patchAdminReportRoute(
      new Request(`https://khoj.local/api/admin/reports/${validReportId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "RESOLVE_NO_REMOVAL",
          reason: "Attempting duplicate review.",
        }),
      }),
      { params: Promise.resolve({ id: validReportId }) }
    );
    expect(terminalRes.status).toBe(409);

    // Concurrent P2034 -> 409
    vi.mocked(prisma.$transaction).mockRejectedValueOnce(
      Object.assign(new Error("Serialization conflict"), { code: "P2034" })
    );
    const conflictRes = await postAdminRemoveListingRoute(
      new Request(
        `https://khoj.local/api/admin/listings/${validListingId}/remove`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            reason: "Confirmed prohibited item.",
            confirmRemoval: true,
          }),
        }
      ),
      { params: Promise.resolve({ id: validListingId }) }
    );
    expect(conflictRes.status).toBe(409);
  });

  it("atomically removes SALE/FOUND listings in listing-first lock order, erases disclosures, updates pending reports, logs audit, and skips Cloudinary deletion", async () => {
    const dbNow = new Date("2026-11-30T12:00:00Z");

    for (const listingType of ["SALE", "FOUND"] as const) {
      vi.clearAllMocks();
      vi.mocked(requireAdmin).mockResolvedValue(adminUser as never);

      vi.mocked(mockTx.$queryRaw)
        // 1. Lock listing FIRST (FOR UPDATE OF l)
        .mockResolvedValueOnce([
          {
            id: validListingId,
            userId: "usr_owner_1",
            type: listingType,
            status: "ACTIVE",
          },
        ])
        // 2. Lock report SECOND (FOR UPDATE OF r)
        .mockResolvedValueOnce([
          {
            id: validReportId,
            listingId: validListingId,
            status: "PENDING",
          },
        ])
        // 3. databaseNow
        .mockResolvedValueOnce([{ now: dbNow }]);

      vi.mocked(mockTx.listing.update).mockResolvedValueOnce({
        id: validListingId,
        status: "REMOVED",
      } as never);
      vi.mocked(mockTx.$executeRaw).mockResolvedValueOnce(2);
      vi.mocked(mockTx.report.updateMany).mockResolvedValueOnce({ count: 3 });
      vi.mocked(mockTx.moderationAction.create).mockResolvedValueOnce({
        id: "mod_1",
        actionType: "REMOVE_LISTING",
        previousListingStatus: "ACTIVE",
        resultingListingStatus: "REMOVED",
        previousReportStatus: "PENDING",
        resultingReportStatus: "REVIEWED",
        reason: "Confirmed counterfeit or prohibited listing.",
        reportId: validReportId,
        createdAt: dbNow,
        actor: { id: adminUser.id, name: adminUser.name },
        listing: {
          id: validListingId,
          title: "Flagged Item",
          type: listingType,
          status: "REMOVED",
        },
      } as never);

      const res = await patchAdminReportRoute(
        new Request(`https://khoj.local/api/admin/reports/${validReportId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "REMOVE_LISTING",
            reason: "Confirmed counterfeit or prohibited listing.",
            confirmRemoval: true,
          }),
        }),
        { params: Promise.resolve({ id: validReportId }) }
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.listing.status).toBe("REMOVED");
      expect(body.report.status).toBe("REVIEWED");
      expect(body.resolvedPendingReportsCount).toBe(3);

      // Verify listing lock acquired BEFORE report lock
      const firstLockSql = String(
        vi.mocked(mockTx.$queryRaw).mock.calls[0]?.[0]?.join(" ") ?? ""
      );
      const secondLockSql = String(
        vi.mocked(mockTx.$queryRaw).mock.calls[1]?.[0]?.join(" ") ?? ""
      );
      expect(firstLockSql).toContain('FROM "listings" l');
      expect(firstLockSql).toContain("FOR UPDATE OF l");
      expect(secondLockSql).toContain('FROM "reports" r');
      expect(secondLockSql).toContain("FOR UPDATE OF r");

      // Verify bulk disclosure ciphertext erasure
      const disclosureSql = String(
        vi.mocked(mockTx.$executeRaw).mock.calls[0]?.[0]?.join(" ") ?? ""
      );
      expect(disclosureSql).toContain(
        listingType === "SALE" ? '"contact_disclosures"' : '"claim_disclosures"'
      );
      expect(disclosureSql).toContain('"encryptedValue" = NULL');
      expect(disclosureSql).toContain('"encryptionIv" = NULL');
      expect(disclosureSql).toContain('"encryptionTag" = NULL');

      // Verify all PENDING reports on listing transitioned to REVIEWED
      expect(mockTx.report.updateMany).toHaveBeenCalledWith({
        where: { listingId: validListingId, status: "PENDING" },
        data: {
          status: "REVIEWED",
          decidedAt: dbNow,
          decidedById: adminUser.id,
        },
      });

      // Verify no automatic Cloudinary asset deletion
      expect(deleteCloudinaryAsset).not.toHaveBeenCalled();
    }
  });

  it("propagates transaction rollback if audit creation fails", async () => {
    const dbNow = new Date("2026-11-30T12:00:00Z");
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([
        {
          id: validListingId,
          userId: "usr_owner_1",
          type: "SALE",
          status: "ACTIVE",
        },
      ])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.listing.update).mockResolvedValueOnce({
      id: validListingId,
      status: "REMOVED",
    } as never);
    vi.mocked(mockTx.$executeRaw).mockResolvedValueOnce(1);
    vi.mocked(mockTx.report.updateMany).mockResolvedValueOnce({ count: 1 });
    vi.mocked(mockTx.moderationAction.create).mockRejectedValueOnce(
      new Error("Audit insert failed")
    );

    const res = await postAdminRemoveListingRoute(
      new Request(
        `https://khoj.local/api/admin/listings/${validListingId}/remove`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            reason: "Prohibited listing confirmed.",
            confirmRemoval: true,
          }),
        }
      ),
      { params: Promise.resolve({ id: validListingId }) }
    );
    expect(res.status).toBe(500);
  });
});

describe("Day 7 Phase B2 — Pending Counts, Moderation Notifications & UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("excludes REMOVED listings from incomingPending while preserving ACTIVE, SOLD decline-only, and outgoingPending counts", async () => {
    vi.mocked(prisma.contactRequest.count)
      .mockResolvedValueOnce(2) // incomingPending (ACTIVE + SOLD, excluding REMOVED)
      .mockResolvedValueOnce(6) // incomingTotal
      .mockResolvedValueOnce(3) // outgoingPending (historical preserved)
      .mockResolvedValueOnce(1) // outgoingAccepted
      .mockResolvedValueOnce(4); // outgoingTotal

    const counts = await getContactRequestCounts("usr_seller_1");
    expect(counts.incomingPending).toBe(2);
    expect(counts.outgoingPending).toBe(3);

    expect(prisma.contactRequest.count).toHaveBeenNthCalledWith(1, {
      where: {
        status: "PENDING",
        listing: {
          userId: "usr_seller_1",
          type: "SALE",
          status: { not: "REMOVED" },
        },
      },
    });
    expect(prisma.contactRequest.count).toHaveBeenNthCalledWith(3, {
      where: {
        requesterId: "usr_seller_1",
        status: "PENDING",
        listing: { type: "SALE" },
      },
    });
  });

  it("derives owner LISTING_MODERATED and reporter REPORT_RESOLVED notifications without leaking reporter or internal reason", async () => {
    vi.mocked(prisma.contactRequest.count).mockResolvedValue(0);
    vi.mocked(prisma.claim.count).mockResolvedValue(0);
    vi.mocked(prisma.contactRequest.findMany).mockResolvedValue([]);
    vi.mocked(prisma.claim.findMany).mockResolvedValue([]);
    vi.mocked(prisma.claimDisclosure.findMany).mockResolvedValue([]);

    const modTime = new Date("2026-11-30T11:00:00Z");
    const decidedTime = new Date("2026-11-30T10:00:00Z");

    vi.mocked(prisma.moderationAction.findMany).mockResolvedValueOnce([
      {
        id: "mod_owner_1",
        listingId: "lst_owned",
        createdAt: modTime,
        listing: {
          id: "lst_owned",
          userId: "usr_viewer",
          title: "Removed Bike",
          type: "SALE",
          status: "REMOVED",
        },
      },
    ] as never);

    vi.mocked(prisma.report.findMany).mockResolvedValueOnce([
      {
        id: "rpt_reviewed",
        listingId: "lst_other_1",
        reporterId: "usr_viewer",
        status: "REVIEWED",
        decidedAt: decidedTime,
        createdAt: new Date("2026-11-30T08:00:00Z"),
        listing: {
          id: "lst_other_1",
          userId: "usr_other",
          title: "Reviewed Listing",
          type: "FOUND",
          status: "REMOVED",
        },
      },
      {
        id: "rpt_legacy_dismissed",
        listingId: "lst_other_2",
        reporterId: "usr_viewer",
        status: "DISMISSED",
        decidedAt: null, // legacy null timestamp preserved honestly
        createdAt: new Date("2026-11-28T08:00:00Z"),
        listing: {
          id: "lst_other_2",
          userId: "usr_other",
          title: "Dismissed Listing",
          type: "SALE",
          status: "ACTIVE",
        },
      },
    ] as never);

    const feed = await getUserNotifications("usr_viewer", {
      category: "MODERATION",
    });

    expect(feed.notifications).toHaveLength(3);
    const modSelectStr = JSON.stringify(
      vi.mocked(prisma.moderationAction.findMany).mock.calls[0]?.[0]?.select ?? {}
    );
    expect(modSelectStr).not.toMatch(/reason|actor|reporter/i);

    const moderatedItem = feed.notifications.find(
      (n) => n.type === "LISTING_MODERATED"
    );
    expect(moderatedItem?.occurredAt).toBe(modTime.toISOString());
    expect(moderatedItem?.actorName).toBeNull();
    expect(describeNotificationActivity(moderatedItem!).summary).toContain(
      "community policy guidelines"
    );

    const reviewedReportItem = feed.notifications.find(
      (n) => n.id === "rpt_reviewed:report-reviewed"
    );
    expect(describeNotificationActivity(reviewedReportItem!).title).toBe(
      "Report reviewed"
    );

    const dismissedReportItem = feed.notifications.find(
      (n) => n.id === "rpt_legacy_dismissed:report-dismissed"
    );
    expect(dismissedReportItem?.occurredAt).toBeNull();
    expect(describeNotificationActivity(dismissedReportItem!)).toMatchObject({
      title: "Report dismissed",
      timestampLabel: "Date unavailable",
    });
  });

  it("renders ReportListingDialog, AdminReportReviewDialog, and AdminListingModerationDialog cleanly and recovers state on ambiguous PATCH error", async () => {
    const anonHtml = renderToStaticMarkup(
      React.createElement(ReportListingDialog, {
        listingId: validListingId,
        listingTitle: "Study Desk",
        listingType: "SALE",
        isAuthenticated: false,
        isOwner: false,
        initialHasReported: false,
        redirectTo: `/marketplace/${validListingId}`,
      })
    );
    expect(anonHtml).toContain("Sign in to report this listing");
    expect(anonHtml).toContain(
      `/login?redirectTo=${encodeURIComponent(`/marketplace/${validListingId}`)}`
    );

    const reportedHtml = renderToStaticMarkup(
      React.createElement(ReportListingDialog, {
        listingId: validListingId,
        listingTitle: "Study Desk",
        listingType: "LOST",
        isAuthenticated: true,
        isOwner: false,
        initialHasReported: true,
        redirectTo: `/lost-found/${validListingId}`,
      })
    );
    expect(reportedHtml).toContain("You reported this post");

    const ownerHtml = renderToStaticMarkup(
      React.createElement(ReportListingDialog, {
        listingId: validListingId,
        listingTitle: "Study Desk",
        listingType: "SALE",
        isAuthenticated: true,
        isOwner: true,
        initialHasReported: false,
        redirectTo: `/marketplace/${validListingId}`,
      })
    );
    expect(ownerHtml).toBe("");

    const reviewBtnHtml = renderToStaticMarkup(
      React.createElement(AdminReportReviewDialog, {
        reportId: validReportId,
        status: "PENDING",
      })
    );
    expect(reviewBtnHtml).toContain("Review");

    const moderateBtnHtml = renderToStaticMarkup(
      React.createElement(AdminListingModerationDialog, {
        listing: {
          id: validListingId,
          title: "Study Desk",
          type: "SALE",
          status: "ACTIVE",
          owner: { id: "usr_owner", name: "Rohan" },
        },
      })
    );
    expect(moderateBtnHtml).toContain("Moderate");

    // Ambiguous 500 on PATCH performs read-only GET recovery instead of retrying PATCH
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Server error" }), { status: 500 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            report: { status: "REVIEWED" },
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    const recoveryResult = await submitAdminReportDecision(validReportId, {
      action: "RESOLVE_NO_REMOVAL",
      reason: "Confirmed resolved by owner.",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `/api/admin/reports/${validReportId}`,
      expect.objectContaining({ method: "GET" })
    );
    expect(recoveryResult.recoveredState).toBe(true);
    expect(recoveryResult.shouldRefresh).toBe(true);
  });
});

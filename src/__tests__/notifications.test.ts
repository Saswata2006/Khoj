import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/prisma", () => {
  const contactRequest = {
    findMany: vi.fn(),
    count: vi.fn(),
  };
  return {
    default: { contactRequest },
    prisma: { contactRequest },
  };
});

vi.mock("@/lib/authorization", async () => {
  const { AuthorizationError, isAuthorizationError } = await vi.importActual<
    typeof import("@/lib/authorization")
  >("@/lib/authorization");
  return {
    getCurrentUser: vi.fn(),
    requireUser: vi.fn(),
    AuthorizationError,
    isAuthorizationError,
  };
});

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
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

vi.mock("@/lib/auth-client", () => ({
  getSession: vi.fn().mockResolvedValue(null),
  signOut: vi.fn().mockResolvedValue(undefined),
}));

import prisma from "@/lib/prisma";
import { getCurrentUser, requireUser, AuthorizationError } from "@/lib/authorization";
import { GET as getNotificationsRoute } from "@/app/api/notifications/route";
import { getUserNotifications } from "@/lib/services/notifications";
import {
  isImplementedNotificationType,
  NOTIFICATION_TYPE_REGISTRY,
} from "@/lib/notifications/registry";
import {
  buildNotificationsDashboardHref,
  describeNotificationActivity,
  fetchNotificationsFeed,
  formatNotificationTimestamp,
  parseNotificationsPageState,
} from "@/lib/notifications-ui";
import { Navbar } from "@/components/layout/Navbar";
import { WorkspaceNav } from "@/components/layout/WorkspaceNav";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { NotificationFeedList } from "@/components/notifications/NotificationFeedList";
import { NotificationsContent } from "@/app/dashboard/notifications/page";
import NotificationsLoading from "@/app/dashboard/notifications/loading";

function mockCounts(counts: {
  incomingPending?: number;
  incomingTotal?: number;
  outgoingPending?: number;
  outgoingAccepted?: number;
  outgoingTotal?: number;
}) {
  vi.mocked(prisma.contactRequest.count)
    .mockResolvedValueOnce(counts.incomingPending ?? 0)
    .mockResolvedValueOnce(counts.incomingTotal ?? 0)
    .mockResolvedValueOnce(counts.outgoingPending ?? 0)
    .mockResolvedValueOnce(counts.outgoingAccepted ?? 0)
    .mockResolvedValueOnce(counts.outgoingTotal ?? 0);
}

describe("Day 5 Phase E1 — Derived Notifications Backend & API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("rejects unauthenticated GET /api/notifications with 401 and no-store header", async () => {
    vi.mocked(requireUser).mockRejectedValueOnce(
      new AuthorizationError("Authentication required.", 401)
    );

    const response = await getNotificationsRoute(
      new Request("https://khoj.local/api/notifications")
    );
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body.error).toBe("Authentication required.");
  });

  it("rejects malformed or unknown query params on GET /api/notifications with 400", async () => {
    vi.mocked(requireUser).mockResolvedValue({
      id: "usr_seller_1",
      email: "seller@campus.edu",
      name: "Aarav",
      role: "USER",
    } as never);

    const invalidLimit = await getNotificationsRoute(
      new Request("https://khoj.local/api/notifications?limit=200")
    );
    expect(invalidLimit.status).toBe(400);
    expect(invalidLimit.headers.get("cache-control")).toContain("no-store");

    const unknownParam = await getNotificationsRoute(
      new Request("https://khoj.local/api/notifications?unreadOnly=true")
    );
    expect(unknownParam.status).toBe(400);
  });

  it("derives incoming, accepted, declined, and revoked events scoped strictly to the viewer", async () => {
    vi.mocked(requireUser).mockResolvedValue({
      id: "usr_viewer",
      email: "viewer-private@campus.edu",
      name: "Viewer",
      role: "USER",
    } as never);

    mockCounts({
      incomingPending: 1,
      incomingTotal: 1,
      outgoingPending: 0,
      outgoingAccepted: 1,
      outgoingTotal: 2,
    });

    const incomingCreatedAt = new Date("2026-11-28T09:00:00.000Z");
    const acceptedAt = new Date("2026-11-28T11:00:00.000Z");
    const revokedAt = new Date("2026-11-28T13:30:00.000Z");
    const declinedAt = new Date("2026-11-28T10:15:00.000Z");

    vi.mocked(prisma.contactRequest.findMany)
      .mockResolvedValueOnce([
        {
          id: "creq_in_1",
          listingId: "lst_mine",
          requesterId: "usr_buyer_a",
          status: "PENDING",
          decidedAt: null,
          createdAt: incomingCreatedAt,
          requester: { id: "usr_buyer_a", name: "Riya Das" },
          listing: {
            id: "lst_mine",
            userId: "usr_viewer",
            title: "Physics Lab Coat",
            status: "ACTIVE",
            user: { id: "usr_viewer", name: "Viewer" },
          },
          disclosure: null,
        },
      ] as never)
      .mockResolvedValueOnce([
        {
          id: "creq_out_revoked",
          listingId: "lst_cycle",
          requesterId: "usr_viewer",
          status: "ACCEPTED",
          decidedAt: acceptedAt,
          createdAt: new Date("2026-11-28T08:00:00.000Z"),
          requester: { id: "usr_viewer", name: "Viewer" },
          listing: {
            id: "lst_cycle",
            userId: "usr_seller_b",
            title: "Firefox Cycle",
            status: "ACTIVE",
            user: { id: "usr_seller_b", name: "Kabir Sen" },
          },
          disclosure: {
            channel: "WHATSAPP",
            consentedAt: acceptedAt,
            revokedAt,
          },
        },
        {
          id: "creq_out_declined",
          listingId: "lst_calc",
          requesterId: "usr_viewer",
          status: "REJECTED",
          decidedAt: declinedAt,
          createdAt: new Date("2026-11-28T07:00:00.000Z"),
          requester: { id: "usr_viewer", name: "Viewer" },
          listing: {
            id: "lst_calc",
            userId: "usr_seller_c",
            title: "Scientific Calculator",
            status: "ACTIVE",
            user: { id: "usr_seller_c", name: "Meera Nair" },
          },
          disclosure: null,
        },
      ] as never);

    const response = await getNotificationsRoute(
      new Request("https://khoj.local/api/notifications?page=1&limit=10")
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body.feedMode).toBe("DERIVED_ACTIVITY");
    expect(body.pendingIncomingCount).toBe(1);
    expect(body.notifications.map((n: { type: string }) => n.type)).toEqual([
      "CONTACT_DISCLOSURE_REVOKED",
      "CONTACT_REQUEST_ACCEPTED",
      "CONTACT_REQUEST_DECLINED",
      "CONTACT_REQUEST_RECEIVED",
    ]);

    // Check strict Prisma scoping and zero private fields in projection or response
    const [incomingQueryArgs, outgoingQueryArgs] = vi.mocked(
      prisma.contactRequest.findMany
    ).mock.calls.map((c) => c[0]);
    expect(incomingQueryArgs?.where).toEqual({
      listing: { userId: "usr_viewer", type: "SALE" },
    });
    expect(outgoingQueryArgs?.where).toEqual({
      requesterId: "usr_viewer",
      status: { in: ["ACCEPTED", "REJECTED"] },
      listing: { type: "SALE" },
    });

    const selectStr = JSON.stringify(incomingQueryArgs?.select ?? {});
    expect(selectStr).not.toContain("email");
    expect(selectStr).not.toContain("encryptedValue");
    expect(selectStr).not.toContain("encryptionIv");
    expect(selectStr).not.toContain("encryptionTag");
    expect(selectStr).not.toContain("hostelBlock");
    expect(selectStr).not.toContain("location");

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("viewer-private@campus.edu");
    expect(serialized).not.toContain("WHATSAPP");
  });

  it("preserves null timestamps on legacy records without decidedAt and paginates deterministically", async () => {
    mockCounts({ incomingPending: 0, incomingTotal: 0, outgoingAccepted: 1, outgoingTotal: 2 });

    const datedAt = new Date("2026-11-29T10:00:00.000Z");

    vi.mocked(prisma.contactRequest.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: "creq_legacy_null",
          listingId: "lst_1",
          requesterId: "usr_buyer",
          status: "ACCEPTED",
          decidedAt: null,
          createdAt: new Date("2026-11-29T12:00:00.000Z"),
          requester: { id: "usr_buyer", name: "Buyer" },
          listing: {
            id: "lst_1",
            userId: "usr_seller_1",
            title: "Legacy Desk",
            status: "ACTIVE",
            user: { id: "usr_seller_1", name: "Seller One" },
          },
          disclosure: null,
        },
        {
          id: "creq_dated_1",
          listingId: "lst_2",
          requesterId: "usr_buyer",
          status: "REJECTED",
          decidedAt: datedAt,
          createdAt: new Date("2026-11-28T05:00:00.000Z"),
          requester: { id: "usr_buyer", name: "Buyer" },
          listing: {
            id: "lst_2",
            userId: "usr_seller_2",
            title: "Modern Chair",
            status: "ACTIVE",
            user: { id: "usr_seller_2", name: "Seller Two" },
          },
          disclosure: null,
        },
      ] as never);

    const page1 = await getUserNotifications("usr_buyer", { page: 1, limit: 1 });
    expect(page1.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });
    expect(page1.notifications[0]?.id).toBe("creq_dated_1:declined");
    expect(page1.notifications[0]?.occurredAt).toBe(datedAt.toISOString());

    // Simulate page 2 with same dataset
    mockCounts({ incomingPending: 0, incomingTotal: 0, outgoingAccepted: 1, outgoingTotal: 2 });
    vi.mocked(prisma.contactRequest.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: "creq_legacy_null",
          listingId: "lst_1",
          requesterId: "usr_buyer",
          status: "ACCEPTED",
          decidedAt: null,
          createdAt: new Date("2026-11-29T12:00:00.000Z"),
          requester: { id: "usr_buyer", name: "Buyer" },
          listing: {
            id: "lst_1",
            userId: "usr_seller_1",
            title: "Legacy Desk",
            status: "ACTIVE",
            user: { id: "usr_seller_1", name: "Seller One" },
          },
          disclosure: null,
        },
        {
          id: "creq_dated_1",
          listingId: "lst_2",
          requesterId: "usr_buyer",
          status: "REJECTED",
          decidedAt: datedAt,
          createdAt: new Date("2026-11-28T05:00:00.000Z"),
          requester: { id: "usr_buyer", name: "Buyer" },
          listing: {
            id: "lst_2",
            userId: "usr_seller_2",
            title: "Modern Chair",
            status: "ACTIVE",
            user: { id: "usr_seller_2", name: "Seller Two" },
          },
          disclosure: null,
        },
      ] as never);

    const page2 = await getUserNotifications("usr_buyer", { page: 2, limit: 1 });
    expect(page2.notifications[0]?.id).toBe("creq_legacy_null:accepted");
    expect(page2.notifications[0]?.occurredAt).toBeNull();
    expect(formatNotificationTimestamp(page2.notifications[0]!.occurredAt)).toBe(
      "Date unavailable"
    );
  });

  it("supports future Day 6 / Day 7 extensibility metadata cleanly", async () => {
    expect(isImplementedNotificationType("CONTACT_REQUEST_RECEIVED")).toBe(true);
    expect(isImplementedNotificationType("LOST_FOUND_CLAIM_SUBMITTED")).toBe(false);
    expect(isImplementedNotificationType("LISTING_MODERATED")).toBe(false);
    expect(NOTIFICATION_TYPE_REGISTRY.LOST_FOUND_CLAIM_APPROVED.domain).toBe(
      "LOST_AND_FOUND"
    );

    mockCounts({ incomingPending: 2 });
    const futureFilterFeed = await getUserNotifications("usr_viewer", {
      category: "LOST_AND_FOUND",
    });
    expect(futureFilterFeed.notifications).toEqual([]);
    expect(futureFilterFeed.pendingIncomingCount).toBe(2);
    expect(prisma.contactRequest.findMany).not.toHaveBeenCalled();
  });
});

describe("Day 5 Phase E1 — UI, Bell, Workspace Navigation & Page States", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders NotificationBell for authenticated Navbar and hides it for guests", () => {
    const guestHtml = renderToStaticMarkup(
      React.createElement(Navbar, { initialUser: null })
    );
    expect(guestHtml).not.toContain('aria-label="Notifications"');
    expect(guestHtml).not.toContain("/dashboard/notifications");

    const authHtml = renderToStaticMarkup(
      React.createElement(Navbar, {
        activePath: "/dashboard/notifications",
        initialUser: {
          id: "usr_1",
          name: "Riya Das",
          email: "riya@example.com",
          role: "USER",
        },
      })
    );
    expect(authHtml).toContain('aria-label="Notifications"');
    expect(authHtml).toContain('href="/dashboard/notifications"');
    expect(authHtml.toLowerCase()).not.toContain("unread");
  });

  it("keeps NotificationBell free of interval polling, isolates state per userId, and uses no-store fetch helper", async () => {
    const bellSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/notifications/NotificationBell.tsx"),
      "utf8"
    );
    const navbarSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/layout/Navbar.tsx"),
      "utf8"
    );
    expect(bellSource).not.toContain("setInterval");
    expect(bellSource).not.toContain("WebSocket");
    expect(bellSource).toContain("pending incoming");
    expect(bellSource).toContain("ownerUserId === userId");
    expect(navbarSource).toContain("key={user.id}");

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          feedMode: "DERIVED_ACTIVITY",
          notifications: [],
          pendingIncomingCount: 3,
          counts: {
            incomingPending: 3,
            incomingTotal: 3,
            outgoingPending: 0,
            outgoingAccepted: 0,
            outgoingTotal: 0,
            total: 3,
          },
          pagination: {
            page: 1,
            limit: 8,
            total: 0,
            totalPages: 0,
            hasNextPage: false,
            hasPreviousPage: false,
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchNotificationsFeed({ page: 1, limit: 8 });
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/notifications?page=1&limit=8",
      expect.objectContaining({
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      })
    );

    const bellOpenHtml = renderToStaticMarkup(
      React.createElement(NotificationBell, {
        userId: "usr_1",
        open: true,
      })
    );
    expect(bellOpenHtml).toContain("View All");
    expect(bellOpenHtml).toContain('href="/dashboard/notifications"');
    expect(bellOpenHtml).toContain('aria-label="Refresh notifications"');
    expect(bellOpenHtml).toContain('aria-label="Loading notifications"');
  });

  it("renders NotificationFeedList items and safe URL helper utilities", () => {
    const state = parseNotificationsPageState({
      category: "CONTACT_REQUESTS",
      page: "2",
    });
    expect(state).toEqual({ category: "CONTACT_REQUESTS", page: 2 });
    expect(buildNotificationsDashboardHref(state, { page: 1 })).toBe(
      "/dashboard/notifications?category=CONTACT_REQUESTS"
    );

    const html = renderToStaticMarkup(
      React.createElement(NotificationFeedList, {
        variant: "compact",
        items: [
          {
            id: "creq_1:received",
            type: "CONTACT_REQUEST_RECEIVED",
            domain: "MARKETPLACE_CONTACT",
            requestId: "creq_1",
            listingId: "lst_1",
            listingTitle: "Study Lamp",
            listingStatus: "ACTIVE",
            viewerRole: "SELLER",
            actorName: "Ananya",
            requestStatus: "PENDING",
            requiresAction: true,
            hasActiveDisclosure: false,
            occurredAt: "2026-11-28T14:00:00.000Z",
            href: "/dashboard/contact-requests?status=PENDING",
          },
          {
            id: "creq_2:revoked",
            type: "CONTACT_DISCLOSURE_REVOKED",
            domain: "MARKETPLACE_CONTACT",
            requestId: "creq_2",
            listingId: "lst_2",
            listingTitle: "Monitor",
            listingStatus: "ACTIVE",
            viewerRole: "BUYER",
            actorName: null,
            requestStatus: "ACCEPTED",
            requiresAction: false,
            hasActiveDisclosure: false,
            occurredAt: null,
            href: "/dashboard/contact-requests?tab=sent&status=ACCEPTED",
          },
        ],
      })
    );
    expect(html).toContain("Study Lamp");
    expect(html).toContain("Needs reply");
    expect(html).toContain("Date unavailable");
    expect(html).toContain("Review request");

    const acceptedPresented = describeNotificationActivity({
      id: "creq_3:accepted",
      type: "CONTACT_REQUEST_ACCEPTED",
      domain: "MARKETPLACE_CONTACT",
      requestId: "creq_3",
      listingId: "lst_3",
      listingTitle: "Bicycle",
      listingStatus: "ACTIVE",
      viewerRole: "BUYER",
      actorName: "Rohan",
      requestStatus: "ACCEPTED",
      requiresAction: false,
      hasActiveDisclosure: true,
      occurredAt: null,
      href: "/dashboard/contact-requests?tab=sent&status=ACCEPTED",
    });
    expect(acceptedPresented.actionLabel).toBe("Reveal contact");
  });

  it("integrates Notifications into WorkspaceShell, WorkspaceNav, and /dashboard/notifications page states", async () => {
    const shellHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceShell,
        {
          active: "notifications",
          incomingPendingCount: 2,
          user: { name: "Riya", email: "riya@example.com" },
        },
        "Feed"
      )
    );
    expect(shellHtml).toContain('href="/dashboard/notifications"');
    expect(shellHtml).toContain('aria-current="page"');

    const navHtml = renderToStaticMarkup(
      React.createElement(WorkspaceNav, {
        active: "notifications",
        incomingPendingCount: 2,
      })
    );
    expect(navHtml).toContain('href="/dashboard/notifications"');
    expect(navHtml).toContain('aria-current="page"');

    // Anonymous redirect check
    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    await expect(
      NotificationsContent({ searchParams: Promise.resolve({}) })
    ).rejects.toThrow("NEXT_REDIRECT:/login?redirectTo=/dashboard/notifications");

    // Empty state
    vi.mocked(getCurrentUser).mockResolvedValueOnce({
      id: "usr_1",
      name: "Riya",
      email: "riya@example.com",
      role: "USER",
    } as never);
    mockCounts({});
    vi.mocked(prisma.contactRequest.findMany)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([] as never);

    const emptyHtml = renderToStaticMarkup(
      await NotificationsContent({ searchParams: Promise.resolve({}) })
    );
    expect(emptyHtml).toContain("No activity notifications yet");

    // Populated page state
    vi.mocked(getCurrentUser).mockResolvedValueOnce({
      id: "usr_1",
      name: "Riya",
      email: "riya@example.com",
      role: "USER",
    } as never);
    mockCounts({ incomingPending: 1, incomingTotal: 1, outgoingAccepted: 0, outgoingTotal: 0 });
    vi.mocked(prisma.contactRequest.findMany)
      .mockResolvedValueOnce([
        {
          id: "creq_page_1",
          listingId: "lst_lamp",
          requesterId: "usr_2",
          status: "PENDING",
          decidedAt: null,
          createdAt: new Date("2026-11-29T08:00:00.000Z"),
          requester: { id: "usr_2", name: "Kiran" },
          listing: {
            id: "lst_lamp",
            userId: "usr_1",
            title: "Desk Lamp",
            status: "ACTIVE",
            user: { id: "usr_1", name: "Riya" },
          },
          disclosure: null,
        },
      ] as never)
      .mockResolvedValueOnce([] as never);

    const populatedHtml = renderToStaticMarkup(
      await NotificationsContent({ searchParams: Promise.resolve({}) })
    );
    expect(populatedHtml).toContain("Desk Lamp");
    expect(populatedHtml).toContain("New incoming contact request");
    expect(populatedHtml).toContain("1 pending incoming");

    // Sanitized error state
    vi.mocked(getCurrentUser).mockResolvedValueOnce({
      id: "usr_1",
      name: "Riya",
      email: "riya@example.com",
      role: "USER",
    } as never);
    vi.mocked(prisma.contactRequest.count).mockRejectedValueOnce(
      new Error("postgresql://secret@db-host")
    );

    const errorHtml = renderToStaticMarkup(
      await NotificationsContent({ searchParams: Promise.resolve({}) })
    );
    expect(errorHtml).toContain("Notifications unavailable");
    expect(errorHtml).not.toContain("db-host");

    const loadingHtml = renderToStaticMarkup(
      React.createElement(NotificationsLoading)
    );
    expect(loadingHtml).toContain("khoj-skeleton-shimmer");
  });
});

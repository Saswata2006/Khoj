import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";

vi.mock("server-only", () => ({}));

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: refreshMock,
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...props }, children),
}));

vi.mock("next/image", () => ({
  default: (props: { src: string; alt: string; className?: string }) =>
    React.createElement("img", props),
}));

vi.mock("@/lib/auth-client", () => ({
  getSession: vi.fn().mockResolvedValue(null),
  signOut: vi.fn(),
}));

vi.mock("@/lib/authorization", () => ({
  getCurrentUser: vi.fn(),
}));

vi.mock("@/lib/cloudinary", () => ({
  getCloudinaryPublicDeliveryPolicy: vi.fn(() => undefined),
}));

vi.mock("@/lib/services/contact-requests", () => ({
  getContactRequestCounts: vi.fn(),
  getIncomingContactRequests: vi.fn(),
  getOutgoingContactRequests: vi.fn(),
}));

import { getCurrentUser } from "@/lib/authorization";
import {
  getContactRequestCounts,
  getIncomingContactRequests,
  getOutgoingContactRequests,
} from "@/lib/services/contact-requests";
import {
  buildContactRequestDashboardHref,
  canDecideContactRequest,
  parseContactRequestDashboardState,
} from "@/lib/contact-request-dashboard";
import {
  submitContactDecision,
} from "@/lib/contact-request-decision-ui";
import { WorkspaceNav } from "@/components/layout/WorkspaceNav";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import ContactRequestsPage from "@/app/dashboard/contact-requests/page";
import ContactRequestsLoading from "@/app/dashboard/contact-requests/loading";

const user = {
  id: "usr_seller_1",
  name: "Aarav Seller",
  email: "seller@example.com",
  role: "USER",
  emailVerified: true,
};

function makeRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: "creq_dashboard_1",
    listingId: "cm1listing_dashboard",
    requesterId: "usr_buyer_1",
    status: "PENDING" as const,
    viewerRole: "SELLER" as const,
    createdAt: new Date("2026-11-28T10:00:00.000Z"),
    updatedAt: new Date("2026-11-28T10:00:00.000Z"),
    requester: { id: "usr_buyer_1", name: "Riya Buyer", image: null },
    seller: { id: "usr_seller_1", name: "Aarav Seller", image: null },
    listing: {
      id: "cm1listing_dashboard",
      title: "Engineering Calculator",
      category: "ELECTRONICS" as const,
      condition: "LIKE_NEW" as const,
      price: 850,
      location: "North Campus Library",
      status: "ACTIVE" as const,
      primaryImageUrl: null,
    },
    contactDisclosure: {
      canRevealContact: false as const,
      consentRecorded: false as const,
      status: "PENDING_SELLER_RESPONSE" as const,
      channel: null,
      consentedAt: null,
      revokedAt: null,
      message: "Contact details stay hidden.",
    },
    ...overrides,
  };
}

const counts = {
  incomingPending: 2,
  incomingTotal: 5,
  outgoingPending: 1,
  outgoingAccepted: 2,
  outgoingTotal: 4,
  total: 9,
};

function paginated(requests = [makeRequest()]) {
  return {
    contactRequests: requests,
    pagination: {
      page: 1,
      limit: 12,
      total: requests.length,
      totalPages: requests.length ? 1 : 0,
      hasNextPage: false,
      hasPreviousPage: false,
    },
  };
}

async function renderDashboard(
  searchParams: Record<string, string | string[] | undefined> = {}
): Promise<string> {
  const page = ContactRequestsPage({
    searchParams: Promise.resolve(searchParams),
  });
  const child = page.props.children as React.ReactElement;
  const Content = child.type as (
    props: unknown
  ) => Promise<React.ReactElement>;
  return renderToStaticMarkup(await Content(child.props));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUser).mockResolvedValue(user as never);
  vi.mocked(getContactRequestCounts).mockResolvedValue(counts);
  vi.mocked(getIncomingContactRequests).mockResolvedValue(paginated() as never);
  vi.mocked(getOutgoingContactRequests).mockResolvedValue(
    paginated([
      makeRequest({
        status: "ACCEPTED",
        viewerRole: "BUYER",
        contactDisclosure: {
          canRevealContact: false,
          consentRecorded: false,
          status: "LEGACY_ACCEPTED_NO_CONSENT",
          channel: null,
          consentedAt: null,
          revokedAt: null,
          message: "No contact information is available.",
        },
      }),
    ]) as never
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Day 5 Phase C dashboard URL state", () => {
  it("normalizes tabs, filters, pagination, and builds canonical links", () => {
    expect(
      parseContactRequestDashboardState({
        tab: "sent",
        status: "rejected",
        page: "3",
      })
    ).toEqual({ tab: "sent", status: "REJECTED", page: 3 });
    expect(
      parseContactRequestDashboardState({
        tab: ["incoming", "sent"],
        status: "unknown",
        page: "-1",
      })
    ).toEqual({ tab: "incoming", status: "ALL", page: 1 });
    expect(
      buildContactRequestDashboardHref(
        { tab: "incoming", status: "ALL", page: 1 },
        { tab: "sent", status: "PENDING", page: 2 }
      )
    ).toBe("/dashboard/contact-requests?tab=sent&status=PENDING&page=2");
    expect(canDecideContactRequest("PENDING", "ACTIVE")).toBe(true);
    expect(canDecideContactRequest("PENDING", "REMOVED")).toBe(false);
  });
});

describe("Day 5 Phase C protected dashboard rendering", () => {
  it("redirects unauthenticated users to login with a safe return path", async () => {
    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    await expect(renderDashboard()).rejects.toThrow(
      "NEXT_REDIRECT:/login?redirectTo=/dashboard/contact-requests"
    );
    expect(getIncomingContactRequests).not.toHaveBeenCalled();
  });

  it("renders incoming cards, accurate distinguished counts, filters, and seller-only controls", async () => {
    const html = await renderDashboard({ status: "PENDING" });
    expect(html).toContain("Private marketplace inbox");
    expect(html).toContain("Engineering Calculator");
    expect(html).toContain("Riya Buyer");
    expect(html).toContain("Accept");
    expect(html).toContain("Decline");
    expect(html).toContain("Needs reply");
    expect(html).toContain(">2<");
    expect(html).toContain("Sent pending");
    expect(getIncomingContactRequests).toHaveBeenCalledWith("usr_seller_1", {
      page: 1,
      limit: 12,
      status: "PENDING",
    });
    expect(JSON.stringify(html)).not.toContain("buyer@example.com");
  });

  it("scopes sent requests, displays consent-deferred messaging, and omits seller decision controls", async () => {
    const html = await renderDashboard({ tab: "sent", status: "ACCEPTED" });
    expect(getOutgoingContactRequests).toHaveBeenCalledWith("usr_seller_1", {
      page: 1,
      limit: 12,
      status: "ACCEPTED",
    });
    expect(html).toContain("No contact information is available.");
    expect(html).not.toContain(">Accept<");
    expect(html).not.toContain(">Decline<");
  });

  it("renders empty, sanitized error, loading, navigation and pending-count states", async () => {
    vi.mocked(getIncomingContactRequests).mockResolvedValueOnce(
      paginated([]) as never
    );
    expect(await renderDashboard()).toContain("No incoming requests");

    vi.mocked(getIncomingContactRequests).mockRejectedValueOnce(
      new Error("postgresql://secret@private-host")
    );
    const errorHtml = await renderDashboard();
    expect(errorHtml).toContain("Contact requests unavailable");
    expect(errorHtml).not.toContain("private-host");

    const loadingHtml = renderToStaticMarkup(
      React.createElement(ContactRequestsLoading)
    );
    expect(loadingHtml).toContain("khoj-skeleton-shimmer");

    const shellHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceShell,
        {
          active: "contact-requests",
          incomingPendingCount: 2,
          user: { name: "Aarav", email: "a@example.com" },
        },
        "Inbox"
      )
    );
    const navHtml = renderToStaticMarkup(
      React.createElement(WorkspaceNav, {
        active: "contact-requests",
        incomingPendingCount: 2,
      })
    );
    expect(shellHtml).toContain('href="/dashboard/contact-requests"');
    expect(shellHtml).toContain('aria-current="page"');
    expect(navHtml).toContain('href="/dashboard/contact-requests"');
    expect(navHtml).toContain(">2<");
  });
});

describe("Day 5 Phase C decision workflow", () => {
  it("distinguishes requested and opposite terminal outcomes after ambiguous failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            contactRequest: {
              status: "ACCEPTED",
              contactDisclosure: {
                status: "AVAILABLE",
                canRevealContact: true,
              },
            },
          }),
          { status: 200 }
        )
      )
      .mockRejectedValueOnce(new TypeError("network interrupted"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ contactRequest: { status: "ACCEPTED" } }),
          { status: 200 }
        )
      )
      .mockRejectedValueOnce(new TypeError("network interrupted"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ contactRequest: { status: "REJECTED" } }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    const accepted = await submitContactDecision("creq_dashboard_1", {
      status: "ACCEPTED",
      disclosure: {
        channel: "WHATSAPP",
        value: "+919876543210",
        consent: true,
      },
    });
    expect(accepted).toMatchObject({
      ok: true,
      outcome: "CONFIRMED_REQUESTED",
      resolvedStatus: "ACCEPTED",
      shouldRefresh: true,
    });

    const rejectedToAccepted = await submitContactDecision(
      "creq_dashboard_1",
      { status: "REJECTED" }
    );
    expect(rejectedToAccepted).toMatchObject({
      ok: false,
      outcome: "CONFIRMED_OPPOSITE",
      resolvedStatus: "ACCEPTED",
      shouldRefresh: true,
    });
    expect(rejectedToAccepted.error).toContain("already accepted");

    const acceptedToRejected = await submitContactDecision(
      "creq_dashboard_1",
      {
        status: "ACCEPTED",
        disclosure: {
          channel: "PHONE",
          value: "+919876543210",
          consent: true,
        },
      }
    );
    expect(acceptedToRejected).toMatchObject({
      ok: false,
      outcome: "CONFIRMED_OPPOSITE",
      resolvedStatus: "REJECTED",
      shouldRefresh: true,
    });
    expect(acceptedToRejected.error).toContain("already declined");
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "/api/contact-requests/creq_dashboard_1",
      { cache: "no-store" }
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      "/api/contact-requests/creq_dashboard_1",
      { cache: "no-store" }
    );
  });

  it("requires active disclosure metadata before confirming acceptance", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ contactRequest: { status: "ACCEPTED" } }), {
          status: 200,
        })
      )
      .mockRejectedValueOnce(new TypeError("network interrupted"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ contactRequest: { status: "ACCEPTED" } }), {
          status: 200,
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const input = {
      status: "ACCEPTED" as const,
      disclosure: {
        channel: "EMAIL" as const,
        value: "seller-contact@example.com",
        consent: true as const,
      },
    };
    const direct = await submitContactDecision("creq_dashboard_1", input);
    expect(direct).toMatchObject({
      ok: false,
      outcome: "UNAVAILABLE",
      resolvedStatus: "ACCEPTED",
      shouldRefresh: true,
    });

    const recovered = await submitContactDecision("creq_dashboard_1", input);
    expect(recovered).toMatchObject({
      ok: false,
      outcome: "UNAVAILABLE",
      resolvedStatus: "ACCEPTED",
      shouldRefresh: true,
    });
  });

  it("sends the exact consent acceptance payload and status-only rejection payload", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            contactRequest: {
              status: "ACCEPTED",
              contactDisclosure: {
                status: "AVAILABLE",
                canRevealContact: true,
              },
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ contactRequest: { status: "REJECTED" } }), {
          status: 200,
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const acceptance = {
      status: "ACCEPTED" as const,
      disclosure: {
        channel: "WHATSAPP" as const,
        value: "+919876543210",
        consent: true as const,
      },
    };
    await submitContactDecision("creq_dashboard_1", acceptance);
    await submitContactDecision("creq_dashboard_1", { status: "REJECTED" });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/contact-requests/creq_dashboard_1",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify(acceptance),
      })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/contact-requests/creq_dashboard_1",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ status: "REJECTED" }),
      })
    );
  });

  it("keeps synchronous duplicate guards and privacy copy in the decision component", () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd(),
        "src/components/contact-requests/ContactRequestDecisionActions.tsx"
      ),
      "utf8"
    );
    expect(source).toContain("inFlightRef.current");
    expect(source).toContain("if (!decision || inFlightRef.current) return");
    expect(source).toContain('useState("")');
    expect(source).toContain("setConsent(false)");
    expect(source).toContain("Accept & Share Contact");
    expect(source).toContain("authentication email");
    expect(source).toContain('type="checkbox"');
    expect(source).toContain("!contactValidation.valid || !consent");
    expect(source).not.toContain("contactRequest.email");
    expect(source).not.toContain("contactRequest.phone");
  });
});

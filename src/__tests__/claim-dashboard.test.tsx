import { pageContent } from "./helpers/page-content";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import ClaimsPage from "@/app/dashboard/claims/page";
const ClaimsContent = pageContent(ClaimsPage);
import LoadingClaims from "@/app/dashboard/claims/loading";
import ClaimsError from "@/app/dashboard/claims/error";
import { LostFoundDetailActions } from "@/components/lost-found/LostFoundDetailActions";
import { getCurrentUser } from "@/lib/authorization";
import {
  getClaimCounts,
  getIncomingClaims,
  getOutgoingClaims,
} from "@/lib/services/claims";
import { mutateClaim, requestClaim } from "@/lib/claim-ui";

vi.mock("server-only", () => ({}));
vi.mock("@/components/layout/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/lib/authorization", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/services/claims", () => ({
  getClaimCounts: vi.fn(),
  getIncomingClaims: vi.fn(),
  getOutgoingClaims: vi.fn(),
}));
vi.mock("@/lib/cloudinary", () => ({
  getCloudinaryPublicDeliveryPolicy: () => undefined,
}));
vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new Error(href);
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
const claim = {
  id: "claim12345",
  status: "APPROVED",
  claimantId: "member",
  viewerRole: "CLAIMANT",
  createdAt: new Date("2026-11-28T12:00:00Z"),
  claimant: { name: "Owner" },
  reporter: { id: "reporter", name: "Finder" },
  listing: { title: "Black watch", status: "ACTIVE" },
  lifecycle: { message: "Approved by reporter." },
};
const result = {
  claims: [{ ...claim, proof: "Test private engraving." }],
  pagination: { hasNextPage: true },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: "member",
    email: "me@example.invalid",
    name: "Member",
  } as never);
  vi.mocked(getClaimCounts).mockResolvedValue({
    incomingPending: 2,
    incomingTotal: 4,
    outgoingTotal: 3,
  } as never);
  vi.mocked(getIncomingClaims).mockResolvedValue(result as never);
  vi.mocked(getOutgoingClaims).mockResolvedValue(result as never);
});
afterEach(() => vi.unstubAllGlobals());
it.each(["incoming", "outgoing"])(
  "renders the %s mailbox from scoped summaries",
  async (tab) => {
    const html = renderToStaticMarkup(
      await ClaimsContent({
        searchParams: Promise.resolve({ tab, status: "APPROVED", page: "2" }),
      }),
    );
    expect(
      tab === "incoming" ? getIncomingClaims : getOutgoingClaims,
    ).toHaveBeenCalledWith("member", { page: 2, status: "APPROVED" });
    for (const value of [
      "Black watch",
      "2 awaiting your review",
      "4 incoming",
      "3 submitted",
      "Page 2",
      "Next",
      "Previous",
      "Checking secure recovery contact",
      "/dashboard/claims",
    ])
      expect(html).toContain(value);
    expect(html).not.toContain(result.claims[0].proof);
  },
);
it("protects the dashboard and renders safe empty, loading and error states", async () => {
  vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
  await expect(
    ClaimsContent({ searchParams: Promise.resolve({}) }),
  ).rejects.toThrow("/login?redirectTo=/dashboard/claims");
  expect(getIncomingClaims).not.toHaveBeenCalled();
  vi.mocked(getIncomingClaims).mockResolvedValueOnce({
    ...result,
    claims: [],
  } as never);
  expect(
    renderToStaticMarkup(
      await ClaimsContent({
        searchParams: Promise.resolve({ page: "invalid" }),
      }),
    ),
  ).toContain("No incoming claims");
  expect(renderToStaticMarkup(<LoadingClaims />)).toContain('aria-busy="true"');
  expect(renderToStaticMarkup(<ClaimsError reset={() => {}} />)).toContain(
    "Retry",
  );
});
it("gives anonymous claimants a safe return path, and keeps owners and closed posts out of submission", () => {
  const props = {
    postId: "found12345",
    type: "FOUND",
    status: "ACTIVE",
    isAuthenticated: false,
    isOwner: false,
  } as const;
  expect(renderToStaticMarkup(<LostFoundDetailActions {...props} />)).toContain(
    "/login?redirectTo=%2Flost-found%2Ffound12345",
  );
  expect(
    renderToStaticMarkup(
      <LostFoundDetailActions {...props} isOwner isAuthenticated />,
    ),
  ).toContain("Owner Controls");
  expect(
    renderToStaticMarkup(
      <LostFoundDetailActions {...props} status="RESOLVED" />,
    ),
  ).toContain("closed");
});
it("recovers a duplicate submission from the scoped GET without a second POST", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ claim }));
  vi.stubGlobal("fetch", fetchMock);
  const path = "/api/lost-found/found12345/claims";
  expect(
    await mutateClaim(path, "member", new AbortController().signal, {
      proof: "Private ownership description",
    }),
  ).toMatchObject({ status: "APPROVED" });
  expect(
    fetchMock.mock.calls.map((c) => [c[0], c[1].method, c[1].cache]),
  ).toEqual([
    [path, "POST", "no-store"],
    [path, "GET", "no-store"],
  ]);
});
it("drops a response for a different signed-in claimant", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ claim })));
  await expect(
    requestClaim(
      "/api/claims/claim12345",
      "other",
      new AbortController().signal,
    ),
  ).rejects.toThrow("Your account cannot perform this action.");
});

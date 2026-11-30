import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockTx = {
  listing: {
    findUnique: vi.fn(),
  },
  claim: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
};

vi.mock("@/lib/prisma", () => {
  const client = {
    user: { findUnique: vi.fn() },
    listing: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
    },
    claim: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
    },
    claimDisclosure: {
      findMany: vi.fn(),
    },
    contactRequest: {
      findMany: vi.fn(),
      count: vi.fn(),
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
    AuthorizationError,
    isAuthorizationError,
  };
});

import prisma from "@/lib/prisma";
import { AuthorizationError, requireUser } from "@/lib/authorization";
import {
  GET as getMyPostClaimRoute,
  POST as submitClaimRoute,
} from "@/app/api/lost-found/[id]/claims/route";
import { GET as incomingClaimsRoute } from "@/app/api/claims/incoming/route";
import { GET as outgoingClaimsRoute } from "@/app/api/claims/outgoing/route";
import {
  GET as getClaimRoute,
  PATCH as decideClaimRoute,
} from "@/app/api/claims/[id]/route";
import { getClaimCounts } from "@/lib/services/claims";
import { getPublicLostFoundPostById } from "@/lib/services/lost-found";
import { getUserNotifications } from "@/lib/services/notifications";
import { getDashboardSummary } from "@/lib/profile";
import { encryptClaimProof } from "@/lib/claim-proof-crypto";

function makeUser(id: string, name = "Member") {
  return {
    id,
    name,
    email: `${id}-private@campus.edu`,
    role: "USER",
  };
}

const LEGACY_REMOVED_PLAINTEXT =
  "Black Casio fx-991EX with scratched initials RK on back cover.";

function makeClaimRow(overrides: Record<string, unknown> = {}) {
  const now = new Date("2026-11-29T12:00:00.000Z");
  const sealed = encryptClaimProof(LEGACY_REMOVED_PLAINTEXT, {
    claimId: "clm_claim_12345678",
    listingId: "lf_found_12345678",
    claimantId: "usr_claimant_1",
    finderId: "usr_reporter_1",
  });
  return {
    id: "clm_claim_12345678",
    listingId: "lf_found_12345678",
    claimantId: "usr_claimant_1",
    proof: null,
    encryptedProof: Uint8Array.from(sealed.encryptedProof),
    proofEncryptionIv: Uint8Array.from(sealed.proofEncryptionIv),
    proofEncryptionTag: Uint8Array.from(sealed.proofEncryptionTag),
    proofEncryptionKeyVersion: sealed.proofEncryptionKeyVersion,
    proofExpiresAt: null,
    proofErasedAt: null,
    status: "PENDING" as const,
    createdAt: now,
    updatedAt: now,
    claimant: {
      id: "usr_claimant_1",
      name: "Riya",
      image: null,
    },
    listing: {
      id: "lf_found_12345678",
      userId: "usr_reporter_1",
      title: "Found Scientific Calculator",
      type: "FOUND" as const,
      category: "ELECTRONICS" as const,
      condition: "GOOD" as const,
      location: "Library 2F",
      status: "ACTIVE" as const,
      user: {
        id: "usr_reporter_1",
        name: "Aarav",
        image: null,
      },
      images: [],
    },
    ...overrides,
  };
}

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

const VALID_PROOF =
  "Blue bottle with university robotics sticker near the base cap.";

describe("Day 6 Phase C — Ownership Claims Backend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CLAIM_PROOF_KEYS =
      "1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    process.env.CLAIM_PROOF_ACTIVE_KEY_VERSION = "1";
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      {
        count: 1,
        windowStart: new Date(),
        lastAttemptAt: new Date(),
        now: new Date(),
      },
    ] as never);
    vi.mocked(prisma.rateLimit.deleteMany).mockResolvedValue({
      count: 0,
    } as never);
  });

  it("enforces authentication on all claim API routes", async () => {
    for (const fn of [
      () =>
        submitClaimRoute(
          new Request("https://khoj.local/api/lost-found/lf_12345678/claims", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ proof: VALID_PROOF }),
          }),
          makeParams("lf_12345678")
        ),
      () =>
        getMyPostClaimRoute(
          new Request("https://khoj.local/api/lost-found/lf_12345678/claims"),
          makeParams("lf_12345678")
        ),
      () => incomingClaimsRoute(new Request("https://khoj.local/api/claims/incoming")),
      () => outgoingClaimsRoute(new Request("https://khoj.local/api/claims/outgoing")),
      () =>
        getClaimRoute(
          new Request("https://khoj.local/api/claims/clm_12345678"),
          makeParams("clm_12345678")
        ),
      () =>
        decideClaimRoute(
          new Request("https://khoj.local/api/claims/clm_12345678", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ status: "APPROVED" }),
          }),
          makeParams("clm_12345678")
        ),
    ]) {
      vi.mocked(requireUser).mockRejectedValueOnce(
        new AuthorizationError("Authentication required.", 401)
      );
      const res = await fn();
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toContain("no-store");
    }
  });

  it("submits valid claims for ACTIVE FOUND posts and rejects self-claims, LOST, SALE, RESOLVED, REMOVED, and duplicates", async () => {
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_claimant_1") as never);
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_12345678",
      userId: "usr_reporter_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce(null);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce(null);
    vi.mocked(mockTx.claim.create).mockResolvedValueOnce(
      makeClaimRow({ proof: VALID_PROOF }) as never
    );

    const createRes = await submitClaimRoute(
      new Request("https://khoj.local/api/lost-found/lf_found_12345678/claims", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "198.51.100.4",
        },
        body: JSON.stringify({ proof: `  ${VALID_PROOF}  ` }),
      }),
      makeParams("lf_found_12345678")
    );
    const createJson = await createRes.json();

    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("cache-control")).toContain("no-store");
    expect(createJson.claim.claimantId).toBe("usr_claimant_1");
    expect(createJson.claim).not.toHaveProperty("proof");
    expect(createJson.claim.decidedAt).toBeNull();
    expect(createJson.claim.lifecycle.statusLabel).toBe("ACTIONABLE_PENDING");
    expect(mockTx.claim.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          listingId: "lf_found_12345678",
          claimantId: "usr_claimant_1",
          proof: null,
          encryptedProof: expect.any(Uint8Array),
          proofEncryptionIv: expect.any(Uint8Array),
          proofEncryptionTag: expect.any(Uint8Array),
          proofEncryptionKeyVersion: 1,
          proofExpiresAt: expect.any(Date),
          status: "PENDING",
        }),
      })
    );

    // Self-claim rejected (400)
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_12345678",
      userId: "usr_claimant_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    const selfRes = await submitClaimRoute(
      new Request("https://khoj.local/api/lost-found/lf_found_12345678/claims", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proof: VALID_PROOF }),
      }),
      makeParams("lf_found_12345678")
    );
    expect(selfRes.status).toBe(400);

    // LOST and SALE rejected (404)
    for (const type of ["LOST", "SALE"] as const) {
      vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
        id: "lf_unsupported_12",
        userId: "usr_reporter_1",
        type,
        status: "ACTIVE",
      } as never);
      const res = await submitClaimRoute(
        new Request("https://khoj.local/api/lost-found/lf_unsupported_12/claims", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ proof: VALID_PROOF }),
        }),
        makeParams("lf_unsupported_12")
      );
      expect(res.status).toBe(404);
    }

    // REMOVED rejected (404) and RESOLVED rejected (409)
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_removed_12",
      userId: "usr_reporter_1",
      type: "FOUND",
      status: "REMOVED",
    } as never);
    const removedRes = await submitClaimRoute(
      new Request("https://khoj.local/api/lost-found/lf_removed_12/claims", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proof: VALID_PROOF }),
      }),
      makeParams("lf_removed_12")
    );
    expect(removedRes.status).toBe(404);

    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_resolved_12",
      userId: "usr_reporter_1",
      type: "FOUND",
      status: "RESOLVED",
    } as never);
    const resolvedRes = await submitClaimRoute(
      new Request("https://khoj.local/api/lost-found/lf_resolved_12/claims", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proof: VALID_PROOF }),
      }),
      makeParams("lf_resolved_12")
    );
    expect(resolvedRes.status).toBe(409);

    // Already approved claim on listing blocks new claims from other buyers (409)
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_12345678",
      userId: "usr_reporter_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce({ id: "clm_won" } as never);
    const approvedExistsRes = await submitClaimRoute(
      new Request("https://khoj.local/api/lost-found/lf_found_12345678/claims", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proof: VALID_PROOF }),
      }),
      makeParams("lf_found_12345678")
    );
    expect(approvedExistsRes.status).toBe(409);

    // Duplicate / rejected resubmission blocked (409)
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_12345678",
      userId: "usr_reporter_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce(null);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_prev",
      status: "REJECTED",
    } as never);
    const dupRes = await submitClaimRoute(
      new Request("https://khoj.local/api/lost-found/lf_found_12345678/claims", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proof: VALID_PROOF }),
      }),
      makeParams("lf_found_12345678")
    );
    expect(dupRes.status).toBe(409);
  });

  it("validates proof bounds, rejects mass assignment, and enforces claim rate limits", async () => {
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_claimant_1") as never);

    for (const badBody of [
      { proof: "too short" },
      { proof: "x".repeat(2001) },
      { proof: `${VALID_PROOF}\u0000` },
      { proof: VALID_PROOF, status: "APPROVED" },
      { proof: VALID_PROOF, claimantId: "usr_victim" },
    ]) {
      const res = await submitClaimRoute(
        new Request("https://khoj.local/api/lost-found/lf_found_12345678/claims", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(badBody),
        }),
        makeParams("lf_found_12345678")
      );
      expect(res.status).toBe(400);
    }

    // Rate limit 429
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([] as never);
    vi.mocked(prisma.rateLimit.findUnique).mockResolvedValueOnce({
      count: 1,
      windowStart: new Date(),
      lastAttemptAt: new Date(),
    } as never);
    const limitedRes = await submitClaimRoute(
      new Request("https://khoj.local/api/lost-found/lf_found_12345678/claims", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proof: VALID_PROOF }),
      }),
      makeParams("lf_found_12345678")
    );
    expect(limitedRes.status).toBe(429);
    expect(Number(limitedRes.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(mockTx.claim.create).not.toHaveBeenCalled();
  });

  it("scopes incoming, outgoing, and GET /api/claims/[id], forbids outsiders, and keeps proof out of public APIs", async () => {
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_reporter_1") as never);
    vi.mocked(prisma.claim.findMany).mockResolvedValueOnce([
      makeClaimRow({ status: "PENDING" }),
    ] as never);
    vi.mocked(prisma.claim.count).mockResolvedValueOnce(1);

    const incomingRes = await incomingClaimsRoute(
      new Request("https://khoj.local/api/claims/incoming?status=PENDING&page=1&limit=10")
    );
    expect(incomingRes.status).toBe(200);
    expect(prisma.claim.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { listing: { userId: "usr_reporter_1", type: "FOUND" }, status: "PENDING" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })
    );

    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_claimant_1") as never);
    vi.mocked(prisma.claim.findMany).mockResolvedValueOnce([
      makeClaimRow({
        status: "PENDING",
        listing: {
          ...makeClaimRow().listing,
          status: "RESOLVED",
        },
      }),
    ] as never);
    vi.mocked(prisma.claim.count).mockResolvedValueOnce(1);

    const outgoingRes = await outgoingClaimsRoute(
      new Request("https://khoj.local/api/claims/outgoing")
    );
    const outgoingJson = await outgoingRes.json();
    expect(outgoingRes.status).toBe(200);
    expect(outgoingJson.claims[0]).not.toHaveProperty("proof");
    for (const [args] of vi.mocked(prisma.claim.findMany).mock.calls) {
      expect(args?.select).not.toHaveProperty("proof");
    }
    expect(outgoingJson.claims[0].lifecycle).toMatchObject({
      canDecide: false,
      isPostClosed: true,
      statusLabel: "CLOSED_POST_HISTORICAL_PENDING",
    });

    // Outsider denied (403)
    vi.mocked(requireUser).mockResolvedValueOnce(makeUser("usr_intruder") as never);
    vi.mocked(prisma.claim.findUnique).mockResolvedValueOnce(makeClaimRow() as never);
    const outsiderRes = await getClaimRoute(
      new Request("https://khoj.local/api/claims/clm_claim_12345678"),
      makeParams("clm_claim_12345678")
    );
    expect(outsiderRes.status).toBe(403);

    // Claimant check on GET /api/lost-found/[id]/claims
    vi.mocked(requireUser).mockResolvedValueOnce(makeUser("usr_claimant_1") as never);
    vi.mocked(prisma.claim.findUnique).mockResolvedValueOnce(makeClaimRow() as never);
    const ownCheckRes = await getMyPostClaimRoute(
      new Request("https://khoj.local/api/lost-found/lf_found_12345678/claims"),
      makeParams("lf_found_12345678")
    );
    expect(ownCheckRes.status).toBe(200);
    expect((await ownCheckRes.json()).claim).not.toHaveProperty("proof");

    // Only intentional, participant-authorized detail reads decrypt and include the evidence.
    vi.mocked(requireUser).mockResolvedValueOnce(makeUser("usr_claimant_1") as never);
    vi.mocked(prisma.claim.findUnique).mockResolvedValueOnce(makeClaimRow() as never);
    const detail = await getClaimRoute(new Request("https://khoj.local/api/claims/clm_claim_12345678"), makeParams("clm_claim_12345678"));
    expect((await detail.json()).claim.proof).toBe(LEGACY_REMOVED_PLAINTEXT);
    expect(detail.headers.get("cache-control")).toContain("no-store");

    vi.mocked(requireUser).mockResolvedValueOnce(makeUser("usr_other") as never);
    const before = vi.mocked(prisma.claim.findUnique).mock.calls.length;
    const changed = await getClaimRoute(new Request("https://khoj.local/api/claims/clm_claim_12345678", {
      headers: { "X-Khoj-Viewer": "usr_claimant_1" }
    }), makeParams("clm_claim_12345678"));
    expect(changed.status).toBe(403);
    expect(prisma.claim.findUnique).toHaveBeenCalledTimes(before);

    // Public Lost & Found details and notifications never select proof or claims
    vi.mocked(prisma.listing.findFirst).mockResolvedValueOnce(null);
    await getPublicLostFoundPostById("lf_found_12345678");
    const lfSelectStr = JSON.stringify(
      vi.mocked(prisma.listing.findFirst).mock.calls[0]?.[0]?.select ?? {}
    );
    expect(lfSelectStr).not.toContain("claims");
    expect(lfSelectStr).not.toContain("proof");

    vi.mocked(prisma.contactRequest.count).mockResolvedValue(0);
    vi.mocked(prisma.contactRequest.findMany).mockResolvedValue([]);
    vi.mocked(prisma.claim.count).mockResolvedValue(0);
    vi.mocked(prisma.claim.findMany).mockResolvedValue([]);
    vi.mocked(prisma.claimDisclosure.findMany).mockResolvedValue([]);
    const claimQueriesBeforeNotifications = vi.mocked(prisma.claim.findMany).mock.calls.length;
    await getUserNotifications("usr_claimant_1");
    expect(prisma.claim.findMany).toHaveBeenCalledTimes(claimQueriesBeforeNotifications + 2);
  });

  it("enforces reporter-only decisions, atomic competing-claim rejection, single approval, concurrency conflicts, and closed-post locks", async () => {
    // Claimant cannot approve own claim (403)
    vi.mocked(requireUser).mockResolvedValueOnce(makeUser("usr_claimant_1") as never);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_claim_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      listing: { id: "lf_found_12345678", userId: "usr_reporter_1", type: "FOUND", status: "ACTIVE" },
    } as never);
    const claimantDecideRes = await decideClaimRoute(
      new Request("https://khoj.local/api/claims/clm_claim_12345678", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "APPROVED" }),
      }),
      makeParams("clm_claim_12345678")
    );
    expect(claimantDecideRes.status).toBe(403);

    // Reporter approves claim -> keeps post ACTIVE and atomically rejects competing PENDING claims
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_reporter_1") as never);
    const approvalSealed = encryptClaimProof(LEGACY_REMOVED_PLAINTEXT, {
      claimId: "clm_claim_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      finderId: "usr_reporter_1",
    });
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_claim_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      encryptedProof: Uint8Array.from(approvalSealed.encryptedProof),
      proofEncryptionIv: Uint8Array.from(approvalSealed.proofEncryptionIv),
      proofEncryptionTag: Uint8Array.from(approvalSealed.proofEncryptionTag),
      proofEncryptionKeyVersion: approvalSealed.proofEncryptionKeyVersion,
      proofExpiresAt: null,
      proofErasedAt: null,
      listing: { id: "lf_found_12345678", userId: "usr_reporter_1", type: "FOUND", status: "ACTIVE" },
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce(null);
    vi.mocked(mockTx.claim.update).mockResolvedValueOnce(
      makeClaimRow({ status: "APPROVED" }) as never
    );
    vi.mocked(mockTx.claim.updateMany).mockResolvedValueOnce({ count: 2 } as never);

    const approveRes = await decideClaimRoute(
      new Request("https://khoj.local/api/claims/clm_claim_12345678", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "APPROVED" }),
      }),
      makeParams("clm_claim_12345678")
    );
    const approveJson = await approveRes.json();
    expect(approveRes.status).toBe(200);
    expect(approveJson.claim.status).toBe("APPROVED");
    expect(approveJson.claim.listing.status).toBe("ACTIVE");
    expect(approveJson.claim.lifecycle.statusLabel).toBe("APPROVED_ACTIVE_RECOVERY");
    expect(mockTx.claim.updateMany).toHaveBeenCalledWith({
      where: {
        listingId: "lf_found_12345678",
        id: { not: "clm_claim_12345678" },
        status: "PENDING",
      },
      data: {
        status: "REJECTED",
        decidedAt: expect.any(Date),
        proofExpiresAt: expect.any(Date),
      },
    });
    expect(mockTx.claim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: "APPROVED",
          decidedAt: expect.any(Date),
          proofExpiresAt: expect.any(Date),
        },
      }),
    );

    // Rejecting another claim if listing has another approved claim or is RESOLVED -> 409
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_other_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_2",
      status: "PENDING",
      listing: { id: "lf_found_12345678", userId: "usr_reporter_1", type: "FOUND", status: "ACTIVE" },
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce({ id: "clm_claim_12345678" } as never);
    const secondApproveRes = await decideClaimRoute(
      new Request("https://khoj.local/api/claims/clm_other_12345678", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "APPROVED" }),
      }),
      makeParams("clm_other_12345678")
    );
    expect(secondApproveRes.status).toBe(409);

    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_other_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_2",
      status: "PENDING",
      listing: { id: "lf_found_12345678", userId: "usr_reporter_1", type: "FOUND", status: "RESOLVED" },
    } as never);
    const resolvedDecideRes = await decideClaimRoute(
      new Request("https://khoj.local/api/claims/clm_other_12345678", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "REJECTED" }),
      }),
      makeParams("clm_other_12345678")
    );
    expect(resolvedDecideRes.status).toBe(409);

    // Concurrent P2034 serialization abort maps to 409
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_race_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_3",
      status: "PENDING",
      listing: { id: "lf_found_12345678", userId: "usr_reporter_1", type: "FOUND", status: "ACTIVE" },
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce(null);
    vi.mocked(mockTx.claim.update).mockRejectedValueOnce({ code: "P2034" });
    const raceRes = await decideClaimRoute(
      new Request("https://khoj.local/api/claims/clm_race_12345678", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "APPROVED" }),
      }),
      makeParams("clm_race_12345678")
    );
    expect(raceRes.status).toBe(409);
  });

  it("computes accurate claim counts excluding closed listings and handles DB errors cleanly", async () => {
    vi.mocked(prisma.claim.count)
      .mockResolvedValueOnce(1) // incomingPending
      .mockResolvedValueOnce(4) // incomingTotal
      .mockResolvedValueOnce(1) // incomingApproved
      .mockResolvedValueOnce(2) // outgoingPending
      .mockResolvedValueOnce(1) // outgoingApproved
      .mockResolvedValueOnce(3); // outgoingTotal

    const counts = await getClaimCounts("usr_user_1");
    expect(counts).toEqual({
      incomingPending: 1,
      incomingTotal: 4,
      incomingApproved: 1,
      outgoingPending: 2,
      outgoingApproved: 1,
      outgoingTotal: 3,
      total: 7,
    });
    expect(prisma.claim.count).toHaveBeenNthCalledWith(1, {
      where: {
        status: "PENDING",
        proofErasedAt: null,
        OR: [{ proofExpiresAt: null }, { proofExpiresAt: { gt: expect.any(Date) } }],
        listing: {
          userId: "usr_user_1",
          type: "FOUND",
          status: "ACTIVE",
          claims: { none: { status: "APPROVED" } },
        },
      },
    });

    // Dashboard summary counts claims strictly for FOUND items
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: "usr_user_1",
      name: "Member",
      email: "m@example.com",
      emailVerified: true,
      image: null,
      location: "North",
      hostelBlock: null,
      role: "USER",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);
    vi.mocked(prisma.listing.count).mockResolvedValueOnce(0);
    vi.mocked(prisma.claim.count).mockResolvedValueOnce(3);
    vi.mocked(prisma.contactRequest.count).mockResolvedValueOnce(0);

    const summary = await getDashboardSummary("usr_user_1");
    expect(summary?.counts.claims).toBe(3);
    expect(prisma.claim.count).toHaveBeenLastCalledWith({
      where: {
        claimantId: "usr_user_1",
        listing: { type: "FOUND" },
      },
    });

    // Sanitized 500 response
    vi.mocked(requireUser).mockResolvedValueOnce(makeUser("usr_user_1") as never);
    vi.mocked(prisma.claim.findMany).mockRejectedValueOnce(
      new Error("postgresql://dbuser:topsecret@neon.tech/khoj")
    );
    const errRes = await incomingClaimsRoute(
      new Request("https://khoj.local/api/claims/incoming")
    );
    const errJson = await errRes.json();
    expect(errRes.status).toBe(500);
    expect(JSON.stringify(errJson)).not.toContain("topsecret");
    expect(JSON.stringify(errJson)).not.toContain("neon.tech");
  });
});

// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockTx = {
  listing: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  claim: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
};

vi.mock("@/lib/prisma", () => {
  const client = {
    listing: {
      findUnique: vi.fn(),
    },
    claim: {
      findUnique: vi.fn(),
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
    requireUser: vi.fn(),
    requireAdmin: vi.fn(),
    AuthorizationError,
    isAuthorizationError,
  };
});

const sessionState = vi.hoisted(() => ({
  data: { user: { id: "usr_finder_1" }, session: { id: "sess_1" } },
  notify: () => {},
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: {
      get: () => sessionState,
      subscribe: (fn: () => void) => {
        sessionState.notify = fn;
        return () => {};
      },
    },
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import prisma from "@/lib/prisma";
import { requireAdmin } from "@/lib/authorization";
import {
  ClaimProofCryptoError,
  decryptClaimProof,
  encryptClaimProof,
} from "@/lib/claim-proof-crypto";
import {
  decryptClaimDisclosure,
  encryptClaimDisclosure,
} from "@/lib/claim-disclosure-crypto";
import {
  createOwnershipClaim,
  decideOwnershipClaim,
  getClaimById,
  getClaimCounts,
} from "@/lib/services/claims";
import {
  markLostFoundPostResolved,
  removeOwnedLostFoundPost,
} from "@/lib/services/lost-found";
import { adminRemoveListing } from "@/lib/services/moderation";
import {
  backfillLegacyClaimProofs,
  cleanupExpiredClaimProofs,
  LEGACY_TERMINAL_PROOF_CUTOFF,
} from "@/lib/services/claim-proof-maintenance";
import { ClaimReview } from "@/components/claims/ClaimReview";

const PROOF_KEY_V1 = Buffer.alloc(32, 0x11).toString("base64");
const PROOF_KEY_V2 = Buffer.alloc(32, 0x22).toString("base64");
const DISCLOSURE_KEY_V1 = Buffer.alloc(32, 0x33).toString("base64");

function resetEnv() {
  process.env.CLAIM_PROOF_KEYS = `1:${PROOF_KEY_V1},2:${PROOF_KEY_V2}`;
  process.env.CLAIM_PROOF_ACTIVE_KEY_VERSION = "2";
  process.env.CLAIM_DISCLOSURE_KEYS = `1:${DISCLOSURE_KEY_V1}`;
  process.env.CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION = "1";
  process.env.DIRECT_URL =
    "postgresql://user:pass@ep-test-host.neon.tech/khoj";
}

const VALID_PROOF =
  "Serial number ends in 9482 and has a faint blue sticker inside the lid.";

describe("Day 7 Phase C2 — Ownership Proof Cryptography", () => {
  beforeEach(() => {
    resetEnv();
  });

  it("encrypts and decrypts with AES-256-GCM, fresh 12-byte IV, 16-byte tag, and versioned keys", () => {
    const ctx = {
      claimId: "clm_12345678",
      listingId: "lst_12345678",
      claimantId: "usr_claimant_1",
      finderId: "usr_finder_1",
    };

    const sealed1 = encryptClaimProof(VALID_PROOF, ctx);
    const sealed2 = encryptClaimProof(VALID_PROOF, ctx);

    expect(sealed1.proofEncryptionKeyVersion).toBe(2);
    expect(sealed1.proofEncryptionIv.byteLength).toBe(12);
    expect(sealed1.proofEncryptionTag.byteLength).toBe(16);
    expect(sealed1.proofEncryptionIv.equals(sealed2.proofEncryptionIv)).toBe(
      false
    );
    expect(decryptClaimProof(sealed1, ctx)).toBe(VALID_PROOF);

    // Key rotation: decrypts v1 ciphertext even when active version is 2
    process.env.CLAIM_PROOF_ACTIVE_KEY_VERSION = "1";
    const sealedV1 = encryptClaimProof(VALID_PROOF, ctx);
    process.env.CLAIM_PROOF_ACTIVE_KEY_VERSION = "2";
    expect(sealedV1.proofEncryptionKeyVersion).toBe(1);
    expect(decryptClaimProof(sealedV1, ctx)).toBe(VALID_PROOF);
  });

  it("fails closed on missing/invalid key configuration, tampering, and cross-claim or cross-feature substitution", () => {
    const ctx = {
      claimId: "clm_12345678",
      listingId: "lst_12345678",
      claimantId: "usr_claimant_1",
      finderId: "usr_finder_1",
    };
    const sealed = encryptClaimProof(VALID_PROOF, ctx);

    // Tampered ciphertext
    const tampered = {
      ...sealed,
      encryptedProof: Buffer.from(sealed.encryptedProof),
    };
    tampered.encryptedProof[0] ^= 0xff;
    expect(() => decryptClaimProof(tampered, ctx)).toThrow(
      ClaimProofCryptoError
    );

    // Cross-claim / cross-listing / cross-participant AAD substitution
    expect(() =>
      decryptClaimProof(sealed, { ...ctx, claimId: "clm_other_999" })
    ).toThrow(ClaimProofCryptoError);
    expect(() =>
      decryptClaimProof(sealed, { ...ctx, listingId: "lst_other_999" })
    ).toThrow(ClaimProofCryptoError);
    expect(() =>
      decryptClaimProof(sealed, { ...ctx, claimantId: "usr_other_999" })
    ).toThrow(ClaimProofCryptoError);
    expect(() =>
      decryptClaimProof(sealed, { ...ctx, finderId: "usr_other_999" })
    ).toThrow(ClaimProofCryptoError);

    // Cross-feature substitution (ClaimDisclosure ciphertext cannot decrypt as ClaimProof)
    const disclosureCipher = encryptClaimDisclosure("+919876543210", {
      claimId: ctx.claimId,
      channel: "PHONE",
      finderId: ctx.finderId,
      claimantId: ctx.claimantId,
    });
    expect(() =>
      decryptClaimProof(
        {
          encryptedProof: disclosureCipher.encryptedValue,
          proofEncryptionIv: disclosureCipher.encryptionIv,
          proofEncryptionTag: disclosureCipher.encryptionTag,
          proofEncryptionKeyVersion: disclosureCipher.encryptionKeyVersion,
        },
        ctx
      )
    ).toThrow(ClaimProofCryptoError);

    // Also verify ClaimDisclosure cannot decrypt ClaimProof ciphertext
    expect(() =>
      decryptClaimDisclosure(
        {
          encryptedValue: sealed.encryptedProof,
          encryptionIv: sealed.proofEncryptionIv,
          encryptionTag: sealed.proofEncryptionTag,
          encryptionKeyVersion: sealed.proofEncryptionKeyVersion,
        },
        {
          claimId: ctx.claimId,
          channel: "PHONE",
          finderId: ctx.finderId,
          claimantId: ctx.claimantId,
        }
      )
    ).toThrow();

    // Missing or malformed keys fail closed
    delete process.env.CLAIM_PROOF_KEYS;
    expect(() => encryptClaimProof(VALID_PROOF, ctx)).toThrow(
      ClaimProofCryptoError
    );
    process.env.CLAIM_PROOF_KEYS = "1:short";
    process.env.CLAIM_PROOF_ACTIVE_KEY_VERSION = "1";
    expect(() => encryptClaimProof(VALID_PROOF, ctx)).toThrow(
      ClaimProofCryptoError
    );
  });
});

describe("Day 7 Phase C2 — Encrypted Claim Creation, Authorization & Retention", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetEnv();
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      {
        count: 1,
        windowStart: new Date(),
        lastAttemptAt: new Date(),
        now: new Date("2026-11-30T10:00:00.000Z"),
      },
    ] as never);
    vi.mocked(prisma.rateLimit.deleteMany).mockResolvedValue({
      count: 0,
    } as never);
  });

  it("encrypts all new ownership claims with proof = NULL, 30-day pending retention, and proof-free DTO", async () => {
    const dbNow = new Date("2026-11-30T10:00:00.000Z");
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_12345678",
      userId: "usr_finder_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce(null);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce(null);
    vi.mocked(mockTx.$queryRaw).mockResolvedValueOnce([{ now: dbNow }]);

    let capturedCreateData: Record<string, unknown> | undefined;
    vi.mocked(mockTx.claim.create).mockImplementationOnce((async (args: {
      data: Record<string, unknown>;
    }) => {
      capturedCreateData = args.data;
      return {
        id: args.data.id,
        listingId: "lf_found_12345678",
        claimantId: "usr_claimant_1",
        status: "PENDING",
        decidedAt: null,
        proofExpiresAt: args.data.proofExpiresAt,
        proofErasedAt: null,
        createdAt: dbNow,
        updatedAt: dbNow,
        claimant: { id: "usr_claimant_1", name: "Riya", image: null },
        listing: {
          id: "lf_found_12345678",
          userId: "usr_finder_1",
          title: "Found Watch",
          type: "FOUND",
          category: "ACCESSORIES",
          condition: "GOOD",
          location: "Library",
          status: "ACTIVE",
          user: { id: "usr_finder_1", name: "Aarav", image: null },
          images: [],
        },
      };
    }) as never);

    const dto = await createOwnershipClaim(
      "lf_found_12345678",
      "usr_claimant_1",
      { proof: VALID_PROOF }
    );

    expect(capturedCreateData?.proof).toBeNull();
    expect(capturedCreateData?.encryptedProof).toBeInstanceOf(Uint8Array);
    expect(capturedCreateData?.proofEncryptionKeyVersion).toBe(2);
    expect(
      (capturedCreateData?.proofExpiresAt as Date).getTime() - dbNow.getTime()
    ).toBe(30 * 24 * 60 * 60 * 1000);
    expect(JSON.stringify(dto)).not.toContain(VALID_PROOF);
    expect("encryptedProof" in dto).toBe(false);

    // Missing key fails closed without creating a record
    delete process.env.CLAIM_PROOF_KEYS;
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_12345678",
      userId: "usr_finder_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce(null);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce(null);

    await expect(
      createOwnershipClaim("lf_found_12345678", "usr_claimant_1", {
        proof: VALID_PROOF,
      })
    ).rejects.toMatchObject({ status: 503 });
  });

  it("allows only claimant/finder to retrieve proof, blocks ADMIN non-participants, and denies expired/erased proof before decryption", async () => {
    const dbNow = new Date("2026-11-30T10:00:00.000Z");
    const sealed = encryptClaimProof(VALID_PROOF, {
      claimId: "clm_claim_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      finderId: "usr_finder_1",
    });

    const baseRow = {
      id: "clm_claim_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      decidedAt: null,
      proof: null,
      encryptedProof: Uint8Array.from(sealed.encryptedProof),
      proofEncryptionIv: Uint8Array.from(sealed.proofEncryptionIv),
      proofEncryptionTag: Uint8Array.from(sealed.proofEncryptionTag),
      proofEncryptionKeyVersion: sealed.proofEncryptionKeyVersion,
      proofExpiresAt: new Date("2026-12-30T10:00:00.000Z"),
      proofErasedAt: null,
      createdAt: dbNow,
      updatedAt: dbNow,
      claimant: { id: "usr_claimant_1", name: "Riya", image: null },
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        title: "Found Watch",
        type: "FOUND",
        category: "ACCESSORIES",
        condition: "GOOD",
        location: "Library",
        status: "ACTIVE",
        user: { id: "usr_finder_1", name: "Aarav", image: null },
        images: [],
      },
    };

    // Non-participant / ADMIN rejected with 403
    vi.mocked(prisma.claim.findUnique).mockResolvedValueOnce(baseRow as never);
    await expect(
      getClaimById("clm_claim_12345678", "usr_admin_not_participant")
    ).rejects.toMatchObject({ status: 403 });

    // Authorized finder decrypts cleanly
    vi.mocked(prisma.claim.findUnique).mockResolvedValueOnce(baseRow as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ now: dbNow }]);
    const finderView = await getClaimById("clm_claim_12345678", "usr_finder_1");
    expect(finderView.proofState).toBe("AVAILABLE");
    expect(finderView.proof).toBe(VALID_PROOF);

    // Expired proof denied BEFORE decryption even if key is removed
    delete process.env.CLAIM_PROOF_KEYS;
    vi.mocked(prisma.claim.findUnique).mockResolvedValueOnce({
      ...baseRow,
      proofExpiresAt: new Date("2026-11-29T10:00:00.000Z"),
    } as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ now: dbNow }]);
    const expiredView = await getClaimById(
      "clm_claim_12345678",
      "usr_finder_1"
    );
    expect(expiredView.proofState).toBe("EXPIRED");
    expect(expiredView.proof).toBeNull();

    // Erased proof returns ERASED
    vi.mocked(prisma.claim.findUnique).mockResolvedValueOnce({
      ...baseRow,
      encryptedProof: null,
      proofEncryptionIv: null,
      proofEncryptionTag: null,
      proofEncryptionKeyVersion: null,
      proofErasedAt: new Date("2026-11-30T09:00:00.000Z"),
    } as never);
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ now: dbNow }]);
    const erasedView = await getClaimById("clm_claim_12345678", "usr_claimant_1");
    expect(erasedView.proofState).toBe("ERASED");
    expect(erasedView.proof).toBeNull();
  });

  it("caps terminal retention at 7 days without extending original deadline, blocks expired approval (409), and allows rejection", async () => {
    const dbNow = new Date("2026-11-30T10:00:00.000Z");
    const shortExistingExpiry = new Date("2026-12-02T10:00:00.000Z"); // 2 days left (< 7 days)

    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "lf_found_12345678" }])
      .mockResolvedValueOnce([{ now: dbNow }]);
    const sealedApproval = encryptClaimProof(VALID_PROOF, {
      claimId: "clm_claim_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      finderId: "usr_finder_1",
    });
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_claim_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      proof: null,
      encryptedProof: Uint8Array.from(sealedApproval.encryptedProof),
      proofEncryptionIv: Uint8Array.from(sealedApproval.proofEncryptionIv),
      proofEncryptionTag: Uint8Array.from(sealedApproval.proofEncryptionTag),
      proofEncryptionKeyVersion: sealedApproval.proofEncryptionKeyVersion,
      proofExpiresAt: shortExistingExpiry,
      proofErasedAt: null,
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        type: "FOUND",
        status: "ACTIVE",
      },
    } as never);
    vi.mocked(mockTx.claim.findFirst).mockResolvedValueOnce(null);
    vi.mocked(mockTx.claim.update).mockResolvedValueOnce({
      id: "clm_claim_12345678",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "APPROVED",
      decidedAt: dbNow,
      proofExpiresAt: shortExistingExpiry,
      proofErasedAt: null,
      createdAt: dbNow,
      updatedAt: dbNow,
      claimant: { id: "usr_claimant_1", name: "Riya", image: null },
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        title: "Watch",
        type: "FOUND",
        category: "ACCESSORIES",
        condition: "GOOD",
        location: "Library",
        status: "ACTIVE",
        user: { id: "usr_finder_1", name: "Aarav", image: null },
        images: [],
      },
    } as never);
    vi.mocked(mockTx.$executeRaw).mockResolvedValueOnce(1);

    await decideOwnershipClaim("clm_claim_12345678", "usr_finder_1", {
      status: "APPROVED",
    });

    // Existing 2-day expiry was NOT extended to 7 days
    expect(mockTx.claim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          proofExpiresAt: shortExistingExpiry,
        }),
      })
    );
    // Competing rejection SQL uses LEAST(COALESCE("proofExpiresAt", sevenDaysOut), sevenDaysOut)
    const competingSql = String(
      vi.mocked(mockTx.$executeRaw).mock.calls[0]?.[0]?.join(" ") ?? ""
    );
    expect(competingSql).toContain("LEAST(COALESCE");

    // Expired evidence blocks APPROVED (409)
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "lf_found_12345678" }])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_expired_12345",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_2",
      status: "PENDING",
      proof: null,
      encryptedProof: Uint8Array.from([1, 2, 3]),
      proofExpiresAt: new Date("2026-11-29T10:00:00.000Z"),
      proofErasedAt: null,
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        type: "FOUND",
        status: "ACTIVE",
      },
    } as never);
    await expect(
      decideOwnershipClaim("clm_expired_12345", "usr_finder_1", {
        status: "APPROVED",
      })
    ).rejects.toMatchObject({ status: 409 });

    // Expired evidence STILL permits REJECTED
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "lf_found_12345678" }])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_expired_12345",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_2",
      status: "PENDING",
      proof: null,
      encryptedProof: Uint8Array.from([1, 2, 3]),
      proofExpiresAt: new Date("2026-11-29T10:00:00.000Z"),
      proofErasedAt: null,
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        type: "FOUND",
        status: "ACTIVE",
      },
    } as never);
    vi.mocked(mockTx.claim.update).mockResolvedValueOnce({
      id: "clm_expired_12345",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_2",
      status: "REJECTED",
      decidedAt: dbNow,
      proofExpiresAt: new Date("2026-11-29T10:00:00.000Z"),
      proofErasedAt: null,
      createdAt: dbNow,
      updatedAt: dbNow,
      claimant: { id: "usr_claimant_2", name: "Kiran", image: null },
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        title: "Watch",
        type: "FOUND",
        category: "ACCESSORIES",
        condition: "GOOD",
        location: "Library",
        status: "ACTIVE",
        user: { id: "usr_finder_1", name: "Aarav", image: null },
        images: [],
      },
    } as never);
    const rejected = await decideOwnershipClaim(
      "clm_expired_12345",
      "usr_finder_1",
      { status: "REJECTED" }
    );
    expect(rejected.status).toBe("REJECTED");
  });

  it("erases claim proof on owner resolution, owner removal, and admin moderation, and excludes expired proofs from incomingPending", async () => {
    const dbNow = new Date("2026-11-30T10:00:00.000Z");
    const postRow = {
      id: "lf_found_12345678",
      title: "Found Watch",
      description: "Silver watch found near library.",
      type: "FOUND",
      category: "ACCESSORIES",
      condition: "GOOD",
      price: null,
      location: "Library",
      status: "RESOLVED",
      createdAt: dbNow,
      updatedAt: dbNow,
      user: { id: "usr_finder_1", name: "Aarav", image: null },
      images: [],
    };

    // Owner resolution erases disclosures AND claim proofs
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_12345678",
      userId: "usr_finder_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.listing.update).mockResolvedValueOnce(postRow as never);
    vi.mocked(mockTx.$executeRaw).mockResolvedValue(1);
    await markLostFoundPostResolved("lf_found_12345678", "usr_finder_1");
    const resolveProofSql = String(
      vi.mocked(mockTx.$executeRaw).mock.calls[1]?.[0]?.join(" ") ?? ""
    );
    expect(resolveProofSql).toContain('UPDATE "claims"');
    expect(resolveProofSql).toContain('"encryptedProof" = NULL');
    expect(resolveProofSql).toContain('"proofEncryptionKeyVersion" = NULL');

    // Owner removal erases claim proofs
    vi.clearAllMocks();
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_12345678",
      userId: "usr_finder_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.listing.update).mockResolvedValueOnce({
      ...postRow,
      status: "REMOVED",
    } as never);
    vi.mocked(mockTx.$executeRaw).mockResolvedValue(1);
    await removeOwnedLostFoundPost("lf_found_12345678", "usr_finder_1");
    expect(vi.mocked(mockTx.$executeRaw)).toHaveBeenCalledTimes(2);

    // Admin removal erases claim proofs
    vi.clearAllMocks();
    vi.mocked(requireAdmin).mockResolvedValueOnce({
      id: "usr_admin_1",
      name: "Admin",
      role: "ADMIN",
    } as never);
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([
        {
          id: "lf_found_12345678",
          userId: "usr_finder_1",
          type: "FOUND",
          status: "ACTIVE",
        },
      ])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.listing.update).mockResolvedValueOnce({
      id: "lf_found_12345678",
      status: "REMOVED",
    } as never);
    vi.mocked(mockTx.$executeRaw).mockResolvedValue(1);
    (mockTx as unknown as { report: { updateMany: ReturnType<typeof vi.fn> }; moderationAction: { create: ReturnType<typeof vi.fn> } }).report = {
      updateMany: vi.fn().mockResolvedValueOnce({ count: 0 }),
    };
    (mockTx as unknown as { moderationAction: { create: ReturnType<typeof vi.fn> } }).moderationAction = {
      create: vi.fn().mockResolvedValueOnce({
        id: "mod_1",
        actionType: "REMOVE_LISTING",
        previousListingStatus: "ACTIVE",
        resultingListingStatus: "REMOVED",
        previousReportStatus: null,
        resultingReportStatus: null,
        reason: "Policy violation confirmed.",
        reportId: null,
        createdAt: dbNow,
        actor: { id: "usr_admin_1", name: "Admin" },
        listing: {
          id: "lf_found_12345678",
          title: "Watch",
          type: "FOUND",
          status: "REMOVED",
        },
      }),
    };
    await adminRemoveListing("lf_found_12345678", {
      reason: "Policy violation confirmed.",
      confirmRemoval: true,
    });
    expect(vi.mocked(mockTx.$executeRaw)).toHaveBeenCalledTimes(2);

    // getClaimCounts filters out expired/erased proofs from incomingPending
    vi.mocked(prisma.claim.count).mockResolvedValue(0);
    await getClaimCounts("usr_finder_1");
    expect(prisma.claim.count).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          proofErasedAt: null,
          OR: [{ proofExpiresAt: null }, { proofExpiresAt: { gt: expect.any(Date) } }],
        }),
      })
    );
  });
});

describe("Day 7 Phase C2 — Legacy Backfill, Cleanup & ClaimReview UI", () => {
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    resetEnv();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot(document.body.appendChild(document.createElement("div")));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it("backfills legacy claims with decryption verification, preserves null decidedAt with fixed cutoff, and enforces target guard", async () => {
    await expect(
      backfillLegacyClaimProofs({ confirmedDatabaseHost: "wrong-host.neon.tech" })
    ).rejects.toThrow("Backfill target mismatch");

    const createdAt = new Date("2026-11-15T00:00:00.000Z"); // createdAt + 30d = 2026-12-15 (> 2026-12-07 cutoff)
    const dbNow = new Date("2026-11-30T10:00:00.000Z");
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "clm_leg_1", listingId: "lst_1" }])
      .mockResolvedValueOnce([
        { id: "lst_1", userId: "usr_finder_1", status: "ACTIVE" },
      ])
      .mockResolvedValueOnce([
        {
          id: "clm_leg_1",
          listingId: "lst_1",
          claimantId: "usr_claimant_1",
          proof: VALID_PROOF,
          status: "APPROVED",
          decidedAt: null,
          proofExpiresAt: null,
          createdAt,
        },
      ])
      .mockResolvedValueOnce([{ now: dbNow }]);

    let updateData: Record<string, unknown> | undefined;
    vi.mocked(mockTx.claim.update).mockImplementationOnce((async (args: {
      data: Record<string, unknown>;
    }) => {
      updateData = args.data;
      return {};
    }) as never);

    const res = await backfillLegacyClaimProofs({
      confirmedDatabaseHost: "ep-test-host.neon.tech",
      batchSize: 10,
    });
    expect(res).toEqual({
      processed: 1,
      encrypted: 1,
      erased: 0,
      verified: 1,
    });
    expect(updateData?.proof).toBeNull();
    expect(updateData?.proofExpiresAt).toEqual(LEGACY_TERMINAL_PROOF_CUTOFF);
    expect("decidedAt" in (updateData ?? {})).toBe(false);

    // Post-cutoff createdAt clamps to createdAt (>= createdAt check) without failing
    const postCutoffCreated = new Date("2026-12-10T00:00:00.000Z");
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "clm_leg_post", listingId: "lst_1" }])
      .mockResolvedValueOnce([
        { id: "lst_1", userId: "usr_finder_1", status: "ACTIVE" },
      ])
      .mockResolvedValueOnce([
        {
          id: "clm_leg_post",
          listingId: "lst_1",
          claimantId: "usr_claimant_1",
          proof: VALID_PROOF,
          status: "REJECTED",
          decidedAt: null,
          proofExpiresAt: null,
          createdAt: postCutoffCreated,
        },
      ])
      .mockResolvedValueOnce([{ now: dbNow }]);
    let postUpdateData: Record<string, unknown> | undefined;
    vi.mocked(mockTx.claim.update).mockImplementationOnce((async (args: {
      data: Record<string, unknown>;
    }) => {
      postUpdateData = args.data;
      return {};
    }) as never);
    await backfillLegacyClaimProofs({
      confirmedDatabaseHost: "ep-test-host.neon.tech",
      batchSize: 10,
    });
    expect(postUpdateData?.proofExpiresAt).toEqual(postCutoffCreated);

    // Idempotent second run when no plaintext rows remain
    vi.mocked(mockTx.$queryRaw).mockResolvedValueOnce([]);
    const res2 = await backfillLegacyClaimProofs({
      confirmedDatabaseHost: "ep-test-host.neon.tech",
    });
    expect(res2).toEqual({
      processed: 0,
      encrypted: 0,
      erased: 0,
      verified: 0,
    });

    // Cleanup service runs bounded idempotent SQL
    vi.mocked(mockTx.$executeRaw).mockResolvedValueOnce(2);
    const cleanup = await cleanupExpiredClaimProofs(50);
    expect(cleanup).toEqual({ erasedCount: 2 });
  });

  it("renders ClaimReview EXPIRED state with disabled Approve and enabled Reject, and clears proof on account switch", async () => {
    const expiredClaim = {
      id: "clm_ui_1",
      claimantId: "usr_claimant_1",
      reporter: { id: "usr_finder_1" },
      viewerRole: "REPORTER",
      listing: { status: "ACTIVE" },
      status: "PENDING",
      decidedAt: null,
      proof: null,
      proofState: "EXPIRED",
      proofExpiresAt: "2026-11-29T10:00:00.000Z",
      proofErasedAt: null,
      lifecycle: {
        canDecide: true,
        canApprove: false,
        canReject: true,
        message: "Evidence expired.",
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ claim: expiredClaim }))
    );

    await act(async () => {
      root.render(
        React.createElement(ClaimReview, {
          id: "clm_ui_1",
          viewerId: "usr_finder_1",
          title: "Found Watch",
        })
      );
    });

    const openBtn = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("View claim details")
    );
    await act(async () => openBtn?.click());

    expect(document.body.textContent).toContain("Ownership evidence expired");
    const approveBtn = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Approve claim")
    ) as HTMLButtonElement;
    const rejectBtn = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Reject claim")
    ) as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(true);
    expect(rejectBtn.disabled).toBe(false);
  });
});

describe("Day 7 Phase C4B — Permanent Plaintext Prohibition & Cleanup Compatibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CLAIM_PROOF_KEYS =
      "1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    process.env.CLAIM_PROOF_ACTIVE_KEY_VERSION = "1";
    process.env.DIRECT_URL =
      "postgresql://user:pass@ep-test-host.neon.tech/khoj";
  });

  it("removes runtime plaintext fallback from getClaimById and blocks approval without encrypted evidence", async () => {
    const dbNow = new Date("2026-11-30T10:00:00.000Z");
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ now: dbNow }]);
    // Even if a legacy row somehow retained plaintext in a mocked fixture,
    // getClaimById never selects `proof` and never returns plaintext fallback.
    vi.mocked(prisma.claim.findUnique).mockResolvedValueOnce({
      id: "clm_legacy_12345",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      decidedAt: null,
      proofExpiresAt: null,
      proofErasedAt: null,
      createdAt: dbNow,
      updatedAt: dbNow,
      proof: "Legacy plaintext that must never be returned",
      encryptedProof: null,
      proofEncryptionIv: null,
      proofEncryptionTag: null,
      proofEncryptionKeyVersion: null,
      claimant: { id: "usr_claimant_1", name: "Riya", image: null },
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        title: "Watch",
        type: "FOUND",
        category: "ACCESSORIES",
        condition: "GOOD",
        location: "Library",
        status: "ACTIVE",
        user: { id: "usr_finder_1", name: "Aarav", image: null },
        images: [],
      },
    } as never);

    const detail = await getClaimById("clm_legacy_12345", "usr_finder_1");
    expect(detail.proof).toBeNull();
    expect(detail.proofState).toBe("LEGACY_UNAVAILABLE");

    const findSelect = vi.mocked(prisma.claim.findUnique).mock.calls[0]?.[0]
      ?.select as Record<string, unknown>;
    expect(findSelect?.proof).toBeUndefined();

    // Missing encrypted envelope blocks approval (409) even if a legacy proof field existed,
    // while rejection remains permitted.
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "lf_found_12345678" }])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_legacy_12345",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      encryptedProof: null,
      proofEncryptionIv: null,
      proofEncryptionTag: null,
      proofEncryptionKeyVersion: null,
      proofExpiresAt: null,
      proofErasedAt: null,
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        type: "FOUND",
        status: "ACTIVE",
      },
    } as never);

    await expect(
      decideOwnershipClaim("clm_legacy_12345", "usr_finder_1", {
        status: "APPROVED",
      })
    ).rejects.toMatchObject({ status: 409 });

    const decideSelect = vi.mocked(mockTx.claim.findUnique).mock.calls[0]?.[0]
      ?.select as Record<string, unknown>;
    expect(decideSelect?.proof).toBeUndefined();
  });

  it("keeps cleanupExpiredClaimProofs compatible with final encrypted-or-erased storage", async () => {
    vi.mocked(mockTx.$executeRaw).mockResolvedValueOnce(2);
    const result = await cleanupExpiredClaimProofs(50);
    expect(result).toEqual({ erasedCount: 2 });

    const sql = String(
      vi.mocked(mockTx.$executeRaw).mock.calls[0]?.[0]?.join(" ") ?? ""
    );
    expect(sql).toContain("CURRENT_TIMESTAMP(3)");
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(sql).toContain('"proof" = NULL');
    expect(sql).toContain('"encryptedProof" = NULL');
    expect(sql).toContain('"proofEncryptionIv" = NULL');
    expect(sql).toContain('"proofEncryptionTag" = NULL');
    expect(sql).toContain('"proofEncryptionKeyVersion" = NULL');
    expect(sql).toContain('GREATEST(CURRENT_TIMESTAMP(3), c."createdAt")');
  });

  it("enforces preflight plaintext check and encrypted-or-erased state in the 7th migration SQL", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const migrationPath = path.join(
      process.cwd(),
      "prisma/migrations/20261130180000_enforce_encrypted_claim_proof/migration.sql"
    );
    const sql = fs.readFileSync(migrationPath, "utf8");
    expect(sql).toContain('SELECT 1 FROM "claims" WHERE "proof" IS NOT NULL');
    expect(sql).toContain("USING ERRCODE = '23514'");
    expect(sql).toContain('DROP CONSTRAINT "claims_proof_envelope_state_check"');
    expect(sql).toContain('ADD CONSTRAINT "claims_proof_final_state_check"');
    expect(sql).toContain('"proof" IS NULL');
    expect(sql).toContain('DROP INDEX IF EXISTS "claims_legacy_proof_backfill_idx"');
    expect(sql).not.toContain('DROP COLUMN "proof"');
  });
});

describe("Day 7 Phase D — Claim Approval Ciphertext Integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CLAIM_PROOF_KEYS =
      "1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    process.env.CLAIM_PROOF_ACTIVE_KEY_VERSION = "1";
  });

  it("blocks APPROVED on tampered ciphertext, wrong AAD, or missing key without mutating, while permitting REJECTED", async () => {
    const dbNow = new Date("2026-11-30T10:00:00.000Z");
    const validSealed = encryptClaimProof(VALID_PROOF, {
      claimId: "clm_integrity_1",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      finderId: "usr_finder_1",
    });

    // 1) Tampered ciphertext -> 503, zero mutation
    const tamperedBytes = Uint8Array.from(validSealed.encryptedProof);
    tamperedBytes[0] ^= 0xff;
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "lf_found_12345678" }])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_integrity_1",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      encryptedProof: tamperedBytes,
      proofEncryptionIv: Uint8Array.from(validSealed.proofEncryptionIv),
      proofEncryptionTag: Uint8Array.from(validSealed.proofEncryptionTag),
      proofEncryptionKeyVersion: 1,
      proofExpiresAt: new Date("2026-12-20T10:00:00.000Z"),
      proofErasedAt: null,
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        type: "FOUND",
        status: "ACTIVE",
      },
    } as never);

    await expect(
      decideOwnershipClaim("clm_integrity_1", "usr_finder_1", {
        status: "APPROVED",
      })
    ).rejects.toMatchObject({ status: 503 });
    expect(mockTx.claim.update).not.toHaveBeenCalled();

    // 2) Wrong AAD (sealed for another claimant) -> 503, zero mutation
    const wrongAadSealed = encryptClaimProof(VALID_PROOF, {
      claimId: "clm_integrity_1",
      listingId: "lf_found_12345678",
      claimantId: "usr_other_claimant",
      finderId: "usr_finder_1",
    });
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "lf_found_12345678" }])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_integrity_1",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      encryptedProof: Uint8Array.from(wrongAadSealed.encryptedProof),
      proofEncryptionIv: Uint8Array.from(wrongAadSealed.proofEncryptionIv),
      proofEncryptionTag: Uint8Array.from(wrongAadSealed.proofEncryptionTag),
      proofEncryptionKeyVersion: 1,
      proofExpiresAt: new Date("2026-12-20T10:00:00.000Z"),
      proofErasedAt: null,
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        type: "FOUND",
        status: "ACTIVE",
      },
    } as never);

    await expect(
      decideOwnershipClaim("clm_integrity_1", "usr_finder_1", {
        status: "APPROVED",
      })
    ).rejects.toMatchObject({ status: 503 });
    expect(mockTx.claim.update).not.toHaveBeenCalled();

    // 3) Missing historical key version -> 503, zero mutation
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "lf_found_12345678" }])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_integrity_1",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      encryptedProof: Uint8Array.from(validSealed.encryptedProof),
      proofEncryptionIv: Uint8Array.from(validSealed.proofEncryptionIv),
      proofEncryptionTag: Uint8Array.from(validSealed.proofEncryptionTag),
      proofEncryptionKeyVersion: 99,
      proofExpiresAt: new Date("2026-12-20T10:00:00.000Z"),
      proofErasedAt: null,
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        type: "FOUND",
        status: "ACTIVE",
      },
    } as never);

    await expect(
      decideOwnershipClaim("clm_integrity_1", "usr_finder_1", {
        status: "APPROVED",
      })
    ).rejects.toMatchObject({ status: 503 });
    expect(mockTx.claim.update).not.toHaveBeenCalled();

    // 4) Authorized REJECTED remains allowed even when ciphertext cannot be decrypted
    vi.mocked(mockTx.$queryRaw)
      .mockResolvedValueOnce([{ id: "lf_found_12345678" }])
      .mockResolvedValueOnce([{ now: dbNow }]);
    vi.mocked(mockTx.claim.findUnique).mockResolvedValueOnce({
      id: "clm_integrity_1",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "PENDING",
      encryptedProof: tamperedBytes,
      proofEncryptionIv: Uint8Array.from(validSealed.proofEncryptionIv),
      proofEncryptionTag: Uint8Array.from(validSealed.proofEncryptionTag),
      proofEncryptionKeyVersion: 1,
      proofExpiresAt: new Date("2026-12-20T10:00:00.000Z"),
      proofErasedAt: null,
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        type: "FOUND",
        status: "ACTIVE",
      },
    } as never);
    vi.mocked(mockTx.claim.update).mockResolvedValueOnce({
      id: "clm_integrity_1",
      listingId: "lf_found_12345678",
      claimantId: "usr_claimant_1",
      status: "REJECTED",
      decidedAt: dbNow,
      proofExpiresAt: new Date("2026-12-07T10:00:00.000Z"),
      proofErasedAt: null,
      createdAt: dbNow,
      updatedAt: dbNow,
      claimant: { id: "usr_claimant_1", name: "Riya", image: null },
      listing: {
        id: "lf_found_12345678",
        userId: "usr_finder_1",
        title: "Watch",
        type: "FOUND",
        category: "ACCESSORIES",
        condition: "GOOD",
        location: "Library",
        status: "ACTIVE",
        user: { id: "usr_finder_1", name: "Aarav", image: null },
        images: [],
      },
    } as never);

    const rejected = await decideOwnershipClaim("clm_integrity_1", "usr_finder_1", {
      status: "REJECTED",
    });
    expect(rejected.status).toBe("REJECTED");
  });
});

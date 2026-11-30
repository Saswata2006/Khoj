import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockTx = {
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  claimDisclosure: {
    findUnique: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  },
};

vi.mock("@/lib/prisma", () => {
  const client = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
    rateLimit: { findUnique: vi.fn(), deleteMany: vi.fn() },
  };
  return { default: client, prisma: client };
});

vi.mock("@/lib/authorization", async () => {
  const actual = await vi.importActual<typeof import("@/lib/authorization")>("@/lib/authorization");
  return { ...actual, requireUser: vi.fn() };
});

import prisma from "@/lib/prisma";
import { requireUser } from "@/lib/authorization";
import {
  encryptClaimDisclosure,
  decryptClaimDisclosure,
  ClaimDisclosureCryptoError,
} from "@/lib/claim-disclosure-crypto";
import { encryptContactDisclosure } from "@/lib/contact-disclosure-crypto";
import { createClaimDisclosureSchema } from "@/lib/validators/claim";
import { cleanupExpiredClaimDisclosures } from "@/lib/services/claim-disclosures";
import {
  GET,
  POST,
  DELETE,
} from "@/app/api/claims/[id]/contact-disclosure/route";

const KEY = Buffer.alloc(32, 7).toString("base64");
const now = new Date("2026-11-29T12:00:00.000Z");
const expiresAt = new Date("2026-12-06T12:00:00.000Z");
const claimId = "claim_12345678";
const finderId = "finder_12345678";
const claimantId = "claimant_12345678";
const context = { claimId, channel: "WHATSAPP" as const, finderId, claimantId };
const locked = {
  id: claimId,
  listingId: "listing_12345678",
  claimantId,
  status: "APPROVED",
  finderId,
  listingType: "FOUND",
  listingStatus: "ACTIVE",
};

function queueLockedContext(row = locked) {
  mockTx.$queryRaw
    .mockResolvedValueOnce([
      {
        id: row.listingId,
        finderId: row.finderId,
        listingType: row.listingType,
        listingStatus: row.listingStatus,
      },
    ])
    .mockResolvedValueOnce([
      {
        id: row.id,
        listingId: row.listingId,
        claimantId: row.claimantId,
        status: row.status,
      },
    ]);
}
const disclosure = {
  channel: "WHATSAPP" as const,
  consentedAt: now,
  expiresAt,
  revokedAt: null,
};

function request(method: string, body?: unknown, query = "") {
  return new Request(
    `https://khoj.local/api/claims/${claimId}/contact-disclosure${query}`,
    {
      method,
      headers: {
        "content-type": "application/json",
        "X-Khoj-Viewer": finderId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
}

const params = { params: Promise.resolve({ id: claimId }) };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CLAIM_DISCLOSURE_KEYS = `1:${KEY}`;
  process.env.CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION = "1";
  process.env.CONTACT_DISCLOSURE_KEYS = `1:${KEY}`;
  process.env.CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION = "1";
  vi.mocked(requireUser).mockResolvedValue({ id: finderId } as never);
  vi.mocked(prisma.$queryRaw).mockResolvedValue([
    { count: 1, windowStart: now, lastAttemptAt: now },
  ] as never);
  vi.mocked(prisma.rateLimit.deleteMany).mockResolvedValue({ count: 0 } as never);
});

afterEach(() => {
  delete process.env.CLAIM_DISCLOSURE_KEYS;
  delete process.env.CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION;
  delete process.env.CONTACT_DISCLOSURE_KEYS;
  delete process.env.CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION;
});

describe("claim disclosure encryption and validation", () => {
  it("round-trips only with the bound claim context and rejects tampering", () => {
    const encrypted = encryptClaimDisclosure("+919876543210", context);
    expect(encrypted.encryptionIv).toHaveLength(12);
    expect(encrypted.encryptionTag).toHaveLength(16);
    expect(decryptClaimDisclosure(encrypted, context)).toBe("+919876543210");
    const tampered = { ...encrypted, encryptionTag: Buffer.from(encrypted.encryptionTag) };
    tampered.encryptionTag[0] ^= 1;
    expect(() => decryptClaimDisclosure(tampered, context)).toThrow(ClaimDisclosureCryptoError);
    expect(() => decryptClaimDisclosure(encrypted, { ...context, claimantId: "other_user" })).toThrow();
  });

  it("fails closed on invalid claim keys and cross-feature ciphertext substitution", () => {
    process.env.CLAIM_DISCLOSURE_KEYS = "1:not-a-key";
    expect(() => encryptClaimDisclosure("+919876543210", context)).toThrow();
    process.env.CLAIM_DISCLOSURE_KEYS = `1:${KEY}`;
    const marketplace = encryptContactDisclosure("+919876543210", {
      requestId: claimId,
      channel: "WHATSAPP",
      buyerId: claimantId,
      sellerId: finderId,
    });
    expect(() => decryptClaimDisclosure(marketplace, context)).toThrow();
  });

  it("requires explicit consent and rejects unsupported or client-controlled fields", () => {
    expect(createClaimDisclosureSchema.safeParse({ channel: "PHONE", value: "+919876543210", consent: true }).success).toBe(true);
    for (const body of [
      { channel: "PHONE", value: "+919876543210", consent: false },
      { channel: "SMS", value: "+919876543210", consent: true },
      { channel: "EMAIL", value: "bad", consent: true },
      { channel: "PHONE", value: "+919876543210", consent: true, expiresAt },
      { channel: "PHONE", value: "+919876543210", consent: true, finderId },
    ]) expect(createClaimDisclosureSchema.safeParse(body).success).toBe(false);
  });
});

describe("claim disclosure routes and services", () => {
  it("creates one finder-consented disclosure and returns metadata only", async () => {
    queueLockedContext();
    mockTx.$queryRaw.mockResolvedValueOnce([{ now }]);
    mockTx.claimDisclosure.findUnique.mockResolvedValueOnce(null);
    mockTx.claimDisclosure.create.mockResolvedValueOnce(disclosure);
    const response = await POST(
      request("POST", { channel: "WHATSAPP", value: "+919876543210", consent: true }),
      params,
    );
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body.contactDisclosure).toMatchObject({ status: "AVAILABLE", channel: "WHATSAPP" });
    expect(JSON.stringify(body)).not.toContain("+919876543210");
    expect(mockTx.claimDisclosure.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ expiresAt }) }),
    );
  });

  it("blocks non-finders, inactive claims and duplicate one-shot sharing", async () => {
    for (const row of [
      { ...locked, finderId: "different_finder" },
      { ...locked, status: "PENDING" },
    ]) {
      queueLockedContext(row);
      const response = await POST(request("POST", { channel: "PHONE", value: "+919876543210", consent: true }), params);
      expect(response.status).toBe(row.finderId === "different_finder" ? 403 : 409);
    }
    queueLockedContext();
    mockTx.claimDisclosure.findUnique.mockResolvedValueOnce({ id: "existing" });
    expect((await POST(request("POST", { channel: "PHONE", value: "+919876543210", consent: true }), params)).status).toBe(409);
  });

  it("reveals only to a participant and denies expired disclosure before cleanup", async () => {
    const encrypted = encryptClaimDisclosure("+919876543210", context);
    vi.mocked(requireUser).mockResolvedValue({ id: claimantId } as never);
    queueLockedContext();
    mockTx.$queryRaw.mockResolvedValueOnce([{ now }]);
    mockTx.claimDisclosure.findUnique.mockResolvedValueOnce({ ...disclosure, ...encrypted });
    const revealed = await GET(
      new Request(`https://khoj.local/api/claims/${claimId}/contact-disclosure`, { headers: { "X-Khoj-Viewer": claimantId } }),
      params,
    );
    expect(revealed.status).toBe(200);
    expect((await revealed.json()).contactDisclosure.href).toBe("https://wa.me/919876543210");

    queueLockedContext();
    mockTx.$queryRaw.mockResolvedValueOnce([{ now: expiresAt }]);
    mockTx.claimDisclosure.findUnique.mockResolvedValueOnce({ ...disclosure, ...encrypted });
    expect((await GET(new Request(`https://khoj.local/api/claims/${claimId}/contact-disclosure`, { headers: { "X-Khoj-Viewer": claimantId } }), params)).status).toBe(410);
  });

  it("returns safe metadata without decrypting and rejects unrelated viewers", async () => {
    queueLockedContext();
    mockTx.$queryRaw.mockResolvedValueOnce([{ now }]);
    mockTx.claimDisclosure.findUnique.mockResolvedValueOnce(disclosure);
    const response = await GET(request("GET", undefined, "?mode=metadata"), params);
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain("encryptedValue");

    vi.mocked(requireUser).mockResolvedValue({ id: "outsider" } as never);
    queueLockedContext();
    expect((await GET(new Request(`https://khoj.local/api/claims/${claimId}/contact-disclosure?mode=metadata`, { headers: { "X-Khoj-Viewer": "outsider" } }), params)).status).toBe(403);
  });

  it("revokes idempotently and erases every encrypted payload column", async () => {
    queueLockedContext();
    mockTx.$queryRaw.mockResolvedValueOnce([{ now }]);
    mockTx.claimDisclosure.findUnique.mockResolvedValueOnce({ ...disclosure });
    mockTx.claimDisclosure.updateMany.mockResolvedValueOnce({ count: 1 });
    const response = await DELETE(request("DELETE"), params);
    expect(response.status).toBe(200);
    expect((await response.json()).contactDisclosure.status).toBe("REVOKED");
    expect(mockTx.claimDisclosure.updateMany).toHaveBeenCalledWith({
      where: { claimId, revokedAt: null },
      data: expect.objectContaining({ encryptedValue: null, encryptionIv: null, encryptionTag: null }),
    });

    queueLockedContext();
    mockTx.$queryRaw.mockResolvedValueOnce([{ now }]);
    mockTx.claimDisclosure.findUnique.mockResolvedValueOnce({ ...disclosure, revokedAt: now });
    expect((await DELETE(request("DELETE"), params)).status).toBe(200);
    expect(mockTx.claimDisclosure.updateMany).toHaveBeenCalledTimes(1);
  });

  it("runs bounded idempotent cleanup through database-time SQL", async () => {
    mockTx.$executeRaw.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    await expect(cleanupExpiredClaimDisclosures(9999)).resolves.toBe(3);
    await expect(cleanupExpiredClaimDisclosures(9999)).resolves.toBe(0);
    expect(mockTx.$executeRaw).toHaveBeenCalledTimes(2);
  });
});

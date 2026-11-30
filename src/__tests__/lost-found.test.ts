import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockTx = {
  $executeRaw: vi.fn(),
  listing: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  listingImage: {
    count: vi.fn(),
    create: vi.fn(),
  },
  contactRequest: {
    findUnique: vi.fn(),
  },
};

vi.mock("@/lib/prisma", () => {
  const client = {
    user: {
      findUnique: vi.fn(),
    },
    listing: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
    },
    claim: {
      count: vi.fn(),
    },
    contactRequest: {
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
  return {
    default: client,
    prisma: client,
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

vi.mock("@/lib/cloudinary", () => ({
  uploadMarketplaceImage: vi.fn(),
  deleteCloudinaryAsset: vi.fn(),
  getCloudinaryEnvironment: vi.fn(() => "development"),
}));

vi.mock("@/lib/image-sanitizer", () => ({
  validateAndSanitizeUploadedImage: vi.fn().mockResolvedValue({
    buffer: Buffer.from("sanitized"),
    mimeType: "image/jpeg",
    width: 100,
    height: 100,
  }),
}));

import prisma from "@/lib/prisma";
import { AuthorizationError, requireUser } from "@/lib/authorization";
import { GET as listRoute, POST as createRoute } from "@/app/api/lost-found/route";
import { GET as myPostsRoute } from "@/app/api/lost-found/me/route";
import {
  DELETE as deletePostRoute,
  GET as getPostRoute,
  PATCH as patchPostRoute,
} from "@/app/api/lost-found/[id]/route";
import {
  getPublicLostFoundCards,
  getUserLostAndFoundCounts,
  markLostFoundPostResolved,
} from "@/lib/services/lost-found";
import {
  getPublicMarketplaceListingById,
  markMarketplaceListingSold,
  removeOwnedMarketplaceListing,
  updateOwnedMarketplaceListing,
} from "@/lib/services/listings";
import { uploadImageToOwnedListing } from "@/lib/services/listing-images";
import { createContactRequest } from "@/lib/services/contact-requests";
import { getDashboardSummary } from "@/lib/profile";

function makeUser(id: string, name = "Campus Member") {
  return {
    id,
    name,
    email: `${id}-private@campus.edu`,
    role: "USER",
  };
}

function makeLostFoundRow(overrides: Record<string, unknown> = {}) {
  const now = new Date("2026-11-29T10:00:00.000Z");
  return {
    id: "lf_post_12345678",
    title: "Black Casio Calculator",
    description: "Left near lecture hall B2 after the morning exam.",
    type: "LOST" as const,
    category: "ELECTRONICS" as const,
    condition: null,
    price: null,
    location: "Lecture Hall B2",
    status: "ACTIVE" as const,
    createdAt: now,
    updatedAt: now,
    user: {
      id: "usr_owner_1",
      name: "Aarav",
      image: null,
    },
    images: [],
    ...overrides,
  };
}

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

function allowRateLimitsOnce(count = 2) {
  for (let i = 0; i < count; i++) {
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
      {
        count: 1,
        windowStart: new Date(),
        lastAttemptAt: new Date(),
      },
    ] as never);
  }
}

describe("Day 6 Phase A — Lost & Found Backend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      {
        count: 1,
        windowStart: new Date(),
        lastAttemptAt: new Date(),
      },
    ] as never);
    vi.mocked(prisma.rateLimit.deleteMany).mockResolvedValue({
      count: 0,
    } as never);
  });

  it("creates LOST and FOUND posts derived from session userId with null price and rate-limit enforcement", async () => {
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_owner_1") as never);
    allowRateLimitsOnce(2);
    vi.mocked(prisma.listing.create).mockResolvedValueOnce(
      makeLostFoundRow({ type: "LOST" }) as never
    );

    const lostRes = await createRoute(
      new Request("https://khoj.local/api/lost-found", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "203.0.113.9",
        },
        body: JSON.stringify({
          type: "LOST",
          title: "Black Casio Calculator",
          description: "Left near lecture hall B2 after the morning exam.",
          category: "ELECTRONICS",
          location: "Lecture Hall B2",
        }),
      })
    );
    const lostJson = await lostRes.json();

    expect(lostRes.status).toBe(201);
    expect(lostRes.headers.get("cache-control")).toContain("no-store");
    expect(lostJson.post.type).toBe("LOST");
    expect(lostJson.post.price).toBeNull();
    expect(lostJson.post.condition).toBeNull();
    expect(lostJson.post.reporter).toEqual({
      id: "usr_owner_1",
      name: "Aarav",
      image: null,
    });
    expect(prisma.listing.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "usr_owner_1",
          type: "LOST",
          price: null,
          condition: null,
          status: "ACTIVE",
        }),
      })
    );

    allowRateLimitsOnce(1);
    vi.mocked(prisma.listing.create).mockResolvedValueOnce(
      makeLostFoundRow({
        id: "lf_found_12345678",
        type: "FOUND",
        condition: "GOOD",
      }) as never
    );

    const foundRes = await createRoute(
      new Request("https://khoj.local/api/lost-found", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "FOUND",
          title: "Found Stainless Bottle",
          description: "Found near the library water cooler on the ground floor.",
          category: "OTHER",
          condition: "GOOD",
          location: "Central Library",
          price: null,
        }),
      })
    );
    const foundJson = await foundRes.json();

    expect(foundRes.status).toBe(201);
    expect(foundJson.post.type).toBe("FOUND");
    expect(foundJson.post.condition).toBe("GOOD");
    expect(foundJson.post.price).toBeNull();
  });

  it("enforces authentication and rejects rate-limited creation requests with 429 and Retry-After", async () => {
    vi.mocked(requireUser).mockRejectedValueOnce(
      new AuthorizationError("Authentication required.", 401)
    );
    const unauthCreate = await createRoute(
      new Request("https://khoj.local/api/lost-found", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      })
    );
    expect(unauthCreate.status).toBe(401);

    vi.mocked(requireUser).mockRejectedValueOnce(
      new AuthorizationError("Authentication required.", 401)
    );
    const unauthMine = await myPostsRoute(
      new Request("https://khoj.local/api/lost-found/me")
    );
    expect(unauthMine.status).toBe(401);

    vi.mocked(requireUser).mockResolvedValueOnce(makeUser("usr_spam_1") as never);
    // User limit blocked (empty $queryRaw RETURNING + rateLimit.findUnique), IP allowed
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([] as never);
    vi.mocked(prisma.rateLimit.findUnique).mockResolvedValueOnce({
      count: 1,
      windowStart: new Date(),
      lastAttemptAt: new Date(),
    } as never);

    const limitedRes = await createRoute(
      new Request("https://khoj.local/api/lost-found", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "LOST",
          title: "Blue Umbrella",
          description: "Left near the cafeteria entrance in the afternoon.",
          category: "OTHER",
          location: "Main Cafeteria",
        }),
      })
    );

    expect(limitedRes.status).toBe(429);
    expect(Number(limitedRes.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(prisma.listing.create).not.toHaveBeenCalled();
  });

  it("rejects invalid types, non-null prices, proof fields, and mass-assignment keys", async () => {
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_owner_1") as never);

    const badPayloads = [
      // Unsupported SALE type
      {
        type: "SALE",
        title: "Road Bike",
        description: "Selling bicycle in great condition near main gate.",
        category: "CYCLES",
        location: "Main Gate",
      },
      // Invalid numeric price
      {
        type: "LOST",
        title: "Wallet",
        description: "Brown leather wallet lost near central park.",
        category: "ACCESSORIES",
        location: "Central Park",
        price: 500,
      },
      // Mass-assignment userId
      {
        type: "FOUND",
        title: "Keys Found",
        description: "Found keyring near hostel reception desk this morning.",
        category: "OTHER",
        location: "Hostel Reception",
        userId: "usr_victim",
      },
      // Disallowed ownership proof / private contact fields
      {
        type: "FOUND",
        title: "Watch Found",
        description: "Found silver wristwatch near athletics track bench.",
        category: "ACCESSORIES",
        location: "Athletics Track",
        proof: "Serial 998877",
      },
    ];

    for (const payload of badPayloads) {
      const res = await createRoute(
        new Request("https://khoj.local/api/lost-found", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        })
      );
      expect(res.status).toBe(400);
    }

    // Disallowed immutable fields on PATCH (type, status: SOLD, price)
    for (const patch of [
      { type: "FOUND" },
      { status: "SOLD" },
      { status: "ACTIVE" },
      { price: 100 },
      { userId: "usr_other" },
    ]) {
      const res = await patchPostRoute(
        new Request("https://khoj.local/api/lost-found/lf_post_12345678", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        }),
        makeParams("lf_post_12345678")
      );
      expect(res.status).toBe(400);
    }

    expect(prisma.listing.create).not.toHaveBeenCalled();
  });

  it("supports anonymous public browse, filtering, pagination, and deterministic sorting", async () => {
    vi.mocked(prisma.listing.findMany).mockResolvedValueOnce([
      makeLostFoundRow({ type: "FOUND", title: "AirPods Case" }),
    ] as never);
    vi.mocked(prisma.listing.count).mockResolvedValueOnce(15);

    const browseRes = await listRoute(
      new Request(
        "https://khoj.local/api/lost-found?q=airpods&type=FOUND&category=ELECTRONICS&location=Library&sort=oldest&page=2&limit=5"
      )
    );
    const browseJson = await browseRes.json();

    expect(browseRes.status).toBe(200);
    expect(browseRes.headers.get("cache-control")).toContain("no-store");
    expect(browseJson.pagination).toEqual({
      page: 2,
      limit: 5,
      total: 15,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });
    expect(browseJson.posts[0].price).toBeNull();

    const findArgs = vi.mocked(prisma.listing.findMany).mock.calls[0]?.[0];
    expect(findArgs?.where).toEqual({
      type: "FOUND",
      status: "ACTIVE",
      category: "ELECTRONICS",
      OR: [
        { title: { contains: "airpods", mode: "insensitive" } },
        { description: { contains: "airpods", mode: "insensitive" } },
      ],
      location: { contains: "Library", mode: "insensitive" },
    });
    expect(findArgs?.orderBy).toEqual([{ createdAt: "asc" }, { id: "asc" }]);
    expect(findArgs?.skip).toBe(5);
    expect(findArgs?.take).toBe(5);

    // Lightweight card projection omits description and reporter PII
    vi.mocked(prisma.listing.findMany).mockResolvedValueOnce([
      makeLostFoundRow({ type: "LOST" }),
    ] as never);
    vi.mocked(prisma.listing.count).mockResolvedValueOnce(1);
    const cards = await getPublicLostFoundCards({ sort: "newest" });
    expect(cards.posts[0]).not.toHaveProperty("description");
    expect(cards.posts[0]).not.toHaveProperty("reporter");

    // Rejects REMOVED/SOLD public status filters and unknown query params
    const removedFilterRes = await listRoute(
      new Request("https://khoj.local/api/lost-found?status=REMOVED")
    );
    expect(removedFilterRes.status).toBe(400);

    const unknownQueryRes = await listRoute(
      new Request("https://khoj.local/api/lost-found?minPrice=10")
    );
    expect(unknownQueryRes.status).toBe(400);
  });

  it("enforces owner-only edits, ACTIVE -> RESOLVED lifecycle, soft removal, and public RESOLVED visibility", async () => {
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_intruder") as never);
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_post_12345678",
      userId: "usr_owner_1",
      type: "LOST",
      status: "ACTIVE",
    } as never);

    const forbiddenPatch = await patchPostRoute(
      new Request("https://khoj.local/api/lost-found/lf_post_12345678", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Hijacked Title" }),
      }),
      makeParams("lf_post_12345678")
    );
    expect(forbiddenPatch.status).toBe(403);

    // Owner marks RESOLVED
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_owner_1") as never);
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_post_12345678",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.listing.update).mockResolvedValueOnce(
      makeLostFoundRow({ type: "FOUND", status: "RESOLVED" }) as never
    );

    const resolvedRes = await patchPostRoute(
      new Request("https://khoj.local/api/lost-found/lf_post_12345678", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "RESOLVED" }),
      }),
      makeParams("lf_post_12345678")
    );
    const resolvedJson = await resolvedRes.json();
    expect(resolvedRes.status).toBe(200);
    expect(resolvedJson.post.status).toBe("RESOLVED");

    // Public detail keeps RESOLVED post visible with clear status
    vi.mocked(prisma.listing.findFirst).mockResolvedValueOnce(
      makeLostFoundRow({ type: "FOUND", status: "RESOLVED" }) as never
    );
    const detailRes = await getPostRoute(
      new Request("https://khoj.local/api/lost-found/lf_post_12345678"),
      makeParams("lf_post_12345678")
    );
    expect(detailRes.status).toBe(200);
    expect((await detailRes.json()).post.status).toBe("RESOLVED");

    // Re-resolving or editing an already RESOLVED post returns 409 Conflict
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_post_12345678",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "RESOLVED",
    } as never);
    await expect(
      markLostFoundPostResolved("lf_post_12345678", "usr_owner_1")
    ).rejects.toMatchObject({ status: 409 });

    // Owner soft-deletes post -> REMOVED, and REMOVED detail returns 404
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_post_12345678",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "RESOLVED",
    } as never);
    vi.mocked(mockTx.listing.update).mockResolvedValueOnce(
      makeLostFoundRow({ type: "FOUND", status: "REMOVED" }) as never
    );
    const deleteRes = await deletePostRoute(
      new Request("https://khoj.local/api/lost-found/lf_post_12345678", {
        method: "DELETE",
      }),
      makeParams("lf_post_12345678")
    );
    expect(deleteRes.status).toBe(200);
    expect((await deleteRes.json()).post.status).toBe("REMOVED");

    vi.mocked(prisma.listing.findFirst).mockResolvedValueOnce(null);
    const removedDetailRes = await getPostRoute(
      new Request("https://khoj.local/api/lost-found/lf_post_12345678"),
      makeParams("lf_post_12345678")
    );
    expect(removedDetailRes.status).toBe(404);
  });

  it("enforces strict isolation between Marketplace SALE and Lost & Found endpoints and dashboard counts", async () => {
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_owner_1") as never);

    // Lost & Found cannot inspect or mutate SALE listings
    vi.mocked(prisma.listing.findFirst).mockResolvedValueOnce(null);
    const saleDetailViaLf = await getPostRoute(
      new Request("https://khoj.local/api/lost-found/lst_sale_12345678"),
      makeParams("lst_sale_12345678")
    );
    expect(saleDetailViaLf.status).toBe(404);

    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lst_sale_12345678",
      userId: "usr_owner_1",
      type: "SALE",
      status: "ACTIVE",
    } as never);
    const salePatchViaLf = await patchPostRoute(
      new Request("https://khoj.local/api/lost-found/lst_sale_12345678", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "RESOLVED" }),
      }),
      makeParams("lst_sale_12345678")
    );
    expect(salePatchViaLf.status).toBe(404);

    // Marketplace endpoints & image uploads/contact requests cannot touch LOST/FOUND records
    vi.mocked(prisma.listing.findFirst).mockResolvedValueOnce(null);
    await expect(
      getPublicMarketplaceListingById("lf_post_12345678")
    ).resolves.toBeNull();

    for (const op of [
      () =>
        updateOwnedMarketplaceListing("lf_post_12345678", "usr_owner_1", {
          title: "Attempted Marketplace Mutate",
        }),
      () => markMarketplaceListingSold("lf_post_12345678", "usr_owner_1"),
      () => removeOwnedMarketplaceListing("lf_post_12345678", "usr_owner_1"),
    ]) {
      vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
        id: "lf_post_12345678",
        userId: "usr_owner_1",
        type: "LOST",
        status: "ACTIVE",
      } as never);
      await expect(op()).rejects.toMatchObject({ status: 404 });
    }

    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      id: "lf_post_12345678",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "ACTIVE",
      _count: { images: 0 },
    } as never);
    await expect(
      uploadImageToOwnedListing(
        "lf_post_12345678",
        "usr_owner_1",
        new Uint8Array([0xff, 0xd8, 0xff]),
        "image/jpeg"
      )
    ).rejects.toMatchObject({ status: 404 });

    allowRateLimitsOnce(1);
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_post_12345678",
      userId: "usr_other",
      type: "LOST",
      status: "ACTIVE",
    } as never);
    await expect(
      createContactRequest("lf_post_12345678", "usr_buyer_1", {})
    ).rejects.toMatchObject({ status: 404 });

    // Dashboard counts isolate SALE listings cleanly from Lost & Found counts
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: "usr_owner_1",
      name: "Aarav",
      email: "aarav@example.com",
      emailVerified: true,
      image: null,
      location: "North",
      hostelBlock: null,
      role: "USER",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);
    vi.mocked(prisma.listing.count)
      .mockResolvedValueOnce(2) // summary.counts.listings (SALE)
      .mockResolvedValueOnce(1) // lostTotal
      .mockResolvedValueOnce(3) // foundTotal
      .mockResolvedValueOnce(3) // activeTotal
      .mockResolvedValueOnce(1) // resolvedTotal
      .mockResolvedValueOnce(4); // total L&F
    vi.mocked(prisma.claim.count).mockResolvedValueOnce(0);
    vi.mocked(prisma.contactRequest.count).mockResolvedValueOnce(0);

    const summary = await getDashboardSummary("usr_owner_1");
    expect(summary?.counts.listings).toBe(2);
    expect(prisma.listing.count).toHaveBeenNthCalledWith(1, {
      where: { userId: "usr_owner_1", type: "SALE" },
    });

    const lfCounts = await getUserLostAndFoundCounts("usr_owner_1");
    expect(lfCounts).toEqual({
      lostTotal: 1,
      foundTotal: 3,
      activeTotal: 3,
      resolvedTotal: 1,
      total: 4,
    });
  });

  it("never exposes reporter private PII or internal database errors in API responses", async () => {
    vi.mocked(prisma.listing.findFirst).mockResolvedValueOnce(
      makeLostFoundRow({
        user: {
          id: "usr_owner_1",
          name: "Aarav",
          image: null,
        },
      }) as never
    );

    const detailRes = await getPostRoute(
      new Request("https://khoj.local/api/lost-found/lf_post_12345678"),
      makeParams("lf_post_12345678")
    );
    const detailBody = await detailRes.json();
    const selectStr = JSON.stringify(
      vi.mocked(prisma.listing.findFirst).mock.calls[0]?.[0]?.select ?? {}
    );
    expect(selectStr).not.toContain("email");
    expect(selectStr).not.toContain("hostelBlock");
    expect(selectStr).not.toContain("claims");
    expect(selectStr).not.toContain("proof");
    expect(JSON.stringify(detailBody)).not.toContain("campus.edu");

    vi.mocked(prisma.listing.findMany).mockRejectedValueOnce(
      new Error("postgresql://dbuser:secretpass@ep-db.neon.tech/khoj")
    );
    const errRes = await listRoute(
      new Request("https://khoj.local/api/lost-found")
    );
    const errBody = await errRes.json();
    expect(errRes.status).toBe(500);
    expect(JSON.stringify(errBody)).not.toContain("secretpass");
    expect(JSON.stringify(errBody)).not.toContain("neon.tech");
  });
});

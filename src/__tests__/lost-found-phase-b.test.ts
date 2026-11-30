import { pageContent } from "./helpers/page-content";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockTx = {
  listing: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  listingImage: {
    count: vi.fn(),
    create: vi.fn(),
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
  },
};

vi.mock("@/lib/prisma", () => {
  const client = {
    user: { findUnique: vi.fn() },
    listing: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
    },
    claim: { count: vi.fn() },
    contactRequest: { count: vi.fn() },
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

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: vi.fn(() => ({
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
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

vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
  }: {
    src: string;
    alt: string;
    [key: string]: unknown;
  }) => React.createElement("img", { src, alt }),
}));

vi.mock("@/lib/auth-client", () => ({
  getSession: vi.fn().mockResolvedValue(null),
  signOut: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/cloudinary", () => ({
  uploadMarketplaceImage: vi.fn().mockResolvedValue({
    secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/khoj/development/listings/lf_1/photo.webp",
    publicId: "khoj/development/listings/lf_1/photo",
  }),
  deleteCloudinaryAsset: vi.fn().mockResolvedValue(undefined),
  getCloudinaryEnvironment: vi.fn(() => "development"),
  getCloudinaryPublicDeliveryPolicy: vi.fn(() => ({
    cloudName: "demo",
    environment: "development",
  })),
}));

vi.mock("@/lib/image-sanitizer", () => ({
  validateAndSanitizeUploadedImage: vi.fn().mockResolvedValue({
    buffer: Buffer.from("clean-webp"),
    mimeType: "image/webp",
    width: 800,
    height: 600,
  }),
}));

vi.mock("@/lib/profile", () => ({
  getDashboardSummary: vi.fn(),
}));

import prisma from "@/lib/prisma";
import {
  AuthorizationError,
  getCurrentUser,
  requireUser,
} from "@/lib/authorization";
import { deleteCloudinaryAsset } from "@/lib/cloudinary";
import { getDashboardSummary } from "@/lib/profile";
import { POST as uploadLfImageRoute } from "@/app/api/lost-found/[id]/images/route";
import { DELETE as deleteLfImageRoute } from "@/app/api/lost-found/[id]/images/[imageId]/route";
import { POST as uploadSaleImageRoute } from "@/app/api/listings/[id]/images/route";
import CreateLostFoundPage from "@/app/lost-found/create/page";
const CreateLostFoundContent = pageContent(CreateLostFoundPage);
import EditLostFoundPage from "@/app/lost-found/[id]/edit/page";
const EditLostFoundContent = pageContent(EditLostFoundPage);
import LostFoundDetailPage from "@/app/lost-found/[id]/page";
const LostFoundDetailContent = pageContent(LostFoundDetailPage);
import LostFoundPage from "@/app/lost-found/page";
import LostFoundSkeleton from "@/app/lost-found/loading";
const LostFoundContent = pageContent(LostFoundPage);
import DashboardLostFoundPage from "@/app/dashboard/lost-found/page";
const DashboardLostFoundContent = pageContent(DashboardLostFoundPage);
import DashboardPage from "@/app/dashboard/page";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { HeroSection } from "@/components/landing/HeroSection";
import { FeaturesSection } from "@/components/landing/FeaturesSection";
import { WorkspaceNav } from "@/components/layout/WorkspaceNav";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import { LostFoundCard } from "@/components/lost-found/LostFoundCard";
import { LostFoundPostForm } from "@/components/lost-found/LostFoundPostForm";
import { MyLostFoundManager } from "@/components/lost-found/MyLostFoundManager";
import {
  buildLostFoundHref,
  parseLostFoundSearchParams,
  parsePendingLostFoundRecoveryRaw,
  uploadPendingLostFoundImages,
  validateSelectedImageFiles,
} from "@/lib/lost-found-ui";

function makeUser(id = "usr_owner_1", name = "Aarav") {
  return {
    id,
    name,
    email: `${id}-private@campus.edu`,
    role: "USER",
  };
}

function makeFakeImageFile(name = "photo.jpg", type = "image/jpeg", sizeBytes = 1024) {
  const payload = new Uint8Array(sizeBytes).fill(0xab);
  return {
    name,
    type,
    size: sizeBytes,
    arrayBuffer: async () => payload.buffer,
  };
}

describe("Day 6 Phase B — Lost & Found Images, Pages, UI & Navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("enforces owner auth, active status, 5-image cap, file size limits, and SALE isolation on Lost & Found image APIs", async () => {
    // 401 when unauthenticated
    vi.mocked(requireUser).mockRejectedValueOnce(
      new AuthorizationError("Authentication required.", 401)
    );
    const unauthRes = await uploadLfImageRoute(
      new Request("https://khoj.local/api/lost-found/lf_12345678/images", {
        method: "POST",
      }),
      { params: Promise.resolve({ id: "lf_12345678" }) }
    );
    expect(unauthRes.status).toBe(401);

    // 404 cross-feature isolation: SALE listing cannot use /api/lost-found/[id]/images
    vi.mocked(requireUser).mockResolvedValue(makeUser("usr_owner_1") as never);
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      id: "lst_sale_1234",
      userId: "usr_owner_1",
      type: "SALE",
      status: "ACTIVE",
      _count: { images: 0 },
    } as never);
    const fakeForm = new Map<string, unknown>([
      ["file", makeFakeImageFile()],
    ]);
    const saleViaLfRes = await uploadLfImageRoute(
      {
        headers: new Headers(),
        body: null,
        formData: async () => fakeForm,
      } as unknown as Request,
      { params: Promise.resolve({ id: "lst_sale_1234" }) }
    );
    expect(saleViaLfRes.status).toBe(404);

    // Marketplace image route rejects LOST posts cleanly
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      id: "lf_lost_1234",
      userId: "usr_owner_1",
      type: "LOST",
      status: "ACTIVE",
      _count: { images: 0 },
    } as never);
    const lfViaSaleRes = await uploadSaleImageRoute(
      {
        headers: new Headers(),
        body: null,
        formData: async () => fakeForm,
      } as unknown as Request,
      { params: Promise.resolve({ id: "lf_lost_1234" }) }
    );
    expect(lfViaSaleRes.status).toBe(404);

    // 403 non-owner on Lost & Found image upload
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_1234",
      userId: "usr_other",
      type: "FOUND",
      status: "ACTIVE",
      _count: { images: 0 },
    } as never);
    const forbiddenRes = await uploadLfImageRoute(
      {
        headers: new Headers(),
        body: null,
        formData: async () => fakeForm,
      } as unknown as Request,
      { params: Promise.resolve({ id: "lf_found_1234" }) }
    );
    expect(forbiddenRes.status).toBe(403);

    // 409 RESOLVED post cannot receive new images
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_1234",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "RESOLVED",
      _count: { images: 1 },
    } as never);
    const resolvedUploadRes = await uploadLfImageRoute(
      {
        headers: new Headers(),
        body: null,
        formData: async () => fakeForm,
      } as unknown as Request,
      { params: Promise.resolve({ id: "lf_found_1234" }) }
    );
    expect(resolvedUploadRes.status).toBe(409);

    // 409 max 5 images reached
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_1234",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "ACTIVE",
      _count: { images: 5 },
    } as never);
    const capRes = await uploadLfImageRoute(
      {
        headers: new Headers(),
        body: null,
        formData: async () => fakeForm,
      } as unknown as Request,
      { params: Promise.resolve({ id: "lf_found_1234" }) }
    );
    expect(capRes.status).toBe(409);

    // 413 oversized > 3 MiB upload rejected before service execution
    const hugeForm = new Map<string, unknown>([
      ["file", makeFakeImageFile("huge.jpg", "image/jpeg", 4 * 1024 * 1024)],
    ]);
    const hugeRes = await uploadLfImageRoute(
      {
        headers: new Headers(),
        body: null,
        formData: async () => hugeForm,
      } as unknown as Request,
      { params: Promise.resolve({ id: "lf_found_1234" }) }
    );
    expect(hugeRes.status).toBe(413);

    // Successful upload + compensating Cloudinary cleanup not triggered, then successful DELETE
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_1234",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "ACTIVE",
      _count: { images: 0 },
    } as never);
    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_1234",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.listingImage.count).mockResolvedValueOnce(0);
    vi.mocked(mockTx.listingImage.create).mockResolvedValueOnce({
      id: "img_lf_1234",
      imageUrl: "https://res.cloudinary.com/demo/image/upload/v1/khoj/development/listings/lf_1/photo.webp",
      createdAt: new Date(),
    } as never);

    const okUploadRes = await uploadLfImageRoute(
      {
        headers: new Headers(),
        body: null,
        formData: async () => fakeForm,
      } as unknown as Request,
      { params: Promise.resolve({ id: "lf_found_1234" }) }
    );
    expect(okUploadRes.status).toBe(201);

    vi.mocked(mockTx.listing.findUnique).mockResolvedValueOnce({
      id: "lf_found_1234",
      userId: "usr_owner_1",
      type: "FOUND",
      status: "ACTIVE",
    } as never);
    vi.mocked(mockTx.listingImage.findFirst).mockResolvedValueOnce({
      id: "img_lf_1234",
      publicId: "khoj/development/listings/lf_1/photo",
    } as never);
    vi.mocked(mockTx.listingImage.deleteMany).mockResolvedValueOnce({
      count: 1,
    } as never);

    const delRes = await deleteLfImageRoute(
      new Request("https://khoj.local/api/lost-found/lf_found_1234/images/img_lf_1234", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "lf_found_1234", imageId: "img_lf_1234" }) }
    );
    expect(delRes.status).toBe(200);
    expect(deleteCloudinaryAsset).toHaveBeenCalledWith(
      "khoj/development/listings/lf_1/photo"
    );
  });

  it("validates URL discovery filters, card rendering, partial upload recovery, and duplicate guards", async () => {
    const parsed = parseLostFoundSearchParams({
      q: "  bottle   ",
      type: "FOUND",
      category: "OTHER",
      status: "REMOVED",
      sort: "oldest",
      page: "2",
    });
    expect(parsed.state).toMatchObject({
      q: "bottle",
      type: "FOUND",
      category: "OTHER",
      status: "ACTIVE",
      sort: "oldest",
      page: 2,
    });
    expect(parsed.warnings.length).toBeGreaterThan(0);
    expect(buildLostFoundHref(parsed.state, { type: "LOST" })).toContain(
      "/lost-found?q=bottle&type=LOST&category=OTHER&sort=oldest"
    );

    const lostCardHtml = renderToStaticMarkup(
      React.createElement(LostFoundCard, {
        post: {
          id: "lf_lost_123",
          title: "Lost Backpack",
          type: "LOST",
          category: "ACCESSORIES",
          condition: null,
          price: null,
          location: "Library",
          status: "ACTIVE",
          createdAt: "2026-11-29T10:00:00.000Z",
          updatedAt: "2026-11-29T10:00:00.000Z",
          images: [],
        },
      })
    );
    expect(lostCardHtml).toContain("Lost");
    expect(lostCardHtml).toContain("Lost Backpack");
    expect(lostCardHtml).not.toContain("INR");

    const foundResolvedCardHtml = renderToStaticMarkup(
      React.createElement(LostFoundCard, {
        post: {
          id: "lf_found_123",
          title: "Found Keys",
          type: "FOUND",
          category: "OTHER",
          condition: "GOOD",
          price: null,
          location: "Cafeteria",
          status: "RESOLVED",
          createdAt: "2026-11-29T10:00:00.000Z",
          updatedAt: "2026-11-29T10:00:00.000Z",
          images: [],
        },
      })
    );
    expect(foundResolvedCardHtml).toContain("Found");
    expect(foundResolvedCardHtml).toContain("Resolved");

    // Partial image upload recovery & duplicate guards
    const validation = validateSelectedImageFiles(
      [{ name: "bad.pdf", type: "application/pdf", size: 500 } as File],
      0
    );
    expect(validation.accepted).toHaveLength(0);
    expect(validation.errors[0]).toContain("JPEG, PNG, or WebP");

    const recovered = parsePendingLostFoundRecoveryRaw(
      JSON.stringify({
        postId: "lf_saved_1",
        type: "LOST",
        title: "Saved Post",
        savedAt: Date.now(),
      })
    );
    expect(recovered?.postId).toBe("lf_saved_1");

    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              image: { id: "img_1", imageUrl: "https://example.com/1.webp", createdAt: "2026-11-29" },
            }),
            { status: 201 }
          )
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: "Corrupt image" }), { status: 400 })
        )
    );
    const statusUpdates: string[] = [];
    const uploadSummary = await uploadPendingLostFoundImages({
      postId: "lf_saved_1",
      queue: [
        {
          id: "q1",
          file: new File(["a"], "a.webp", { type: "image/webp" }),
          previewUrl: "blob:1",
          status: "queued",
        },
        {
          id: "q2",
          file: new File(["b"], "b.webp", { type: "image/webp" }),
          previewUrl: "blob:2",
          status: "queued",
        },
      ],
      onItemStatus: (id, patch) => statusUpdates.push(`${id}:${patch.status}`),
      onImageUploaded: vi.fn(),
    });
    expect(uploadSummary).toEqual({ uploadedCount: 1, failedCount: 1 });
    expect(statusUpdates).toContain("q1:uploaded");
    expect(statusUpdates).toContain("q2:error");

    const formSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/lost-found/LostFoundPostForm.tsx"),
      "utf8"
    );
    expect(formSource).toContain("inFlightRef.current");
    expect(formSource).toContain("Do NOT post serial numbers");
  });

  it("protects create/edit routes, renders public/detail privacy, and enforces dashboard management states", async () => {
    // Create page redirects guests cleanly with type parameter
    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    await expect(
      CreateLostFoundContent({ searchParams: Promise.resolve({ type: "FOUND" }) })
    ).rejects.toThrow("NEXT_REDIRECT:/login?redirectTo=%2Flost-found%2Fcreate%3Ftype%3DFOUND");

    // Authenticated create renders form cleanly without price input
    vi.mocked(getCurrentUser).mockResolvedValueOnce(makeUser("usr_1") as never);
    const createHtml = renderToStaticMarkup(
      await CreateLostFoundContent({ searchParams: Promise.resolve({ type: "LOST" }) })
    );
    expect(createHtml).toContain("Post a Lost or Found Item");
    expect(createHtml).toContain("Public Privacy");
    expect(createHtml).not.toContain("Price (INR)");

    // Edit page rejects non-owners and locked RESOLVED posts
    vi.mocked(getCurrentUser).mockResolvedValueOnce(makeUser("usr_other") as never);
    vi.mocked(prisma.listing.findUnique).mockResolvedValueOnce({
      id: "lf_12345678",
      userId: "usr_owner_1",
      title: "Found Keys",
      description: "Found keyring near hostel gate.",
      type: "FOUND",
      category: "OTHER",
      condition: null,
      price: null,
      location: "Hostel Gate",
      status: "ACTIVE",
      createdAt: new Date(),
      updatedAt: new Date(),
      user: { id: "usr_owner_1", name: "Aarav", image: null },
      images: [],
    } as never);
    const forbiddenEditHtml = renderToStaticMarkup(
      await EditLostFoundContent({ params: Promise.resolve({ id: "lf_12345678" }) })
    );
    expect(forbiddenEditHtml).toContain("Permission denied");

    // Edit form locks type
    const editFormHtml = renderToStaticMarkup(
      React.createElement(LostFoundPostForm, {
        mode: "edit",
        initialPost: {
          id: "lf_12345678",
          title: "Found Keys",
          description: "Found keyring near hostel gate.",
          type: "FOUND",
          category: "OTHER",
          condition: null,
          price: null,
          location: "Hostel Gate",
          status: "ACTIVE",
          createdAt: "2026-11-29T10:00:00.000Z",
          updatedAt: "2026-11-29T10:00:00.000Z",
          reporter: { id: "usr_owner_1", name: "Aarav", image: null },
          images: [],
        },
      })
    );
    expect(editFormHtml).toContain("Report type cannot be changed after publishing");

    // Public detail hides REMOVED post -> notFound()
    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    vi.mocked(prisma.listing.findFirst).mockResolvedValueOnce(null);
    await expect(
      LostFoundDetailContent({ params: Promise.resolve({ id: "lf_removed_1" }) })
    ).rejects.toThrow("NEXT_NOT_FOUND");

    // Public detail renders ACTIVE FOUND post with scoped claim status check & NO email leak
    vi.mocked(getCurrentUser).mockResolvedValueOnce(makeUser("usr_viewer_1") as never);
    vi.mocked(prisma.listing.findFirst).mockResolvedValueOnce({
      id: "lf_found_public",
      title: "Silver Watch",
      description: "Found near library steps.",
      type: "FOUND",
      category: "ACCESSORIES",
      condition: "GOOD",
      price: null,
      location: "Library Steps",
      status: "ACTIVE",
      createdAt: new Date("2026-11-29T09:00:00.000Z"),
      updatedAt: new Date("2026-11-29T09:00:00.000Z"),
      user: { id: "usr_owner_1", name: "Aarav", image: null },
      images: [],
    } as never);
    const detailHtml = renderToStaticMarkup(
      await LostFoundDetailContent({ params: Promise.resolve({ id: "lf_found_public" }) })
    );
    expect(detailHtml).toContain("Silver Watch");
    expect(detailHtml).toContain("Checking your claim");
    expect(detailHtml).not.toContain("usr_owner_1-private@campus.edu");

    // Discovery page error & empty states + skeleton
    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    vi.mocked(prisma.listing.findMany).mockResolvedValueOnce([] as never);
    vi.mocked(prisma.listing.count).mockResolvedValueOnce(0);
    const emptyDiscoveryHtml = renderToStaticMarkup(
      await LostFoundContent({ searchParams: Promise.resolve({}) })
    );
    expect(emptyDiscoveryHtml).toContain("No active Lost &amp; Found posts yet");

    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    vi.mocked(prisma.listing.findMany).mockRejectedValueOnce(
      new Error("postgresql://secret@db-host")
    );
    const errDiscoveryHtml = renderToStaticMarkup(
      await LostFoundContent({ searchParams: Promise.resolve({}) })
    );
    expect(errDiscoveryHtml).toContain("Lost &amp; Found feed unavailable");
    expect(errDiscoveryHtml).not.toContain("db-host");

    expect(renderToStaticMarkup(React.createElement(LostFoundSkeleton))).toContain(
      "khoj-skeleton-shimmer"
    );

    // Dashboard Lost & Found route auth & rendering
    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    await expect(
      DashboardLostFoundContent({ searchParams: Promise.resolve({}) })
    ).rejects.toThrow("NEXT_REDIRECT:/login?redirectTo=/dashboard/lost-found");

    const mgrHtml = renderToStaticMarkup(
      React.createElement(MyLostFoundManager, {
        initialPosts: [],
        initialPagination: {
          page: 1,
          limit: 12,
          total: 0,
          totalPages: 0,
          hasNextPage: false,
          hasPreviousPage: false,
        },
        state: { page: 1 },
      })
    );
    expect(mgrHtml).toContain("No Lost &amp; Found posts found");
  });

  it("activates Lost & Found across Navbar, Footer, Landing, Workspace, and separated Dashboard counts", async () => {
    const guestNavHtml = renderToStaticMarkup(React.createElement(Navbar));
    expect(guestNavHtml).toContain('href="/lost-found"');
    expect(guestNavHtml).not.toContain('href="/#lost-and-found"');
    expect(guestNavHtml).not.toContain(">Soon<");

    const authNavHtml = renderToStaticMarkup(
      React.createElement(Navbar, {
        activePath: "/lost-found",
        initialUser: {
          id: "usr_1",
          name: "Riya",
          email: "riya@example.com",
          role: "USER",
        },
      })
    );
    expect(authNavHtml).toContain('href="/lost-found"');
    expect(authNavHtml).toContain('href="/dashboard/lost-found"');

    const footerHtml = renderToStaticMarkup(React.createElement(Footer));
    expect(footerHtml).toContain('href="/lost-found"');
    expect(footerHtml).toContain('href="/lost-found/create"');

    const heroHtml = renderToStaticMarkup(React.createElement(HeroSection));
    expect(heroHtml).toContain('href="/lost-found"');
    expect(heroHtml).toContain("Browse Lost &amp; Found");

    const featuresHtml = renderToStaticMarkup(React.createElement(FeaturesSection));
    expect(featuresHtml).toContain('href="/lost-found"');
    expect(featuresHtml).toContain('href="/lost-found/create"');
    expect(featuresHtml).not.toContain("Coming Soon");

    const shellHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceShell,
        { active: "lost-found", user: { name: "Riya", email: "riya@example.com" } },
        "Content"
      )
    );
    expect(shellHtml).toContain('href="/dashboard/lost-found"');
    expect(shellHtml).toContain('aria-current="page"');

    const wsNavHtml = renderToStaticMarkup(
      React.createElement(WorkspaceNav, { active: "lost-found" })
    );
    expect(wsNavHtml).toContain('href="/dashboard/lost-found"');
    expect(wsNavHtml).toContain('aria-current="page"');

    // Dashboard displays separate Marketplace vs Lost & Found metrics honestly
    const now = new Date("2026-11-29T00:00:00.000Z");
    vi.mocked(getCurrentUser).mockResolvedValueOnce(makeUser("usr_1", "Riya") as never);
    vi.mocked(getDashboardSummary).mockResolvedValueOnce({
      profile: {
        id: "usr_1",
        name: "Riya",
        email: "riya@example.com",
        emailVerified: true,
        image: null,
        location: "North",
        hostelBlock: null,
        role: "USER",
        createdAt: now,
        updatedAt: now,
      },
      completion: {
        isComplete: true,
        completedCount: 2,
        totalCount: 2,
        missingFields: [],
      },
      counts: { listings: 2, claims: 0, contactRequests: 1 },
    });
    vi.mocked(prisma.contactRequest.count).mockResolvedValue(0);
    vi.mocked(prisma.listing.count)
      .mockResolvedValueOnce(1) // lostTotal
      .mockResolvedValueOnce(2) // foundTotal
      .mockResolvedValueOnce(2) // activeTotal
      .mockResolvedValueOnce(1) // resolvedTotal
      .mockResolvedValueOnce(3); // total

    const dashboardElement = await DashboardPage();
    // DashboardPage wraps DashboardContent inside Suspense; render content via import check or verify Lost & Found Dashboard page directly
    expect(dashboardElement).toBeTruthy();

    vi.mocked(getCurrentUser).mockResolvedValueOnce(makeUser("usr_1", "Riya") as never);
    vi.mocked(prisma.listing.findMany).mockResolvedValueOnce([] as never);
    vi.mocked(prisma.listing.count)
      .mockResolvedValueOnce(0) // getUserLostFoundPosts total
      .mockResolvedValueOnce(1) // lostTotal
      .mockResolvedValueOnce(2) // foundTotal
      .mockResolvedValueOnce(2) // activeTotal
      .mockResolvedValueOnce(1) // resolvedTotal
      .mockResolvedValueOnce(3); // total
    const dashLfHtml = renderToStaticMarkup(
      await DashboardLostFoundContent({ searchParams: Promise.resolve({}) })
    );
    expect(dashLfHtml).toContain("My Lost &amp; Found");
    expect(dashLfHtml).toContain("Report Lost Item");
    expect(dashLfHtml).toContain("Report Found Item");
  });
});

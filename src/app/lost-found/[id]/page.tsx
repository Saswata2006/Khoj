import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  MapPin,
  ShieldCheck,
  Tag,
} from "lucide-react";
import { computeUserInitials } from "@/lib/auth-ui";
import { getCurrentUser } from "@/lib/authorization";
import { getCloudinaryPublicDeliveryPolicy } from "@/lib/cloudinary";
import {
  getCategoryLabel,
  getConditionMeta,
  getLostFoundStatusMeta,
  getLostFoundTypeMeta,
} from "@/lib/lost-found-ui";
import { getPublicLostFoundPostById } from "@/lib/services/lost-found";
import { getUserReportStatusForListing } from "@/lib/services/reports";
import { formatDate } from "@/lib/utils";
import { lostFoundIdSchema } from "@/lib/validators/lost-found";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { LostFoundDetailActions } from "@/components/lost-found/LostFoundDetailActions";
import { ListingGallery } from "@/components/marketplace/ListingGallery";
import { ReportListingDialog } from "@/components/moderation/ReportListingDialog";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Lost & Found Details — Khoj",
  description:
    "View Lost & Found item details, photos, reported location, and ownership guidance on Khoj.",
};

interface LostFoundDetailPageProps {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ created?: string | string[] }>;
}

async function LostFoundDetailContent({
  params,
  searchParams,
}: LostFoundDetailPageProps) {
  const emptyParams: { created?: string | string[] } = {};
  const [{ id }, query, user] = await Promise.all([
    params,
    searchParams ?? Promise.resolve(emptyParams),
    getCurrentUser(),
  ]);

  const parsedId = lostFoundIdSchema.safeParse(id);
  if (!parsedId.success) {
    notFound();
  }

  let post: Awaited<ReturnType<typeof getPublicLostFoundPostById>> = null;
  let loadFailed = false;

  try {
    post = await getPublicLostFoundPostById(parsedId.data);
  } catch {
    loadFailed = true;
  }

  if (loadFailed) {
    return (
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        <Navbar
          initialUser={
            user
              ? {
                  id: user.id,
                  name: user.name,
                  email: user.email,
                  role: user.role ?? undefined,
                }
              : null
          }
        />
        <main className="flex-1 mx-auto w-full max-w-3xl px-4 py-12">
          <div
            role="alert"
            className="rounded-2xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-6 text-sm text-[#FCA5A5] space-y-3"
          >
            <div className="flex items-center gap-2 font-semibold">
              <AlertCircle className="h-5 w-5" />
              <span>Unable to load this Lost &amp; Found post right now</span>
            </div>
            <p className="text-xs opacity-90">
              Please refresh the page or return to the Lost &amp; Found board.
            </p>
            <Link
              href="/lost-found"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Back to Lost &amp; Found
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  if (!post) {
    notFound();
  }

  const isOwner = Boolean(user && user.id === post.reporter.id);
  let hasReportedPost = false;
  if (user && !isOwner) {
    const reportStatus = await getUserReportStatusForListing(
      post.id,
      user.id
    ).catch(() => ({ hasReported: false, status: null }));
    hasReportedPost = reportStatus.hasReported;
  }
  const showCreatedBanner =
    isOwner &&
    (Array.isArray(query.created)
      ? query.created[0] === "1"
      : query.created === "1");

  const typeMeta = getLostFoundTypeMeta(post.type);
  const statusMeta = getLostFoundStatusMeta(post.status);
  const conditionMeta = post.condition
    ? getConditionMeta(post.condition)
    : null;
  const reporterDisplayName =
    post.reporter.name?.trim() || "Verified Khoj Member";
  const reporterInitials = computeUserInitials(
    post.reporter.name,
    "member@khoj.local"
  );
  const deliveryPolicy = getCloudinaryPublicDeliveryPolicy();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar
        activePath="/lost-found"
        initialUser={
          user
            ? {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role ?? undefined,
              }
            : null
        }
      />

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/lost-found"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1AA] hover:text-[#FAFAFA]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Lost &amp; Found</span>
          </Link>

          <div className="flex items-center gap-2 text-xs text-[#71717A]">
            <Link href="/lost-found" className="hover:text-[#FAFAFA]">
              Lost &amp; Found
            </Link>
            <span>/</span>
            <span>{getCategoryLabel(post.category)}</span>
          </div>
        </div>

        {showCreatedBanner && (
          <div
            role="status"
            className="flex flex-col gap-2 rounded-2xl border border-[#10B981]/30 bg-[#10B981]/10 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-center gap-2 text-sm text-[#34D399] font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Your {typeMeta.label.toLowerCase()} post is now live.</span>
            </div>
            <Link
              href="/dashboard/lost-found"
              className={buttonVariants({ variant: "outline", size: "xs" })}
            >
              Manage in My Lost &amp; Found
            </Link>
          </div>
        )}

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Gallery & Description */}
          <div className="lg:col-span-7 space-y-6">
            <ListingGallery
              title={post.title}
              images={post.images}
              isSold={false}
              deliveryPolicy={deliveryPolicy}
            />

            <Card className="border-[#27272A] bg-[#111113] surface-specular">
              <CardHeader>
                <CardTitle>Public Description</CardTitle>
                <CardDescription>
                  Shared landmarks and visible attributes provided by the poster.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#E4E4E7]">
                  {post.description}
                </p>

                <Separator className="bg-[#27272A]" />

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <div className="rounded-xl border border-[#27272A] bg-[#141418] p-3">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                      {post.type === "LOST"
                        ? "Last Seen Area"
                        : "Found / Held Area"}
                    </p>
                    <p className="mt-1 flex items-center gap-1.5 font-medium text-[#FAFAFA]">
                      <MapPin className="h-3.5 w-3.5 text-[#10B981]" />
                      <span>{post.location}</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#27272A] bg-[#141418] p-3">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                      Reported Date
                    </p>
                    <p className="mt-1 flex items-center gap-1.5 font-medium text-[#FAFAFA]">
                      <Calendar className="h-3.5 w-3.5 text-[#71717A]" />
                      <span>{formatDate(post.createdAt)}</span>
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Summary, Reporter Privacy Card & Actions */}
          <div className="lg:col-span-5 space-y-5">
            <Card className="border-[#27272A] bg-[#111113] surface-specular">
              <CardHeader className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={typeMeta.badgeVariant}>{typeMeta.label}</Badge>
                  <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                  <Badge variant="outline" className="gap-1">
                    <Tag className="h-3 w-3" aria-hidden="true" />
                    <span>{getCategoryLabel(post.category)}</span>
                  </Badge>
                  {conditionMeta && (
                    <Badge variant="secondary">{conditionMeta.label}</Badge>
                  )}
                </div>

                <CardTitle className="font-heading text-2xl font-semibold text-[#FAFAFA]">
                  {post.title}
                </CardTitle>
                <CardDescription>{statusMeta.description}</CardDescription>
              </CardHeader>

              <CardContent className="space-y-5">
                <LostFoundDetailActions
                  postId={post.id}
                  type={post.type}
                  status={post.status}
                  isOwner={isOwner}
                  isAuthenticated={Boolean(user)}
                  viewerId={user?.id}
                />

                {!isOwner && (
                  <ReportListingDialog
                    listingId={post.id}
                    listingTitle={post.title}
                    listingType={post.type}
                    isAuthenticated={Boolean(user)}
                    isOwner={isOwner}
                    initialHasReported={hasReportedPost}
                    redirectTo={`/lost-found/${post.id}`}
                  />
                )}

                <Separator className="bg-[#27272A]" />

                {/* Public Reporter Card (never exposes email/phone/private fields) */}
                <div className="flex items-center gap-3 rounded-xl border border-[#27272A] bg-[#141418] p-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#27272A] bg-[#18181B] font-mono text-xs font-semibold text-[#34D399]">
                    {reporterInitials}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#FAFAFA]">
                      {reporterDisplayName}
                    </p>
                    <p className="text-[11px] text-[#71717A]">
                      Community poster · Email &amp; private info kept hidden
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-[#27272A] bg-[#141418] p-3.5 text-xs leading-relaxed text-[#A1A1AA] space-y-1.5">
                  <div className="flex items-center gap-1.5 font-medium text-[#FAFAFA]">
                    <ShieldCheck
                      className="h-4 w-4 text-[#10B981]"
                      aria-hidden="true"
                    />
                    <span>Ownership Verification &amp; Meetup Safety</span>
                  </div>
                  <p>
                    Meet in busy, well-lit public areas and verify distinctive
                    item details before handing over belongings.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}

function LostFoundDetailSkeleton() {
  return (
    <div className="min-h-screen bg-background px-4 py-8 sm:px-6 lg:px-8 max-w-7xl mx-auto space-y-6">
      <Skeleton className="h-5 w-40" />
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <Skeleton className="lg:col-span-7 aspect-4/3 rounded-2xl" />
        <Skeleton className="lg:col-span-5 h-96 rounded-2xl" />
      </div>
    </div>
  );
}

export default function LostFoundDetailPage(props: LostFoundDetailPageProps) {
  return (
    <Suspense fallback={<LostFoundDetailSkeleton />}>
      <LostFoundDetailContent {...props} />
    </Suspense>
  );
}

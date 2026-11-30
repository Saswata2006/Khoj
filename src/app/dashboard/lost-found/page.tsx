import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Compass, Plus } from "lucide-react";
import { getCurrentUser } from "@/lib/authorization";
import { getCloudinaryPublicDeliveryPolicy } from "@/lib/cloudinary";
import { parseDashboardLostFoundParams } from "@/lib/lost-found-ui";
import { getContactRequestCounts } from "@/lib/services/contact-requests";
import {
  getUserLostAndFoundCounts,
  getUserLostFoundPosts,
} from "@/lib/services/lost-found";
import { DEFAULT_LOST_FOUND_LIMIT } from "@/lib/validators/lost-found";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import { MyLostFoundManager } from "@/components/lost-found/MyLostFoundManager";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "My Lost & Found — Khoj",
  description:
    "Manage your Lost and Found posts, mark recovered items resolved, or remove closed posts.",
};

interface DashboardLostFoundPageProps {
  searchParams: Promise<{
    type?: string | string[];
    status?: string | string[];
    page?: string | string[];
  }>;
}

async function DashboardLostFoundContent({
  searchParams,
}: DashboardLostFoundPageProps) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);

  if (!user) {
    redirect("/login?redirectTo=/dashboard/lost-found");
  }

  const state = parseDashboardLostFoundParams(params ?? {});
  const deliveryPolicy = getCloudinaryPublicDeliveryPolicy();

  let result: Awaited<ReturnType<typeof getUserLostFoundPosts>> | null = null;
  let lfCounts: Awaited<ReturnType<typeof getUserLostAndFoundCounts>> | null =
    null;
  let incomingPendingCount = 0;
  let loadError: string | null = null;

  try {
    const [postsResult, countsResult, contactCounts] = await Promise.all([
      getUserLostFoundPosts(user.id, {
        ...(state.type ? { type: state.type } : {}),
        ...(state.status ? { status: state.status } : {}),
        page: state.page,
        limit: DEFAULT_LOST_FOUND_LIMIT,
      }),
      getUserLostAndFoundCounts(user.id),
      getContactRequestCounts(user.id).catch(() => null),
    ]);
    result = postsResult;
    lfCounts = countsResult;
    incomingPendingCount = contactCounts?.incomingPending ?? 0;
  } catch {
    loadError =
      "Unable to load your Lost & Found posts right now. Please refresh and try again.";
  }

  const safeCounts = lfCounts ?? {
    lostTotal: 0,
    foundTotal: 0,
    activeTotal: 0,
    resolvedTotal: 0,
    total: 0,
  };
  const pagination = result?.pagination ?? {
    page: state.page,
    limit: DEFAULT_LOST_FOUND_LIMIT,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  };
  const managerKey = `${state.type ?? "ALL"}-${state.status ?? "ALL"}-${pagination.page}`;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar
        activePath="/dashboard/lost-found"
        initialUser={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
      />

      <main className="flex-1">
        <WorkspaceShell
          active="lost-found"
          incomingPendingCount={incomingPendingCount}
          user={{
            name: user.name,
            email: user.email,
            role: user.role ?? undefined,
          }}
        >
          <section className="overflow-hidden rounded-2xl border border-[#27272A] bg-[#111113] p-5 sm:p-6 surface-specular">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[#FBBF24]">
                  <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Lost &amp; Found Workspace</span>
                </div>
                <h1 className="font-heading text-section-heading text-[#FAFAFA]">
                  My Lost &amp; Found
                </h1>
                <p className="max-w-2xl text-sm leading-relaxed text-[#A1A1AA]">
                  Track your lost and found reports separately from marketplace
                  listings. Mark recovered or returned items as resolved when
                  complete.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Link href="/dashboard/claims" className={buttonVariants({ variant: "outline", size: "sm" })}>Review ownership claims</Link>
                  <Link
                    href="/lost-found/create?type=LOST"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "inline-flex items-center gap-1.5 border-[#F59E0B]/40 text-[#FBBF24] hover:bg-[#F59E0B]/10"
                    )}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Report Lost Item</span>
                  </Link>
                  <Link
                    href="/lost-found/create?type=FOUND"
                    className={cn(
                      buttonVariants({ variant: "accent", size: "sm" }),
                      "inline-flex items-center gap-1.5"
                    )}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Report Found Item</span>
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:min-w-[390px]">
                {[
                  ["Total", safeCounts.total],
                  ["Lost", safeCounts.lostTotal],
                  ["Found", safeCounts.foundTotal],
                  ["Resolved", safeCounts.resolvedTotal],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className="rounded-xl border border-[#27272A] bg-[#18181B] px-3 py-2.5"
                  >
                    <p className="font-mono text-[9px] uppercase tracking-wider text-[#71717A]">
                      {label}
                    </p>
                    <p className="price-tabular mt-1 text-lg font-semibold text-[#FAFAFA]">
                      {value}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <MyLostFoundManager
            key={managerKey}
            initialPosts={result?.posts ?? []}
            initialPagination={pagination}
            state={state}
            initialError={loadError}
            deliveryPolicy={deliveryPolicy}
          />
        </WorkspaceShell>
      </main>

      <Footer />
    </div>
  );
}

function DashboardLostFoundSkeleton() {
  return (
    <div className="min-h-screen bg-background p-6 sm:p-10 max-w-7xl mx-auto space-y-6">
      <Skeleton className="h-40 w-full rounded-2xl" />
      <Skeleton className="h-16 w-full rounded-2xl" />
      <Skeleton className="h-32 w-full rounded-2xl" />
      <Skeleton className="h-32 w-full rounded-2xl" />
    </div>
  );
}

export default function DashboardLostFoundPage(
  props: DashboardLostFoundPageProps
) {
  return (
    <Suspense fallback={<DashboardLostFoundSkeleton />}>
      <DashboardLostFoundContent {...props} />
    </Suspense>
  );
}

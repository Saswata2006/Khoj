import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Compass, LayoutList, Plus } from "lucide-react";
import { getCurrentUser } from "@/lib/authorization";
import { getCloudinaryPublicDeliveryPolicy } from "@/lib/cloudinary";
import { parseLostFoundSearchParams } from "@/lib/lost-found-ui";
import { getPublicLostFoundCards } from "@/lib/services/lost-found";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { LostFoundDiscoveryClient } from "@/components/lost-found/LostFoundDiscoveryClient";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Lost & Found — Khoj",
  description:
    "Browse lost and found items reported by your community, filter by area or category, and report recovered belongings.",
};

interface LostFoundPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function LostFoundContent({ searchParams }: LostFoundPageProps) {
  const [user, rawParams] = await Promise.all([getCurrentUser(), searchParams]);
  const parsed = parseLostFoundSearchParams(rawParams ?? {});
  const deliveryPolicy = getCloudinaryPublicDeliveryPolicy();

  let data: Awaited<ReturnType<typeof getPublicLostFoundCards>> | null = null;
  let loadError: string | null = null;

  try {
    data = await getPublicLostFoundCards(parsed.backendQuery);
  } catch {
    loadError =
      "Unable to load Lost & Found posts right now. Please refresh and try again.";
  }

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
        <section className="relative overflow-hidden flex flex-col gap-5 rounded-2xl border border-[#27272A] bg-[#111113] p-6 lg:flex-row lg:items-center lg:justify-between surface-specular">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-56 w-56 rounded-full bg-[#F59E0B]/10 blur-3xl"
          />
          <div className="relative space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="warning" className="gap-1.5">
                <Compass className="h-3 w-3" aria-hidden="true" />
                <span>Community Lost &amp; Found</span>
              </Badge>
              {data && (
                <Badge variant="outline" className="font-mono text-[11px]">
                  {data.pagination.total}{" "}
                  {data.pagination.total === 1 ? "matching post" : "matching posts"}
                </Badge>
              )}
            </div>
            <h1 className="font-heading text-section-heading text-[#FAFAFA]">
              Lost &amp; Found Recovery Board
            </h1>
            <p className="max-w-2xl text-sm text-[#A1A1AA]">
              Search misplaced belongings and found items across shared areas.
              Private evidence and ownership claims stay isolated from public
              listings.
            </p>
          </div>

          <div className="relative flex flex-wrap items-center gap-2.5 shrink-0">
            {user && (
              <Link
                href="/dashboard/lost-found"
                className={cn(
                  buttonVariants({ variant: "outline", size: "default" }),
                  "inline-flex items-center gap-1.5"
                )}
              >
                <LayoutList className="h-4 w-4" aria-hidden="true" />
                <span>My Lost &amp; Found</span>
              </Link>
            )}
            <Link
              href="/lost-found/create?type=LOST"
              className={cn(
                buttonVariants({ variant: "outline", size: "default" }),
                "inline-flex items-center gap-1.5 border-[#F59E0B]/40 text-[#FBBF24] hover:bg-[#F59E0B]/10"
              )}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Report Lost Item</span>
            </Link>
            <Link
              href="/lost-found/create?type=FOUND"
              className={cn(
                buttonVariants({ variant: "accent", size: "default" }),
                "inline-flex items-center gap-1.5"
              )}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Report Found Item</span>
            </Link>
          </div>
        </section>

        <LostFoundDiscoveryClient
          appliedState={parsed.state}
          appliedQueryString={parsed.canonicalSearch}
          posts={data?.posts ?? []}
          pagination={data?.pagination ?? null}
          loadError={loadError}
          queryWarnings={parsed.warnings}
          deliveryPolicy={deliveryPolicy}
        />
      </main>

      <Footer />
    </div>
  );
}

export function LostFoundSkeleton() {
  return (
    <div className="min-h-screen bg-background px-4 py-8 sm:px-6 lg:px-8 max-w-7xl mx-auto space-y-6">
      <Skeleton className="h-32 w-full rounded-2xl" />
      <Skeleton className="h-14 w-full rounded-2xl" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Skeleton className="hidden lg:block h-96 rounded-2xl" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

export default function LostFoundPage(props: LostFoundPageProps) {
  return (
    <Suspense fallback={<LostFoundSkeleton />}>
      <LostFoundContent {...props} />
    </Suspense>
  );
}

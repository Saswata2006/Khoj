import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Inbox,
  MessageSquare,
  PackageSearch,
} from "lucide-react";
import { getCurrentUser } from "@/lib/authorization";
import { getUserNotifications } from "@/lib/services/notifications";
import {
  DEFAULT_NOTIFICATIONS_LIMIT,
  type NotificationCategoryFilter,
} from "@/lib/validators/notification";
import {
  buildNotificationsDashboardHref,
  parseNotificationsPageState,
  type NotificationsDashboardState,
} from "@/lib/notifications-ui";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import { NotificationFeedList } from "@/components/notifications/NotificationFeedList";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Notifications — Khoj",
  description:
    "View recent marketplace contact and lost-and-found claim activity.",
};

interface NotificationsPageProps {
  searchParams: Promise<{
    category?: string | string[];
    page?: string | string[];
  }>;
}

const CATEGORY_TABS: Array<{
  value: NotificationCategoryFilter;
  label: string;
}> = [
  { value: "ALL", label: "All activity" },
  { value: "CONTACT_REQUESTS", label: "Contact requests" },
  { value: "LOST_AND_FOUND", label: "Lost & Found" },
  { value: "MODERATION", label: "Moderation" },
];

function NotificationsPagination({
  state,
  page,
  totalPages,
}: {
  state: NotificationsDashboardState;
  page: number;
  totalPages: number;
}) {
  if (totalPages <= 1) return null;

  return (
    <nav
      aria-label="Notifications pagination"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#27272A] bg-[#111113] p-3"
    >
      <Link
        href={buildNotificationsDashboardHref(state, {
          page: Math.max(1, page - 1),
        })}
        aria-disabled={page <= 1}
        className={cn(
          buttonVariants({ variant: "outline", size: "sm" }),
          page <= 1 && "pointer-events-none opacity-40"
        )}
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Previous
      </Link>

      <span className="font-mono text-xs text-[#A1A1AA]">
        Page {page} of {totalPages}
      </span>

      <Link
        href={buildNotificationsDashboardHref(state, {
          page: Math.min(totalPages, page + 1),
        })}
        aria-disabled={page >= totalPages}
        className={cn(
          buttonVariants({ variant: "outline", size: "sm" }),
          page >= totalPages && "pointer-events-none opacity-40"
        )}
      >
        Next
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    </nav>
  );
}

async function NotificationsContent({
  searchParams,
}: NotificationsPageProps) {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login?redirectTo=/dashboard/notifications");
  }

  const resolvedSearchParams = await searchParams;
  const state = parseNotificationsPageState(resolvedSearchParams ?? {});

  let feed: Awaited<ReturnType<typeof getUserNotifications>> | null = null;
  let loadError: string | null = null;

  try {
    feed = await getUserNotifications(user.id, {
      category: state.category,
      page: state.page,
      limit: DEFAULT_NOTIFICATIONS_LIMIT,
    });
  } catch {
    loadError =
      "Unable to load your activity feed right now. Refresh the page to try again.";
  }

  const notifications = feed?.notifications ?? [];
  const pendingIncomingCount =
    feed?.pendingActions?.total ?? feed?.pendingIncomingCount ?? 0;
  const pendingActions = feed?.pendingActions ?? {
    marketplaceContactRequests: 0,
    ownershipClaims: 0,
    total: pendingIncomingCount,
  };
  const safeCounts = feed?.counts ?? {
    incomingPending: 0,
    incomingTotal: 0,
    outgoingPending: 0,
    outgoingAccepted: 0,
    outgoingTotal: 0,
    total: 0,
    incomingClaimsPending: 0,
    incomingClaimsTotal: 0,
    outgoingClaimsTotal: 0,
  };
  const pagination = feed?.pagination ?? {
    page: state.page,
    limit: DEFAULT_NOTIFICATIONS_LIMIT,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar
        activePath="/dashboard/notifications"
        initialUser={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
      />

      <main className="flex-1">
        <WorkspaceShell
          active="notifications"
          incomingPendingCount={pendingIncomingCount}
          user={{
            name: user.name,
            email: user.email,
            role: user.role ?? undefined,
          }}
        >
          <section className="overflow-hidden rounded-2xl border border-[#27272A] bg-[#111113] p-5 sm:p-6 surface-specular">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#34D399]">
                  <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Derived activity feed</span>
                  {pendingIncomingCount > 0 && (
                    <Badge variant="warning">
                      {pendingIncomingCount} pending{" "}
                      {pendingIncomingCount === 1 ? "action" : "actions"}
                    </Badge>
                  )}
                </div>
                <h1 className="font-heading text-section-heading text-[#FAFAFA]">
                  Notifications
                </h1>
                <p className="max-w-2xl text-sm leading-relaxed text-[#A1A1AA]">
                  Recent updates derived from marketplace contact requests and
                  lost-and-found ownership claims. The badge reflects actions
                  awaiting your response rather than unread read-state.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Link
                    href="/dashboard/contact-requests"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "inline-flex items-center gap-1.5"
                    )}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Manage Contact Requests</span>
                  </Link>
                  <Link
                    href="/dashboard/claims"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "inline-flex items-center gap-1.5"
                    )}
                  >
                    <PackageSearch className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Manage Ownership Claims</span>
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:min-w-[400px]">
                {[
                  ["Contact actions", pendingActions.marketplaceContactRequests],
                  ["Claim actions", pendingActions.ownershipClaims],
                  ["Claims received", safeCounts.incomingClaimsTotal],
                  ["Activity events", pagination.total],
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

          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#27272A] bg-[#111113] p-3 sm:p-4">
              <nav
                aria-label="Filter notifications by source"
                className="flex flex-wrap items-center gap-2"
              >
                {CATEGORY_TABS.map((tab) => {
                  const selected = state.category === tab.value;
                  return (
                    <Link
                      key={tab.value}
                      href={buildNotificationsDashboardHref(state, {
                        category: tab.value,
                        page: 1,
                      })}
                      aria-current={selected ? "page" : undefined}
                      className={cn(
                        "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]",
                        selected
                          ? "border-[#10B981]/35 bg-[#10B981]/12 text-[#34D399]"
                          : "border-[#27272A] text-[#A1A1AA] hover:border-[#3F3F46] hover:text-[#FAFAFA]"
                      )}
                    >
                      {tab.label}
                    </Link>
                  );
                })}
              </nav>

              <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                Derived from recent activity &amp; moderation decisions
              </p>
            </div>

            {loadError ? (
              <div
                role="alert"
                className="rounded-2xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-6 text-center"
              >
                <AlertCircle
                  className="mx-auto h-6 w-6 text-[#FCA5A5]"
                  aria-hidden="true"
                />
                <h2 className="mt-3 font-semibold text-[#FAFAFA]">
                  Notifications unavailable
                </h2>
                <p className="mx-auto mt-1 max-w-lg text-sm text-[#FCA5A5]">
                  {loadError}
                </p>
              </div>
            ) : notifications.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#3F3F46] bg-[#111113] px-6 py-12 text-center">
                <Inbox
                  className="mx-auto h-7 w-7 text-[#71717A]"
                  aria-hidden="true"
                />
                <h2 className="mt-3 font-semibold text-[#FAFAFA]">
                  No activity notifications yet
                </h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-[#A1A1AA]">
                  Marketplace inquiries, seller replies, and ownership claim
                  updates will appear here.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Link
                    href="/marketplace"
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    Browse Marketplace
                  </Link>
                  <Link
                    href="/dashboard/contact-requests"
                    className={buttonVariants({ variant: "accent", size: "sm" })}
                  >
                    Open Contact Requests
                  </Link>
                  <Link
                    href="/dashboard/claims"
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    Open Ownership Claims
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-[#A1A1AA]">
                    Showing {notifications.length} of {pagination.total} activity
                    {pagination.total === 1 ? " update" : " updates"}
                  </p>
                </div>
                <NotificationFeedList items={notifications} variant="full" />
              </div>
            )}

            {!loadError && (
              <NotificationsPagination
                state={state}
                page={pagination.page}
                totalPages={pagination.totalPages}
              />
            )}
          </section>
        </WorkspaceShell>
      </main>

      <Footer />
    </div>
  );
}

function NotificationsSkeleton() {
  return (
    <div className="min-h-screen bg-background p-6 sm:p-10">
      <div className="mx-auto max-w-6xl space-y-5">
        <Skeleton className="h-40 w-full rounded-2xl" />
        <Skeleton className="h-16 w-full rounded-2xl" />
        <Skeleton className="h-28 w-full rounded-2xl" />
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
    </div>
  );
}

export default function NotificationsPage(props: NotificationsPageProps) {
  return (
    <Suspense fallback={<NotificationsSkeleton />}>
      <NotificationsContent {...props} />
    </Suspense>
  );
}

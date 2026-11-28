import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Inbox,
  LockKeyhole,
  MessageSquare,
  Send,
} from "lucide-react";
import { getCurrentUser } from "@/lib/authorization";
import { getCloudinaryPublicDeliveryPolicy } from "@/lib/cloudinary";
import {
  buildContactRequestDashboardHref,
  parseContactRequestDashboardState,
  type ContactRequestDashboardState,
  type ContactRequestFilter,
} from "@/lib/contact-request-dashboard";
import {
  getContactRequestCounts,
  getIncomingContactRequests,
  getOutgoingContactRequests,
} from "@/lib/services/contact-requests";
import { DEFAULT_CONTACT_REQUEST_LIMIT } from "@/lib/validators/contact-request";
import { ContactRequestCard } from "@/components/contact-requests/ContactRequestCard";
import { Footer } from "@/components/layout/Footer";
import { Navbar } from "@/components/layout/Navbar";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Contact Requests — Khoj",
  description: "Review incoming and sent marketplace contact requests.",
};

interface ContactRequestsPageProps {
  searchParams: Promise<{
    tab?: string | string[];
    status?: string | string[];
    page?: string | string[];
  }>;
}

const FILTERS: Array<{ value: ContactRequestFilter; label: string }> = [
  { value: "ALL", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "ACCEPTED", label: "Accepted" },
  { value: "REJECTED", label: "Declined" },
];

function Pagination({
  state,
  page,
  totalPages,
}: {
  state: ContactRequestDashboardState;
  page: number;
  totalPages: number;
}) {
  if (totalPages <= 1) return null;

  return (
    <nav
      aria-label="Contact requests pagination"
      className="flex items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#111113] p-3"
    >
      {page > 1 ? (
        <Link
          href={buildContactRequestDashboardHref(state, { page: page - 1 })}
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "inline-flex items-center gap-1.5"
          )}
        >
          <ArrowLeft aria-hidden="true" />
          Previous
        </Link>
      ) : (
        <span />
      )}
      <span className="font-mono text-[11px] text-[#A1A1AA]">
        Page {page} of {totalPages}
      </span>
      {page < totalPages ? (
        <Link
          href={buildContactRequestDashboardHref(state, { page: page + 1 })}
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "inline-flex items-center gap-1.5"
          )}
        >
          Next
          <ArrowRight aria-hidden="true" />
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

async function ContactRequestsContent({
  searchParams,
}: ContactRequestsPageProps) {
  const [user, rawParams] = await Promise.all([
    getCurrentUser(),
    searchParams,
  ]);
  if (!user) {
    redirect("/login?redirectTo=/dashboard/contact-requests");
  }

  const state = parseContactRequestDashboardState(rawParams);
  const query = {
    page: state.page,
    limit: DEFAULT_CONTACT_REQUEST_LIMIT,
    ...(state.status === "ALL" ? {} : { status: state.status }),
  };

  let result: Awaited<ReturnType<typeof getIncomingContactRequests>> | null =
    null;
  let counts: Awaited<ReturnType<typeof getContactRequestCounts>> | null = null;
  let loadError: string | null = null;

  try {
    [result, counts] = await Promise.all([
      state.tab === "incoming"
        ? getIncomingContactRequests(user.id, query)
        : getOutgoingContactRequests(user.id, query),
      getContactRequestCounts(user.id),
    ]);
  } catch {
    loadError =
      "Unable to load contact requests right now. Refresh the page to try again.";
  }

  const requests = result?.contactRequests ?? [];
  const pagination = result?.pagination ?? {
    page: state.page,
    limit: DEFAULT_CONTACT_REQUEST_LIMIT,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  };
  const safeCounts = counts ?? {
    incomingPending: 0,
    incomingTotal: 0,
    outgoingPending: 0,
    outgoingAccepted: 0,
    outgoingTotal: 0,
    total: 0,
  };
  const deliveryPolicy = getCloudinaryPublicDeliveryPolicy();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar
        activePath="/dashboard/contact-requests"
        initialUser={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
      />

      <main className="flex-1">
        <WorkspaceShell
          active="contact-requests"
          incomingPendingCount={safeCounts.incomingPending}
          user={{
            name: user.name,
            email: user.email,
            role: user.role ?? undefined,
          }}
        >
          <section className="overflow-hidden rounded-2xl border border-[#27272A] bg-[#111113] p-5 sm:p-6 surface-specular">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[#34D399]">
                  <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
                  Private marketplace inbox
                </div>
                <h1 className="font-heading text-section-heading text-[#FAFAFA]">
                  Contact Requests
                </h1>
                <p className="max-w-2xl text-sm leading-relaxed text-[#A1A1AA]">
                  Manage buyer inquiries for your listings and track requests
                  you have sent. Contact details stay private until explicit
                  consent sharing is introduced.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:min-w-[410px]">
                {[
                  ["Incoming", safeCounts.incomingTotal],
                  ["Needs reply", safeCounts.incomingPending],
                  ["Sent", safeCounts.outgoingTotal],
                  ["Sent pending", safeCounts.outgoingPending],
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
            <div className="flex flex-col gap-3 rounded-2xl border border-[#27272A] bg-[#111113] p-3 sm:p-4">
              <div
                role="tablist"
                aria-label="Contact request direction"
                className="grid grid-cols-2 gap-1 rounded-xl bg-[#09090B] p-1"
              >
                {[
                  {
                    value: "incoming" as const,
                    label: "Incoming",
                    icon: Inbox,
                    count: safeCounts.incomingTotal,
                  },
                  {
                    value: "sent" as const,
                    label: "Sent",
                    icon: Send,
                    count: safeCounts.outgoingTotal,
                  },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const selected = state.tab === tab.value;
                  return (
                    <Link
                      key={tab.value}
                      role="tab"
                      aria-selected={selected}
                      href={buildContactRequestDashboardHref(state, {
                        tab: tab.value,
                        page: 1,
                      })}
                      className={cn(
                        "flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]",
                        selected
                          ? "border-[#10B981]/30 bg-[#10B981]/12 text-[#34D399]"
                          : "border-transparent text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA]"
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {tab.label}
                      <span className="rounded-full border border-[#27272A] bg-[#18181B] px-1.5 font-mono text-[10px] text-[#A1A1AA]">
                        {tab.count}
                      </span>
                    </Link>
                  );
                })}
              </div>

              <nav
                aria-label="Filter contact requests by status"
                className="flex gap-2 overflow-x-auto pb-1"
              >
                {FILTERS.map((filter) => {
                  const selected = state.status === filter.value;
                  return (
                    <Link
                      key={filter.value}
                      href={buildContactRequestDashboardHref(state, {
                        status: filter.value,
                        page: 1,
                      })}
                      aria-current={selected ? "page" : undefined}
                      className={cn(
                        "shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]",
                        selected
                          ? "border-[#3F3F46] bg-[#27272A] text-[#FAFAFA]"
                          : "border-[#27272A] text-[#A1A1AA] hover:border-[#3F3F46] hover:text-[#FAFAFA]"
                      )}
                    >
                      {filter.label}
                    </Link>
                  );
                })}
              </nav>
            </div>

            {loadError ? (
              <div
                role="alert"
                className="rounded-2xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-6 text-center"
              >
                <AlertCircle className="mx-auto h-6 w-6 text-[#FCA5A5]" aria-hidden="true" />
                <h2 className="mt-3 font-semibold text-[#FAFAFA]">
                  Contact requests unavailable
                </h2>
                <p className="mx-auto mt-1 max-w-lg text-sm text-[#FCA5A5]">
                  {loadError}
                </p>
              </div>
            ) : requests.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#3F3F46] bg-[#111113] px-6 py-12 text-center">
                <MessageSquare className="mx-auto h-7 w-7 text-[#71717A]" aria-hidden="true" />
                <h2 className="mt-3 font-semibold text-[#FAFAFA]">
                  No {state.status === "ALL" ? "" : state.status.toLowerCase() + " "}
                  {state.tab === "incoming" ? "incoming" : "sent"} requests
                </h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-[#A1A1AA]">
                  {state.tab === "incoming"
                    ? "Buyer requests for your marketplace listings will appear here."
                    : "Requests you send from marketplace listing pages will appear here."}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-[#A1A1AA]">
                    Showing {requests.length} of {pagination.total} matching requests
                  </p>
                  {state.tab === "incoming" && safeCounts.incomingPending > 0 && (
                    <Badge variant="warning">
                      {safeCounts.incomingPending} awaiting response
                    </Badge>
                  )}
                </div>
                {requests.map((request) => (
                  <ContactRequestCard
                    key={request.id}
                    request={request}
                    tab={state.tab}
                    deliveryPolicy={deliveryPolicy}
                  />
                ))}
              </div>
            )}

            {!loadError && (
              <Pagination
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

function ContactRequestsSkeleton() {
  return (
    <div className="min-h-screen bg-background p-6 sm:p-10">
      <div className="mx-auto max-w-6xl space-y-5">
        <Skeleton className="h-40 w-full rounded-2xl" />
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-52 w-full rounded-2xl" />
        <Skeleton className="h-52 w-full rounded-2xl" />
      </div>
    </div>
  );
}

export default function ContactRequestsPage(props: ContactRequestsPageProps) {
  return (
    <Suspense fallback={<ContactRequestsSkeleton />}>
      <ContactRequestsContent {...props} />
    </Suspense>
  );
}

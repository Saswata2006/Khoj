import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/authorization";
import { getCloudinaryPublicDeliveryPolicy } from "@/lib/cloudinary";
import {
  getClaimCounts,
  getIncomingClaims,
  getOutgoingClaims,
} from "@/lib/services/claims";
import { CLAIM_STATUSES, listClaimsQuerySchema } from "@/lib/validators/claim";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import { Navbar } from "@/components/layout/Navbar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { MarketplaceImage } from "@/components/marketplace/MarketplaceImage";
import { ClaimSession } from "@/components/claims/ClaimSession";
import { ClaimReview } from "@/components/claims/ClaimReview";
import { ClaimDisclosurePanel } from "@/components/claims/ClaimDisclosurePanel";
import LoadingClaims from "./loading";

export const metadata = { title: "Ownership Claims — Khoj" };
type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
async function ClaimsContent({ searchParams }: Props) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?redirectTo=/dashboard/claims");
  const params = await searchParams;
  const outgoing = params.tab === "outgoing";
  const tab = outgoing ? "outgoing" : "incoming";
  const status = CLAIM_STATUSES.find((value) => value === params.status);
  const parsed = listClaimsQuerySchema.safeParse({ page: params.page, status });
  const page = parsed.success ? parsed.data.page : 1;
  const [counts, result] = await Promise.all([
    getClaimCounts(user.id),
    (outgoing ? getOutgoingClaims : getIncomingClaims)(user.id, {
      page,
      status,
    }),
  ]);
  const href = (t = tab, filter = status ?? "ALL", p = 1) =>
    "/dashboard/claims?" +
    new URLSearchParams({ tab: t, status: filter, page: String(p) });
  const policy = getCloudinaryPublicDeliveryPolicy();
  return (
    <>
      <Navbar
        initialUser={{
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role ?? undefined,
        }}
      />
      <main>
        <ClaimSession viewerId={user.id} allowServerSummary>
          <WorkspaceShell active="claims" user={user}>
            <header className="space-y-2">
              <h1 className="font-heading text-section-heading">
                Ownership claims
              </h1>
              <p className="text-sm text-muted-foreground">
                {counts.incomingPending} awaiting your review ·{" "}
                {counts.incomingTotal} incoming · {counts.outgoingTotal}{" "}
                submitted
              </p>
            </header>
            <nav aria-label="Claims mailbox" className="flex flex-wrap gap-2">
              {(["incoming", "outgoing"] as const).map((t) => (
                <Link
                  key={t}
                  aria-current={t === tab ? "page" : undefined}
                  className={buttonVariants({
                    variant: t === tab ? "accent" : "outline",
                  })}
                  href={href(t, "ALL")}
                >
                  {t === "incoming" ? "Incoming Claims" : "My Submitted Claims"}
                </Link>
              ))}
            </nav>
            <nav aria-label="Filter claims" className="flex flex-wrap gap-2">
              {["ALL", ...CLAIM_STATUSES].map((f) => (
                <Link
                  key={f}
                  aria-current={f === (status ?? "ALL") ? "page" : undefined}
                  className={buttonVariants({
                    size: "sm",
                    variant: f === (status ?? "ALL") ? "secondary" : "ghost",
                  })}
                  href={href(tab, f)}
                >
                  {f[0] + f.slice(1).toLowerCase()}
                </Link>
              ))}
            </nav>
            {result.claims.length === 0 && (
              <p className="rounded-xl border p-5">
                No {outgoing ? "submitted" : "incoming"} claims on this page.
              </p>
            )}
            {result.claims.map((claim) => (
              <article
                key={claim.id}
                className="flex flex-wrap gap-4 rounded-xl border bg-card p-4"
              >
                <div className="relative h-24 w-24 overflow-hidden rounded-lg">
                  <MarketplaceImage
                    src={claim.listing.primaryImageUrl}
                    alt={claim.listing.title}
                    sizes="96px"
                    deliveryPolicy={policy}
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <h2 className="font-semibold">{claim.listing.title}</h2>
                  <Badge
                    variant={
                      claim.status === "PENDING"
                        ? "warning"
                        : claim.status === "APPROVED"
                          ? "accent"
                          : "secondary"
                    }
                  >
                    {claim.status}
                  </Badge>
                  <p className="text-xs text-muted-foreground">
                    {outgoing ? "Reporter" : "Claimant"} ·{" "}
                    {(outgoing ? claim.reporter : claim.claimant).name ||
                      "Khoj member"}{" "}
                    · Submitted{" "}
                    {claim.createdAt.toLocaleDateString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}{" "}
                    · Post {claim.listing.status.toLowerCase()}
                  </p>
                  <p className="text-sm">{claim.lifecycle.message}</p>
                  {claim.status === "APPROVED" && (
                    <ClaimDisclosurePanel claimId={claim.id} viewerId={user.id} />
                  )}
                  <ClaimReview
                    key={user.id + claim.id}
                    viewerId={user.id}
                    id={claim.id}
                    title={claim.listing.title}
                  />
                </div>
              </article>
            ))}
            <nav
              aria-label="Claim pages"
              className="flex items-center gap-4 text-sm"
            >
              {page > 1 && (
                <Link
                  href={href(
                    tab,
                    status,
                    Math.min(page - 1, result.pagination.totalPages || 1),
                  )}
                >
                  Previous
                </Link>
              )}
              <span>Page {page}</span>
              {result.pagination.hasNextPage && (
                <Link href={href(tab, status, page + 1)}>Next</Link>
              )}
            </nav>
          </WorkspaceShell>
        </ClaimSession>
      </main>
    </>
  );
}
export default function ClaimsPage(props: Props) {
  return (
    <Suspense fallback={<LoadingClaims />}>
      <ClaimsContent {...props} />
    </Suspense>
  );
}

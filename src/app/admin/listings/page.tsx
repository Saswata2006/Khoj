import { Suspense } from "react";
import type { Metadata } from "next";
import { ListChecks, Search } from "lucide-react";
import { formatAdminDate, parseAdminListingsState } from "@/lib/admin-ui";
import { listAdminListings } from "@/lib/services/admin";
import { AdminPageSkeleton } from "@/components/admin/AdminPageSkeleton";
import { AdminPagination } from "@/components/admin/AdminPagination";
import { AdminListingModerationDialog } from "@/components/admin/AdminListingModerationDialog";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatePanel } from "@/components/ui/state-panel";

export const metadata: Metadata = { title: "Listings — Khoj Admin" };
interface Props { searchParams: Promise<Record<string, string | string[] | undefined>> }
const selectClass = "h-9 rounded-lg border border-[#27272A] bg-[#111113] px-3 text-sm text-[#FAFAFA] outline-none focus:border-[#10B981] focus:ring-3 focus:ring-[#10B981]/25";
function statusVariant(status: string): "accent" | "warning" | "destructive" | "secondary" { if (status === "ACTIVE") return "accent"; if (status === "SOLD") return "warning"; if (status === "REMOVED") return "destructive"; return "secondary"; }

async function ListingsContent({ searchParams }: Props) {
  const state = parseAdminListingsState(await searchParams);
  let data: Awaited<ReturnType<typeof listAdminListings>>;
  try { data = await listAdminListings(state); } catch { return <StatePanel role="alert" tone="error" icon={<ListChecks className="h-5 w-5" />} title="Listings unavailable" description="The protected listing overview could not be loaded." />; }
  return (
    <>
      <header><h1 className="text-section-heading font-heading text-[#FAFAFA]">Listing overview</h1><p className="mt-2 text-sm text-[#A1A1AA]">Marketplace and Lost & Found lifecycle records without descriptions, locations, evidence, or contact data.</p></header>
      <form method="get" className="grid gap-3 rounded-xl border border-[#27272A] bg-[#111113] p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
        <Input name="q" defaultValue={state.q} placeholder="Search listing title" aria-label="Search listings by title" maxLength={80} />
        <select name="type" defaultValue={state.type} className={selectClass} aria-label="Filter by listing type"><option value="ALL">All types</option><option value="SALE">Marketplace</option><option value="LOST">Lost</option><option value="FOUND">Found</option></select>
        <select name="status" defaultValue={state.status} className={selectClass} aria-label="Filter by listing status"><option value="ALL">All statuses</option><option value="ACTIVE">Active</option><option value="SOLD">Sold</option><option value="RESOLVED">Resolved</option><option value="REMOVED">Removed</option></select>
        <button type="submit" className={buttonVariants({ variant: "accent", size: "sm" })}><Search className="h-3.5 w-3.5" /> Apply</button>
      </form>
      {data.listings.length === 0 ? <StatePanel icon={<ListChecks className="h-5 w-5" />} title="No listings found" description="No records match the current search and filters." /> : (
        <div className="overflow-x-auto rounded-xl border border-[#27272A] bg-[#111113]"><table className="w-full min-w-[880px] text-left text-sm"><thead className="border-b border-[#27272A] bg-[#18181B]/70 text-[11px] uppercase tracking-wider text-[#71717A]"><tr><th className="px-4 py-3">Listing</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Owner</th><th className="px-4 py-3">Activity</th><th className="px-4 py-3">Created</th><th className="px-4 py-3 text-right">Moderation</th></tr></thead><tbody>{data.listings.map((listing) => <tr key={listing.id} className="border-b border-[#27272A] last:border-0"><td className="px-4 py-3"><p className="font-medium text-[#FAFAFA]">{listing.title}</p><p className="text-xs text-[#71717A]">{listing.category}</p></td><td className="px-4 py-3"><Badge variant="outline">{listing.type}</Badge></td><td className="px-4 py-3"><Badge variant={statusVariant(listing.status)}>{listing.status}</Badge></td><td className="px-4 py-3 text-[#A1A1AA]">{listing.owner.name}</td><td className="px-4 py-3 text-xs text-[#A1A1AA]">{listing.counts.reports} reports · {listing.counts.claims} claims · {listing.counts.contactRequests} contacts</td><td className="px-4 py-3 text-xs text-[#71717A]">{formatAdminDate(listing.createdAt)}</td><td className="px-4 py-3 text-right"><AdminListingModerationDialog listing={listing} /></td></tr>)}</tbody></table></div>
      )}
      <AdminPagination path="/admin/listings" state={{ q: state.q, type: state.type, status: state.status }} pagination={data.pagination} />
    </>
  );
}
export default function ListingsPage(props: Props) { return <Suspense fallback={<AdminPageSkeleton />}><ListingsContent {...props} /></Suspense>; }

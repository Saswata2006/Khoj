import { Suspense } from "react";
import type { Metadata } from "next";
import { FileWarning, Search } from "lucide-react";
import { formatAdminDate, parseAdminReportsState } from "@/lib/admin-ui";
import { listAdminReports } from "@/lib/services/admin";
import { getReportReasonLabel } from "@/lib/validators/moderation";
import { AdminPageSkeleton } from "@/components/admin/AdminPageSkeleton";
import { AdminPagination } from "@/components/admin/AdminPagination";
import { AdminReportReviewDialog } from "@/components/admin/AdminReportReviewDialog";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatePanel } from "@/components/ui/state-panel";

export const metadata: Metadata = { title: "Reports — Khoj Admin" };
interface Props { searchParams: Promise<Record<string, string | string[] | undefined>> }
const selectClass = "h-9 rounded-lg border border-[#27272A] bg-[#111113] px-3 text-sm text-[#FAFAFA] outline-none focus:border-[#10B981] focus:ring-3 focus:ring-[#10B981]/25";
function reportVariant(status: string): "warning" | "accent" | "secondary" { return status === "PENDING" ? "warning" : status === "REVIEWED" ? "accent" : "secondary"; }

async function ReportsContent({ searchParams }: Props) {
  const state = parseAdminReportsState(await searchParams);
  let data: Awaited<ReturnType<typeof listAdminReports>>;
  try { data = await listAdminReports(state); } catch { return <StatePanel role="alert" tone="error" icon={<FileWarning className="h-5 w-5" />} title="Reports unavailable" description="The protected reports overview could not be loaded." />; }
  return (
    <>
      <header><h1 className="text-section-heading font-heading text-[#FAFAFA]">Report moderation queue</h1><p className="mt-2 text-sm text-[#A1A1AA]">Summary queue stays privacy-minimal; select Review to inspect full report details and record a moderation decision.</p></header>
      <form method="get" className="grid gap-3 rounded-xl border border-[#27272A] bg-[#111113] p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <Input name="q" defaultValue={state.q} placeholder="Search reason or listing title" aria-label="Search reports" maxLength={80} />
        <select name="status" defaultValue={state.status} className={selectClass} aria-label="Filter by report status"><option value="ALL">All statuses</option><option value="PENDING">Pending</option><option value="REVIEWED">Reviewed</option><option value="DISMISSED">Dismissed</option></select>
        <button type="submit" className={buttonVariants({ variant: "accent", size: "sm" })}><Search className="h-3.5 w-3.5" /> Apply</button>
      </form>
      {data.reports.length === 0 ? <StatePanel icon={<FileWarning className="h-5 w-5" />} title="No reports found" description="No reports match the current search and filters." /> : (
        <div className="overflow-x-auto rounded-xl border border-[#27272A] bg-[#111113]"><table className="w-full min-w-[840px] text-left text-sm"><thead className="border-b border-[#27272A] bg-[#18181B]/70 text-[11px] uppercase tracking-wider text-[#71717A]"><tr><th className="px-4 py-3">Reason</th><th className="px-4 py-3">Listing</th><th className="px-4 py-3">Reporter</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Submitted</th><th className="px-4 py-3 text-right">Action</th></tr></thead><tbody>{data.reports.map((report) => <tr key={report.id} className="border-b border-[#27272A] last:border-0"><td className="px-4 py-3 font-medium text-[#FAFAFA]">{getReportReasonLabel(report.reason)}</td><td className="px-4 py-3"><p className="text-[#FAFAFA]">{report.listing.title}</p><p className="text-xs text-[#71717A]">{report.listing.type} · {report.listing.status}</p></td><td className="px-4 py-3 text-[#A1A1AA]">{report.reporter.name}</td><td className="px-4 py-3"><Badge variant={reportVariant(report.status)}>{report.status}</Badge></td><td className="px-4 py-3 text-xs text-[#71717A]">{formatAdminDate(report.createdAt)}</td><td className="px-4 py-3 text-right"><AdminReportReviewDialog reportId={report.id} status={report.status} /></td></tr>)}</tbody></table></div>
      )}
      <AdminPagination path="/admin/reports" state={{ q: state.q, status: state.status }} pagination={data.pagination} />
    </>
  );
}
export default function ReportsPage(props: Props) { return <Suspense fallback={<AdminPageSkeleton />}><ReportsContent {...props} /></Suspense>; }

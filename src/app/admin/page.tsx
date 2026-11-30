import { Suspense } from "react";
import Link from "next/link";
import { Activity, FileWarning, ListChecks, MessageSquareWarning, ShieldCheck, Users } from "lucide-react";
import { getAdminDashboard } from "@/lib/services/admin";
import { AdminPageSkeleton } from "@/components/admin/AdminPageSkeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatePanel } from "@/components/ui/state-panel";

function MetricCard({ label, value, detail, icon }: { label: string; value: number; detail: string; icon: React.ReactNode }) {
  return <Card><CardHeader><div className="flex items-center justify-between gap-3"><CardDescription>{label}</CardDescription><span className="text-[#34D399]">{icon}</span></div><CardTitle className="price-tabular text-3xl">{value}</CardTitle></CardHeader><CardContent className="text-xs text-[#71717A]">{detail}</CardContent></Card>;
}

function ActivityChart({ activity }: { activity: Awaited<ReturnType<typeof getAdminDashboard>>["activity"] }) {
  const totals = activity.map((day) => day.users + day.marketplaceListings + day.lostFoundPosts + day.contactRequests + day.claims + day.reports);
  const maximum = Math.max(1, ...totals);
  const series = [
    ["users", "Users", "bg-[#34D399]"],
    ["marketplaceListings", "Marketplace", "bg-[#60A5FA]"],
    ["lostFoundPosts", "Lost & Found", "bg-[#A78BFA]"],
    ["contactRequests", "Contact requests", "bg-[#FBBF24]"],
    ["claims", "Claims", "bg-[#FB7185]"],
    ["reports", "Reports", "bg-[#F97316]"],
  ] as const;
  return (
    <Card><CardHeader><CardTitle className="flex items-center gap-2"><Activity className="h-4 w-4 text-[#34D399]" /> Seven-day activity</CardTitle><CardDescription>UTC creation events only; status changes are not fabricated as activity.</CardDescription></CardHeader><CardContent><div className="grid h-52 grid-cols-7 items-end gap-2" role="img" aria-label="Seven-day platform creation activity chart">{activity.map((day, index) => { const total = totals[index]; const breakdown = series.map(([key, label]) => `${label}: ${day[key]}`).join(", "); return <div key={day.day} className="flex h-full flex-col justify-end gap-2 text-center"><span className="font-mono text-[10px] text-[#A1A1AA]">{total}</span><div className="min-h-1 overflow-hidden rounded-t-md bg-[#27272A]" style={{ height: `${Math.max(4, (total / maximum) * 150)}px` }} title={`${day.day}: ${breakdown}`}><div className="flex h-full flex-col-reverse">{total > 0 && series.map(([key, label, color]) => day[key] > 0 ? <span key={key} aria-label={`${label}: ${day[key]}`} className={color} style={{ height: `${(day[key] / total) * 100}%` }} /> : null)}</div></div><span className="font-mono text-[9px] text-[#71717A]">{day.day.slice(5)}</span></div>; })}</div><div className="mt-4 flex flex-wrap gap-x-4 gap-y-2">{series.map(([, label, color]) => <span key={label} className="inline-flex items-center gap-1.5 text-[10px] text-[#A1A1AA]"><span className={`h-2 w-2 rounded-sm ${color}`} />{label}</span>)}</div></CardContent></Card>
  );
}

async function AdminDashboardContent() {
  let metrics: Awaited<ReturnType<typeof getAdminDashboard>>;
  try { metrics = await getAdminDashboard(); } catch { return <StatePanel role="alert" tone="error" icon={<MessageSquareWarning className="h-5 w-5" />} title="Metrics unavailable" description="Khoj could not load the protected aggregates. Refresh to retry." />; }
  return (
    <>
      <header className="rounded-2xl border border-[#27272A] bg-[#111113] p-6 surface-specular"><Badge variant="accent" className="mb-3 gap-1"><ShieldCheck className="h-3 w-3" /> Read-only Phase A</Badge><h1 className="text-section-heading font-heading text-[#FAFAFA]">Admin overview</h1><p className="mt-2 max-w-2xl text-sm text-[#A1A1AA]">Privacy-minimal platform health and moderation queues from real database aggregates.</p></header>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Registered users" value={metrics.users.registered} detail={`${metrics.users.verified} email verified`} icon={<Users className="h-4 w-4" />} />
        <MetricCard label="Marketplace listings" value={metrics.marketplace.total} detail={`${metrics.marketplace.ACTIVE} active · ${metrics.marketplace.SOLD} sold · ${metrics.marketplace.REMOVED} removed`} icon={<ListChecks className="h-4 w-4" />} />
        <MetricCard label="Lost & Found posts" value={metrics.lostFound.total} detail={`${metrics.lostFound.ACTIVE} active · ${metrics.lostFound.RESOLVED} resolved · ${metrics.lostFound.REMOVED} removed`} icon={<ListChecks className="h-4 w-4" />} />
        <MetricCard label="Pending reports" value={metrics.reports.PENDING} detail={`${metrics.reports.REVIEWED} reviewed · ${metrics.reports.DISMISSED} dismissed · ${metrics.reports.total} total`} icon={<FileWarning className="h-4 w-4" />} />
      </div>
      <div className="grid gap-4 md:grid-cols-2"><MetricCard label="Actionable contact requests" value={metrics.actionable.contactRequests} detail="Pending on active SALE listings" icon={<MessageSquareWarning className="h-4 w-4" />} /><MetricCard label="Actionable ownership claims" value={metrics.actionable.claims} detail="Pending on active LOST/FOUND posts without an approval" icon={<MessageSquareWarning className="h-4 w-4" />} /></div>
      <ActivityChart activity={metrics.activity} />
      <div className="grid gap-3 sm:grid-cols-3">{[["/admin/users", "Review users", `${metrics.users.registered} accounts`], ["/admin/listings", "Review listings", `${metrics.marketplace.total + metrics.lostFound.total} records`], ["/admin/reports", "Review reports", `${metrics.reports.PENDING} pending`]].map(([href, label, detail]) => <Link key={href} href={href} className="card-interactive rounded-xl border border-[#27272A] bg-[#111113] p-4"><p className="font-medium text-[#FAFAFA]">{label}</p><p className="mt-1 text-xs text-[#71717A]">{detail}</p></Link>)}</div>
    </>
  );
}

export default function AdminPage() { return <Suspense fallback={<AdminPageSkeleton />}><AdminDashboardContent /></Suspense>; }

import { Suspense } from "react";
import type { Metadata } from "next";
import { Search, Users } from "lucide-react";
import { parseAdminUsersState, formatAdminDate } from "@/lib/admin-ui";
import { listAdminUsers } from "@/lib/services/admin";
import { AdminPageSkeleton } from "@/components/admin/AdminPageSkeleton";
import { AdminPagination } from "@/components/admin/AdminPagination";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatePanel } from "@/components/ui/state-panel";

export const metadata: Metadata = { title: "Users — Khoj Admin" };
interface Props { searchParams: Promise<Record<string, string | string[] | undefined>> }
const selectClass = "h-9 rounded-lg border border-[#27272A] bg-[#111113] px-3 text-sm text-[#FAFAFA] outline-none focus:border-[#10B981] focus:ring-3 focus:ring-[#10B981]/25";

async function UsersContent({ searchParams }: Props) {
  const state = parseAdminUsersState(await searchParams);
  let data: Awaited<ReturnType<typeof listAdminUsers>>;
  try { data = await listAdminUsers(state); } catch { return <StatePanel role="alert" tone="error" icon={<Users className="h-5 w-5" />} title="Users unavailable" description="The protected user overview could not be loaded." />; }
  return (
    <>
      <header><h1 className="text-section-heading font-heading text-[#FAFAFA]">User overview</h1><p className="mt-2 text-sm text-[#A1A1AA]">Account status and aggregate participation only. Authentication email and private profile fields are excluded.</p></header>
      <form method="get" className="grid gap-3 rounded-xl border border-[#27272A] bg-[#111113] p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
        <Input name="q" defaultValue={state.q} placeholder="Search display name" aria-label="Search users by display name" maxLength={80} />
        <select name="role" defaultValue={state.role} className={selectClass} aria-label="Filter by role"><option value="ALL">All roles</option><option value="USER">Users</option><option value="ADMIN">Admins</option></select>
        <select name="verified" defaultValue={state.verified} className={selectClass} aria-label="Filter by verification"><option value="ALL">All verification</option><option value="VERIFIED">Verified</option><option value="UNVERIFIED">Unverified</option></select>
        <button type="submit" className={buttonVariants({ variant: "accent", size: "sm" })}><Search className="h-3.5 w-3.5" /> Apply</button>
      </form>
      {data.users.length === 0 ? <StatePanel icon={<Users className="h-5 w-5" />} title="No users found" description="No accounts match the current search and filters." /> : (
        <div className="overflow-x-auto rounded-xl border border-[#27272A] bg-[#111113]"><table className="w-full min-w-[720px] text-left text-sm"><thead className="border-b border-[#27272A] bg-[#18181B]/70 text-[11px] uppercase tracking-wider text-[#71717A]"><tr><th className="px-4 py-3">Member</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Verification</th><th className="px-4 py-3">Participation</th><th className="px-4 py-3">Joined</th></tr></thead><tbody>{data.users.map((user) => <tr key={user.id} className="border-b border-[#27272A] last:border-0"><td className="px-4 py-3 font-medium text-[#FAFAFA]">{user.name}</td><td className="px-4 py-3"><Badge variant={user.role === "ADMIN" ? "warning" : "secondary"}>{user.role}</Badge></td><td className="px-4 py-3"><Badge variant={user.emailVerified ? "accent" : "outline"}>{user.emailVerified ? "Verified" : "Unverified"}</Badge></td><td className="px-4 py-3 text-xs text-[#A1A1AA]">{user.counts.listings} listings · {user.counts.claims} claims · {user.counts.reports} reports</td><td className="px-4 py-3 text-xs text-[#71717A]">{formatAdminDate(user.createdAt)}</td></tr>)}</tbody></table></div>
      )}
      <AdminPagination path="/admin/users" state={{ q: state.q, role: state.role, verified: state.verified }} pagination={data.pagination} />
    </>
  );
}
export default function UsersPage(props: Props) { return <Suspense fallback={<AdminPageSkeleton />}><UsersContent {...props} /></Suspense>; }

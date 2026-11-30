import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { AdminNavigation } from "@/components/admin/AdminNavigation";

export function AdminShell({ adminName, children }: { adminName: string | null | undefined; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-5 overflow-x-auto rounded-xl border border-[#27272A] bg-[#111113] p-1.5 lg:hidden"><AdminNavigation mobile /></div>
      <div className="grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)] lg:items-start">
        <aside className="sticky top-24 hidden rounded-2xl border border-[#27272A] bg-[#111113] p-4 surface-specular lg:block">
          <div className="mb-4 border-b border-[#27272A] pb-4">
            <div className="flex items-center gap-2 text-[#34D399]"><ShieldCheck className="h-4 w-4" aria-hidden="true" /><span className="font-mono text-[10px] uppercase tracking-widest">Server-verified admin</span></div>
            <p className="mt-2 truncate text-sm font-semibold text-[#FAFAFA]">{adminName?.trim() || "Khoj Administrator"}</p>
          </div>
          <AdminNavigation />
          <Link href="/dashboard" className="mt-5 inline-flex items-center gap-1.5 px-3 text-xs text-[#71717A] transition-colors hover:text-[#FAFAFA]"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />Back to workspace</Link>
        </aside>
        <section className="min-w-0 space-y-6">{children}</section>
      </div>
    </div>
  );
}

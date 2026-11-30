import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { buildAdminHref } from "@/lib/admin-ui";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function AdminPagination({ path, state, pagination }: { path: "/admin/users" | "/admin/listings" | "/admin/reports"; state: Record<string, string | number>; pagination: { page: number; totalPages: number; hasPreviousPage: boolean; hasNextPage: boolean } }) {
  if (pagination.totalPages <= 1) return null;
  return (
    <nav aria-label="Admin results pagination" className="flex items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#111113] p-3">
      <Link href={buildAdminHref(path, state, Math.max(1, pagination.page - 1))} aria-disabled={!pagination.hasPreviousPage} className={cn(buttonVariants({ variant: "outline", size: "sm" }), !pagination.hasPreviousPage && "pointer-events-none opacity-40")}><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Previous</Link>
      <span className="font-mono text-xs text-[#A1A1AA]">Page {pagination.page} of {pagination.totalPages}</span>
      <Link href={buildAdminHref(path, state, Math.min(pagination.totalPages, pagination.page + 1))} aria-disabled={!pagination.hasNextPage} className={cn(buttonVariants({ variant: "outline", size: "sm" }), !pagination.hasNextPage && "pointer-events-none opacity-40")}>Next <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
    </nav>
  );
}

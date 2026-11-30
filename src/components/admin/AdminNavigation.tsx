"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, FileWarning, ListChecks, Users } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/admin", label: "Overview", icon: BarChart3 },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/listings", label: "Listings", icon: ListChecks },
  { href: "/admin/reports", label: "Reports", icon: FileWarning },
] as const;

export function AdminNavigation({ mobile = false }: { mobile?: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label={mobile ? "Mobile admin navigation" : "Admin navigation"} className={mobile ? "flex min-w-max gap-1" : "space-y-1"}>
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const current = item.href === "/admin" ? pathname === item.href : pathname.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href} aria-current={current ? "page" : undefined} className={cn("inline-flex items-center gap-2 rounded-lg text-sm font-medium transition-colors", mobile ? "px-3 py-2" : "w-full px-3 py-2.5", current ? "border border-[#10B981]/30 bg-[#10B981]/12 text-[#34D399]" : "border border-transparent text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA]") }>
            <Icon className="h-4 w-4" aria-hidden="true" /><span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

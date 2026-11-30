import Link from "next/link";
import {
  Bell,
  Compass,
  LayoutDashboard,
  MessageSquare,
  Package,
  Plus,
  Shield,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface WorkspaceNavProps {
  active:
    | "overview"
    | "listings"
    | "lost-found"
    | "claims"
    | "contact-requests"
    | "notifications"
    | "profile"
    | "admin";
  isAdmin?: boolean;
  incomingPendingCount?: number;
}

export function WorkspaceNav({
  active,
  isAdmin = false,
  incomingPendingCount = 0,
}: WorkspaceNavProps) {
  const items = [
    {
      key: "overview" as const,
      href: "/dashboard",
      label: "Overview",
      icon: LayoutDashboard,
    },
    {
      key: "listings" as const,
      href: "/dashboard/listings",
      label: "My Listings",
      icon: Package,
    },
    {
      key: "lost-found" as const,
      href: "/dashboard/lost-found",
      label: "My Lost & Found",
      icon: Compass,
    },
    {
      key: "claims" as const,
      href: "/dashboard/claims",
      label: "Ownership Claims",
      icon: Shield,
    },
    {
      key: "contact-requests" as const,
      href: "/dashboard/contact-requests",
      label: "Contact Requests",
      icon: MessageSquare,
      count: incomingPendingCount,
    },
    {
      key: "notifications" as const,
      href: "/dashboard/notifications",
      label: "Notifications",
      icon: Bell,
    },
    {
      key: "profile" as const,
      href: "/profile",
      label: "Profile",
      icon: User,
    },
    ...(isAdmin
      ? [
          {
            key: "admin" as const,
            href: "/admin",
            label: "Admin",
            icon: Shield,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#111113] p-2">
      <nav
        aria-label="Workspace navigation"
        className="flex flex-wrap items-center gap-1"
      >
        {items.map((item) => {
          const Icon = item.icon;
          const isCurrent = active === item.key;
          return (
            <Link
              key={item.key}
              href={item.href}
              aria-current={isCurrent ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                isCurrent
                  ? "border border-[#10B981]/35 bg-[#10B981]/12 text-[#34D399]"
                  : "border border-transparent text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA]"
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{item.label}</span>
              {"count" in item && (item.count ?? 0) > 0 && (
                <span className="rounded-full border border-[#F59E0B]/30 bg-[#F59E0B]/12 px-1.5 font-mono text-[9px] text-[#FBBF24]">
                  {(item.count ?? 0) > 99 ? "99+" : item.count}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <Link
        href="/marketplace/create"
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FAFAFA] transition-colors hover:border-[#3F3F46] hover:text-[#34D399]"
      >
        <Plus className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
        <span>Sell Item</span>
      </Link>
    </div>
  );
}

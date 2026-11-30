import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  FileCheck2,
  Inbox,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  XCircle,
} from "lucide-react";
import type { NotificationActivityItemDTO } from "@/lib/notifications/registry";
import { describeNotificationActivity } from "@/lib/notifications-ui";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface NotificationFeedListProps {
  items: NotificationActivityItemDTO[];
  variant?: "compact" | "full";
  onItemSelect?: () => void;
}

function EventIcon({ type }: { type: NotificationActivityItemDTO["type"] }) {
  if (type === "LISTING_MODERATED") {
    return (
      <ShieldAlert className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />
    );
  }
  if (type === "REPORT_RESOLVED") {
    return (
      <FileCheck2 className="h-4 w-4 text-[#A1A1AA]" aria-hidden="true" />
    );
  }
  if (type === "LOST_FOUND_CLAIM_SUBMITTED") {
    return (
      <UserCheck className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />
    );
  }
  if (type === "LOST_FOUND_CLAIM_APPROVED") {
    return (
      <PackageCheck className="h-4 w-4 text-[#34D399]" aria-hidden="true" />
    );
  }
  if (type === "LOST_FOUND_CONTACT_SHARED") {
    return (
      <ShieldCheck className="h-4 w-4 text-[#34D399]" aria-hidden="true" />
    );
  }
  if (type === "LOST_FOUND_CLAIM_REJECTED") {
    return <XCircle className="h-4 w-4 text-[#FCA5A5]" aria-hidden="true" />;
  }
  if (type === "CONTACT_REQUEST_RECEIVED") {
    return <Inbox className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />;
  }
  if (type === "CONTACT_REQUEST_ACCEPTED") {
    return (
      <CheckCircle2 className="h-4 w-4 text-[#34D399]" aria-hidden="true" />
    );
  }
  if (type === "CONTACT_DISCLOSURE_REVOKED") {
    return <ShieldOff className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />;
  }
  return <XCircle className="h-4 w-4 text-[#FCA5A5]" aria-hidden="true" />;
}

function iconSurfaceClass(tone: "warning" | "accent" | "destructive" | "neutral") {
  if (tone === "accent") {
    return "border-[#10B981]/30 bg-[#10B981]/12";
  }
  if (tone === "warning") {
    return "border-[#F59E0B]/30 bg-[#F59E0B]/12";
  }
  if (tone === "destructive") {
    return "border-[#EF4444]/30 bg-[#EF4444]/12";
  }
  return "border-[#27272A] bg-[#18181B]";
}

function badgeVariantForTone(
  tone: "warning" | "accent" | "destructive" | "neutral"
): "warning" | "accent" | "destructive" | "outline" {
  return tone === "neutral" ? "outline" : tone;
}

export function NotificationFeedList({
  items,
  variant = "full",
  onItemSelect,
}: NotificationFeedListProps) {
  const isCompact = variant === "compact";

  return (
    <ul
      className={cn(isCompact ? "space-y-1" : "space-y-3")}
      aria-label="Recent account activity"
    >
      {items.map((item) => {
        const presented = describeNotificationActivity(item);
        return (
          <li key={item.id}>
            <Link
              href={item.href}
              onClick={onItemSelect}
              className={cn(
                "group flex items-start gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]",
                isCompact
                  ? "rounded-xl border border-transparent p-2.5 hover:border-[#27272A] hover:bg-[#18181B]"
                  : "rounded-2xl border border-[#27272A] bg-[#111113] p-4 sm:p-5 hover:border-[#3F3F46] hover:bg-[#141418] surface-specular"
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex shrink-0 items-center justify-center rounded-xl border",
                  isCompact ? "h-8 w-8" : "h-10 w-10",
                  iconSurfaceClass(presented.tone)
                )}
              >
                <EventIcon type={item.type} />
              </span>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p
                    className={cn(
                      "font-medium text-[#FAFAFA]",
                      isCompact ? "text-xs" : "text-sm font-semibold"
                    )}
                  >
                    {presented.title}
                  </p>
                  <Badge variant={badgeVariantForTone(presented.tone)}>
                    {presented.statusLabel}
                  </Badge>
                </div>

                <p
                  className={cn(
                    "text-[#A1A1AA]",
                    isCompact
                      ? "line-clamp-2 text-[11px] leading-relaxed"
                      : "text-sm leading-relaxed"
                  )}
                >
                  {presented.summary}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-[#71717A]"
                    title={item.occurredAt ?? "Timestamp unavailable"}
                  >
                    <Clock3 className="h-3 w-3" aria-hidden="true" />
                    <span>{presented.timestampLabel}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#34D399] transition-transform group-hover:translate-x-0.5">
                    <span>{presented.actionLabel}</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </span>
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

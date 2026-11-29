import Link from "next/link";
import { ArrowUpRight, CalendarDays, MapPin } from "lucide-react";
import {
  getCategoryLabel,
  getLostFoundStatusMeta,
  getLostFoundTypeMeta,
  type CloudinaryDeliveryPolicy,
  type LostFoundCardClientDTO,
} from "@/lib/lost-found-ui";
import { cn, formatDate } from "@/lib/utils";
import { MarketplaceImage } from "@/components/marketplace/MarketplaceImage";
import { Badge } from "@/components/ui/badge";

export interface LostFoundCardProps {
  post: LostFoundCardClientDTO;
  deliveryPolicy?: CloudinaryDeliveryPolicy;
}

export function LostFoundCard({ post, deliveryPolicy }: LostFoundCardProps) {
  const typeMeta = getLostFoundTypeMeta(post.type);
  const statusMeta = getLostFoundStatusMeta(post.status);
  const primaryImageUrl = post.images[0]?.imageUrl ?? null;
  const isResolved = post.status === "RESOLVED";

  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-[#111113] transition-all duration-200 surface-specular",
        isResolved
          ? "border-[#27272A]/80 opacity-90 hover:border-[#3F3F46]"
          : post.type === "LOST"
            ? "border-[#27272A] hover:border-[#F59E0B]/45 hover:-translate-y-0.5"
            : "border-[#27272A] hover:border-[#10B981]/45 hover:-translate-y-0.5"
      )}
    >
      <Link
        href={`/lost-found/${post.id}`}
        className="flex flex-1 flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]"
      >
        <div className="relative aspect-4/3 w-full overflow-hidden border-b border-[#27272A] bg-[#141417]">
          <MarketplaceImage
            src={primaryImageUrl}
            alt={`Photo of ${post.title}`}
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
            placeholderLabel="No photo provided"
            deliveryPolicy={deliveryPolicy}
            className="transition-transform duration-300 group-hover:scale-[1.03]"
          />

          <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
            <Badge variant={typeMeta.badgeVariant}>{typeMeta.shortLabel}</Badge>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
          </div>
        </div>

        <div className="flex flex-1 flex-col justify-between gap-3 p-4">
          <div className="space-y-2">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              {getCategoryLabel(post.category)}
            </p>
            <h2 className="line-clamp-2 font-heading text-base font-semibold text-[#FAFAFA] transition-colors group-hover:text-white">
              {post.title}
            </h2>
          </div>

          <div className="space-y-2.5 border-t border-[#27272A] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[#71717A]" aria-hidden="true" />
                <span className="truncate">{post.location}</span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-[#71717A]">
                <CalendarDays className="h-3 w-3" aria-hidden="true" />
                <span>{formatDate(post.createdAt)}</span>
              </span>
            </div>

            <div className="flex items-center justify-between text-xs font-medium">
              <span className={typeMeta.accentText}>View details</span>
              <ArrowUpRight
                className={cn(
                  "h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5",
                  typeMeta.accentText
                )}
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </Link>
    </article>
  );
}

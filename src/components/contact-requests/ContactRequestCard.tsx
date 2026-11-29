import Link from "next/link";
import {
  CalendarDays,
  MapPin,
  MessageSquare,
  UserRound,
} from "lucide-react";
import type { ContactRequestDTO } from "@/lib/services/contact-requests";
import {
  canDecideContactRequest,
  contactRequestStatusLabel,
} from "@/lib/contact-request-dashboard";
import { formatMarketplacePrice } from "@/lib/marketplace-ui";
import type { CloudinaryDeliveryPolicy } from "@/lib/marketplace-ui";
import { computeUserInitials } from "@/lib/auth-ui";
import { ContactDisclosurePanel } from "@/components/contact-requests/ContactDisclosurePanel";
import { ContactRequestDecisionActions } from "@/components/contact-requests/ContactRequestDecisionActions";
import { MarketplaceImage } from "@/components/marketplace/MarketplaceImage";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ContactRequestCardProps {
  request: ContactRequestDTO;
  tab: "incoming" | "sent";
  deliveryPolicy: CloudinaryDeliveryPolicy;
}

function formatRequestDate(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function statusVariant(status: ContactRequestDTO["status"]) {
  if (status === "PENDING") return "warning" as const;
  if (status === "ACCEPTED") return "accent" as const;
  return "destructive" as const;
}

function availabilityLabel(status: ContactRequestDTO["listing"]["status"]) {
  if (status === "ACTIVE") return "Available";
  if (status === "SOLD") return "Sold";
  if (status === "REMOVED") return "Removed";
  return "Unavailable";
}

export function ContactRequestCard({
  request,
  tab,
  deliveryPolicy,
}: ContactRequestCardProps) {
  const person = tab === "incoming" ? request.requester : request.seller;
  const personLabel = tab === "incoming" ? "Buyer" : "Seller";
  const displayName = person.name?.trim() || `${personLabel} on Khoj`;
  const initials = computeUserInitials(person.name, "member@khoj.local");
  const decisionEligible = canDecideContactRequest(
    request.status,
    request.listing.status
  );
  const canAccept = request.listing.status === "ACTIVE";

  return (
    <article className="overflow-hidden rounded-2xl border border-[#27272A] bg-[#111113] surface-specular">
      <div className="grid gap-0 sm:grid-cols-[150px_minmax(0,1fr)]">
        <div className="relative aspect-[4/3] border-b border-[#27272A] sm:aspect-auto sm:min-h-52 sm:border-b-0 sm:border-r">
          <MarketplaceImage
            src={request.listing.primaryImageUrl}
            alt={`Photo of ${request.listing.title}`}
            sizes="(max-width: 640px) 100vw, 150px"
            placeholderLabel="Listing photo unavailable"
            deliveryPolicy={deliveryPolicy}
          />
        </div>

        <div className="min-w-0 p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={statusVariant(request.status)}>
                  {contactRequestStatusLabel(request.status)}
                </Badge>
                <Badge
                  variant={
                    request.listing.status === "ACTIVE"
                      ? "accent"
                      : request.listing.status === "SOLD"
                        ? "warning"
                        : "secondary"
                  }
                >
                  {availabilityLabel(request.listing.status)}
                </Badge>
              </div>

              <div>
                <h2 className="truncate font-heading text-base font-semibold text-[#FAFAFA]">
                  {request.listing.title}
                </h2>
                <p className="price-tabular mt-1 text-lg font-semibold text-[#FAFAFA]">
                  {formatMarketplacePrice(request.listing.price)}
                </p>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-[#A1A1AA]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-[#27272A] bg-[#1C1C20] font-mono text-[9px] font-semibold text-[#34D399]">
                    {initials}
                  </span>
                  <span>
                    {personLabel}: <strong className="font-medium text-[#FAFAFA]">{displayName}</strong>
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                  Requested {formatRequestDate(request.createdAt)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  {request.listing.location}
                </span>
              </div>

              {request.status !== "PENDING" && (
                <ContactDisclosurePanel
                  key={`${request.id}:${request.contactDisclosure.status}:${request.listing.status}`}
                  requestId={request.id}
                  status={request.contactDisclosure.status}
                  channel={request.contactDisclosure.channel}
                  consentedAt={request.contactDisclosure.consentedAt?.toISOString() ?? null}
                  viewerRole={tab === "incoming" ? "SELLER" : "BUYER"}
                  listingStatus={request.listing.status}
                  message={request.contactDisclosure.message}
                />
              )}
            </div>

            <div className="flex shrink-0 flex-col items-start gap-3 lg:items-end">
              {request.listing.status !== "REMOVED" && (
                <Link
                  href={`/marketplace/${encodeURIComponent(request.listing.id)}`}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "inline-flex items-center gap-1.5"
                  )}
                >
                  <MessageSquare aria-hidden="true" />
                  View Listing
                </Link>
              )}

              {tab === "incoming" && request.status === "PENDING" &&
                request.listing.status !== "REMOVED" && (
                  <ContactRequestDecisionActions
                    requestId={request.id}
                    listingTitle={request.listing.title}
                    buyerName={displayName}
                    canAccept={canAccept && decisionEligible}
                  />
                )}

              {request.listing.status === "REMOVED" && (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#71717A]">
                  <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
                  Listing unavailable
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

import type {
  ClaimStatus,
  ContactStatus,
  ListingStatus,
  ReportStatus,
} from "@prisma/client";

export const NOTIFICATION_DOMAINS = [
  "MARKETPLACE_CONTACT",
  "LOST_AND_FOUND",
  "MODERATION",
] as const;

export type NotificationDomain = (typeof NOTIFICATION_DOMAINS)[number];

export const IMPLEMENTED_NOTIFICATION_TYPES = [
  "CONTACT_REQUEST_RECEIVED",
  "CONTACT_REQUEST_ACCEPTED",
  "CONTACT_REQUEST_DECLINED",
  "CONTACT_DISCLOSURE_REVOKED",
  "LOST_FOUND_CLAIM_SUBMITTED",
  "LOST_FOUND_CLAIM_APPROVED",
  "LOST_FOUND_CLAIM_REJECTED",
  "LOST_FOUND_CONTACT_SHARED",
  "LISTING_MODERATED",
  "REPORT_RESOLVED",
] as const;

export type ImplementedNotificationType =
  (typeof IMPLEMENTED_NOTIFICATION_TYPES)[number];

/**
 * Reserved notification types not yet emitted because distinct source
 * timestamps / causes are not modeled in the schema.
 */
export const RESERVED_NOTIFICATION_TYPES = [
  "LOST_FOUND_CONTACT_REVOKED",
  "LOST_FOUND_ITEM_RESOLVED",
] as const;

export type ReservedNotificationType =
  (typeof RESERVED_NOTIFICATION_TYPES)[number];

export type NotificationEventType =
  | ImplementedNotificationType
  | ReservedNotificationType;

export interface NotificationDescriptor {
  domain: NotificationDomain;
  label: string;
  tone: "warning" | "accent" | "destructive" | "neutral";
  implemented: boolean;
}

export const NOTIFICATION_TYPE_REGISTRY: Record<
  NotificationEventType,
  NotificationDescriptor
> = {
  CONTACT_REQUEST_RECEIVED: {
    domain: "MARKETPLACE_CONTACT",
    label: "Incoming contact request",
    tone: "warning",
    implemented: true,
  },
  CONTACT_REQUEST_ACCEPTED: {
    domain: "MARKETPLACE_CONTACT",
    label: "Contact request accepted",
    tone: "accent",
    implemented: true,
  },
  CONTACT_REQUEST_DECLINED: {
    domain: "MARKETPLACE_CONTACT",
    label: "Contact request declined",
    tone: "destructive",
    implemented: true,
  },
  CONTACT_DISCLOSURE_REVOKED: {
    domain: "MARKETPLACE_CONTACT",
    label: "Contact sharing revoked",
    tone: "warning",
    implemented: true,
  },
  LOST_FOUND_CLAIM_SUBMITTED: {
    domain: "LOST_AND_FOUND",
    label: "Claim submitted",
    tone: "warning",
    implemented: true,
  },
  LOST_FOUND_CLAIM_APPROVED: {
    domain: "LOST_AND_FOUND",
    label: "Claim approved",
    tone: "accent",
    implemented: true,
  },
  LOST_FOUND_CLAIM_REJECTED: {
    domain: "LOST_AND_FOUND",
    label: "Claim declined",
    tone: "destructive",
    implemented: true,
  },
  LOST_FOUND_CONTACT_SHARED: {
    domain: "LOST_AND_FOUND",
    label: "Recovery contact shared",
    tone: "accent",
    implemented: true,
  },
  LOST_FOUND_CONTACT_REVOKED: {
    domain: "LOST_AND_FOUND",
    label: "Recovery contact unavailable",
    tone: "warning",
    implemented: false,
  },
  LOST_FOUND_ITEM_RESOLVED: {
    domain: "LOST_AND_FOUND",
    label: "Found item resolved",
    tone: "neutral",
    implemented: false,
  },
  LISTING_MODERATED: {
    domain: "MODERATION",
    label: "Listing moderation update",
    tone: "warning",
    implemented: true,
  },
  REPORT_RESOLVED: {
    domain: "MODERATION",
    label: "Report resolution",
    tone: "neutral",
    implemented: true,
  },
};

export function isImplementedNotificationType(
  type: NotificationEventType
): type is ImplementedNotificationType {
  return NOTIFICATION_TYPE_REGISTRY[type].implemented;
}

export interface NotificationActivityItemDTO {
  id: string;
  type: ImplementedNotificationType;
  domain: NotificationDomain;
  requestId: string | null;
  claimId: string | null;
  listingId: string;
  listingTitle: string;
  listingStatus: ListingStatus;
  viewerRole: "BUYER" | "SELLER" | "CLAIMANT" | "FINDER" | "OWNER" | "REPORTER";
  actorName: string | null;
  requestStatus: ContactStatus | null;
  claimStatus: ClaimStatus | null;
  reportStatus?: ReportStatus | null;
  requiresAction: boolean;
  hasActiveDisclosure: boolean;
  occurredAt: string | null;
  href: string;
}

export interface NotificationPaginationDTO {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface NotificationsFeedResponseDTO {
  feedMode: "DERIVED_ACTIVITY";
  notifications: NotificationActivityItemDTO[];
  pendingIncomingCount: number;
  pendingActions: {
    marketplaceContactRequests: number;
    ownershipClaims: number;
    total: number;
  };
  counts: {
    incomingPending: number;
    incomingTotal: number;
    outgoingPending: number;
    outgoingAccepted: number;
    outgoingTotal: number;
    total: number;
    incomingClaimsPending: number;
    incomingClaimsTotal: number;
    outgoingClaimsTotal: number;
  };
  pagination: NotificationPaginationDTO;
}

import { z } from "zod";
import { listingIdSchema } from "@/lib/validators/listing";

// ---------------------------------------------------------------------------
// Moderation & Reporting Constants (strictly aligned with Prisma schema)
// ---------------------------------------------------------------------------

export const REPORT_REASONS = [
  "SCAM_OR_FRAUD",
  "PROHIBITED_ITEM",
  "SPAM_OR_DUPLICATE",
  "MISLEADING_INFO",
  "HARASSMENT_OR_ABUSE",
  "PERSONAL_INFO_EXPOSURE",
  "OTHER",
] as const;

export type ReportReasonValue = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_LABELS: Record<ReportReasonValue, string> = {
  SCAM_OR_FRAUD: "Scam, fraud, or fake listing",
  PROHIBITED_ITEM: "Prohibited or unsafe item",
  SPAM_OR_DUPLICATE: "Spam or duplicate post",
  MISLEADING_INFO: "Misleading price, condition, or details",
  HARASSMENT_OR_ABUSE: "Harassment, hate, or abusive content",
  PERSONAL_INFO_EXPOSURE: "Exposes private contact or personal info",
  OTHER: "Other policy concern",
};

export const MODERATION_ACTION_TYPES = [
  "DISMISS_REPORT",
  "RESOLVE_REPORT",
  "REMOVE_LISTING",
] as const;

export type ModerationActionTypeValue = (typeof MODERATION_ACTION_TYPES)[number];

export const MODERATION_ACTION_LABELS: Record<ModerationActionTypeValue, string> =
  {
    DISMISS_REPORT: "Report dismissed",
    RESOLVE_REPORT: "Report reviewed (listing kept)",
    REMOVE_LISTING: "Listing removed",
  };

export const MIN_REPORT_OTHER_DESCRIPTION_LENGTH = 10;
export const MAX_REPORT_DESCRIPTION_LENGTH = 1000;
export const MIN_MODERATION_REASON_LENGTH = 10;
export const MAX_MODERATION_REASON_LENGTH = 500;
export const MAX_REPORT_JSON_BYTES = 16 * 1024; // 16 KiB cap

export const ADMIN_MODERATION_PAGE_SIZE = 20;
export const ADMIN_MODERATION_MAX_PAGE_SIZE = 50;
export const ADMIN_MODERATION_MAX_PAGE = 10_000;

const UNSAFE_MODERATION_CONTROL_CHARS_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// ---------------------------------------------------------------------------
// Field & Payload Schemas (.strict() prevents mass assignment)
// ---------------------------------------------------------------------------

export const reportIdSchema = z
  .string({ error: "Report ID is required." })
  .trim()
  .min(8, "Invalid report identifier.")
  .max(64, "Invalid report identifier.")
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid report identifier.");

export const reportReasonSchema = z.enum(REPORT_REASONS, {
  error: "Select a valid report reason.",
});

export const reportDescriptionSchema = z
  .string({ error: "Report description must be a string." })
  .refine(
    (value) => !UNSAFE_MODERATION_CONTROL_CHARS_RE.test(value),
    "Report description contains invalid control characters."
  )
  .transform((value) => {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  })
  .refine(
    (value) => value === null || value.length <= MAX_REPORT_DESCRIPTION_LENGTH,
    `Report description must be ${MAX_REPORT_DESCRIPTION_LENGTH} characters or fewer.`
  );

export const createReportSchema = z
  .object({
    listingId: listingIdSchema,
    reason: reportReasonSchema,
    description: reportDescriptionSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.reason === "OTHER") {
      if (
        !data.description ||
        data.description.length < MIN_REPORT_OTHER_DESCRIPTION_LENGTH
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["description"],
          message: `Please provide at least ${MIN_REPORT_OTHER_DESCRIPTION_LENGTH} characters describing the issue when selecting Other.`,
        });
      }
    }
  });

export type CreateReportInput = z.infer<typeof createReportSchema>;

export const moderationReasonSchema = z
  .string({ error: "Moderation reason is required." })
  .refine(
    (value) => !UNSAFE_MODERATION_CONTROL_CHARS_RE.test(value),
    "Moderation reason contains invalid control characters."
  )
  .transform((value) => value.trim())
  .refine(
    (value) => value.length >= MIN_MODERATION_REASON_LENGTH,
    `Moderation reason must be at least ${MIN_MODERATION_REASON_LENGTH} characters.`
  )
  .refine(
    (value) => value.length <= MAX_MODERATION_REASON_LENGTH,
    `Moderation reason must be ${MAX_MODERATION_REASON_LENGTH} characters or fewer.`
  );

export const decideAdminReportSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("DISMISS"),
      reason: moderationReasonSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("RESOLVE_NO_REMOVAL"),
      reason: moderationReasonSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("REMOVE_LISTING"),
      reason: moderationReasonSchema,
      confirmRemoval: z.literal(true, {
        error: "Explicit confirmation is required before removing a listing.",
      }),
    })
    .strict(),
]);

export type DecideAdminReportInput = z.infer<typeof decideAdminReportSchema>;

export const adminRemoveListingSchema = z
  .object({
    reason: moderationReasonSchema,
    confirmRemoval: z.literal(true, {
      error: "Explicit confirmation is required before removing a listing.",
    }),
  })
  .strict();

export type AdminRemoveListingInput = z.infer<typeof adminRemoveListingSchema>;

export const adminModerationActionsQuerySchema = z
  .object({
    listingId: listingIdSchema.optional(),
    reportId: reportIdSchema.optional(),
    actorId: listingIdSchema.optional(),
    actionType: z
      .enum(["ALL", ...MODERATION_ACTION_TYPES])
      .default("ALL"),
    q: z.string().trim().max(80).default(""),
    page: z
      .number()
      .int()
      .min(1)
      .max(ADMIN_MODERATION_MAX_PAGE)
      .default(1),
    limit: z
      .number()
      .int()
      .min(1)
      .max(ADMIN_MODERATION_MAX_PAGE_SIZE)
      .default(ADMIN_MODERATION_PAGE_SIZE),
  })
  .strict();

export type AdminModerationActionsQuery = z.infer<
  typeof adminModerationActionsQuerySchema
>;

/**
 * Matches free-text admin search terms against canonical `ReportReason` enum
 * values and their human-readable labels so PostgreSQL enum columns can be
 * searched cleanly without invalid `ILIKE` queries.
 */
export function matchReportReasonsForSearch(query: string): ReportReasonValue[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  return REPORT_REASONS.filter((reason) => {
    const label = REPORT_REASON_LABELS[reason].toLowerCase();
    const enumText = reason.toLowerCase().replace(/_/g, " ");
    return (
      reason.toLowerCase().includes(normalized) ||
      enumText.includes(normalized) ||
      label.includes(normalized)
    );
  });
}

export function getReportReasonLabel(reason: string): string {
  if ((REPORT_REASONS as readonly string[]).includes(reason)) {
    return REPORT_REASON_LABELS[reason as ReportReasonValue];
  }
  return reason;
}

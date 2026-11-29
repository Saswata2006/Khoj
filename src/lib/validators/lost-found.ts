import { z } from "zod";
import {
  listingCategorySchema,
  listingConditionSchema,
  listingDescriptionSchema,
  listingIdSchema,
  listingLocationSchema,
  listingTitleSchema,
  makeBoundedIntQuerySchema,
  MAX_LOCATION_FILTER_LENGTH,
  MAX_SEARCH_QUERY_LENGTH,
} from "@/lib/validators/listing";

// ---------------------------------------------------------------------------
// Lost & Found Enums & Constants (strictly aligned with Prisma schema)
// ---------------------------------------------------------------------------

export const LOST_FOUND_TYPES = ["LOST", "FOUND"] as const;
export const LOST_FOUND_PUBLIC_STATUSES = ["ACTIVE", "RESOLVED"] as const;
export const LOST_FOUND_STATUSES = ["ACTIVE", "RESOLVED", "REMOVED"] as const;
export const LOST_FOUND_SORT_OPTIONS = ["newest", "oldest"] as const;

export const DEFAULT_LOST_FOUND_PAGE = 1;
export const DEFAULT_LOST_FOUND_LIMIT = 12;
export const MAX_LOST_FOUND_LIMIT = 50;
export const MAX_LOST_FOUND_PAGE = 1000;

export { listingIdSchema as lostFoundIdSchema };

export const lostFoundTypeSchema = z.enum(LOST_FOUND_TYPES, {
  error: "Listing type must be LOST or FOUND.",
});

export const lostFoundPublicStatusSchema = z.enum(LOST_FOUND_PUBLIC_STATUSES, {
  error: "Status filter must be ACTIVE or RESOLVED.",
});

export const lostFoundStatusSchema = z.enum(LOST_FOUND_STATUSES, {
  error: "Invalid Lost & Found status.",
});

/**
 * Lost & Found listings must not carry a marketplace price. Rejects any
 * non-null client-supplied value (including 0 or strings) with HTTP 400.
 */
const nullPriceGuardSchema = z
  .null({ error: "Lost & Found posts cannot specify a price." })
  .optional();

// ---------------------------------------------------------------------------
// Request Payload Schemas (.strict() prevents mass assignment & proof leaks)
// ---------------------------------------------------------------------------

/**
 * Post creation payload schema.
 * Public descriptions must avoid sensitive identifying numbers or ownership
 * proof needed in Phase C claims; private contact fields and `Claim.proof`
 * fields are intentionally absent and rejected by `.strict()`.
 */
export const createLostFoundPostSchema = z
  .object({
    type: lostFoundTypeSchema,
    title: listingTitleSchema,
    description: listingDescriptionSchema,
    category: listingCategorySchema,
    condition: listingConditionSchema.nullable().optional(),
    location: listingLocationSchema,
    price: nullPriceGuardSchema,
  })
  .strict();

/**
 * Post update payload schema.
 * `type`, `userId`, `price` (non-null), `SOLD`, and claim/contact fields are
 * strictly disallowed by `.strict()`.
 */
export const updateLostFoundPostSchema = z
  .object({
    title: listingTitleSchema.optional(),
    description: listingDescriptionSchema.optional(),
    category: listingCategorySchema.optional(),
    condition: listingConditionSchema.nullable().optional(),
    location: listingLocationSchema.optional(),
    status: z
      .enum(["RESOLVED"], {
        error:
          "Lost & Found posts can only transition to RESOLVED; use DELETE to remove.",
      })
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided to update.",
  });

export const resolveLostFoundStatusSchema = z
  .object({
    status: z.literal("RESOLVED", {
      error: "Resolved Lost & Found status must be RESOLVED.",
    }),
  })
  .strict();

// ---------------------------------------------------------------------------
// Query Parameter Validation
// ---------------------------------------------------------------------------

const HAS_CONTROL_CHARS_RE = /[\x00-\x1F\x7F]/;

function makeOptionalNormalizedTextFilterSchema(
  label: string,
  maxLength: number
) {
  return z
    .string({ error: `${label} must be a text string.` })
    .max(500, `${label} must be ${maxLength} characters or fewer.`)
    .refine((val) => !HAS_CONTROL_CHARS_RE.test(val), {
      message: `${label} contains unsupported control characters.`,
    })
    .transform((val) => val.trim().replace(/\s+/g, " "))
    .refine((val) => val.length <= maxLength, {
      message: `${label} must be ${maxLength} characters or fewer.`,
    })
    .transform((val) => (val.length > 0 ? val : undefined))
    .optional();
}

export const listLostFoundQuerySchema = z
  .object({
    q: makeOptionalNormalizedTextFilterSchema(
      "Search query",
      MAX_SEARCH_QUERY_LENGTH
    ),
    type: lostFoundTypeSchema.optional(),
    category: listingCategorySchema.optional(),
    location: makeOptionalNormalizedTextFilterSchema(
      "Location filter",
      MAX_LOCATION_FILTER_LENGTH
    ),
    status: lostFoundPublicStatusSchema.optional(),
    sort: z
      .enum(LOST_FOUND_SORT_OPTIONS, {
        error: "Unsupported sort option.",
      })
      .default("newest"),
    page: makeBoundedIntQuerySchema(
      "Page",
      1,
      MAX_LOST_FOUND_PAGE,
      DEFAULT_LOST_FOUND_PAGE
    ),
    limit: makeBoundedIntQuerySchema(
      "Limit",
      1,
      MAX_LOST_FOUND_LIMIT,
      DEFAULT_LOST_FOUND_LIMIT
    ),
  })
  .strict();

export const myLostFoundQuerySchema = z
  .object({
    type: lostFoundTypeSchema.optional(),
    status: lostFoundStatusSchema.optional(),
    page: makeBoundedIntQuerySchema(
      "Page",
      1,
      MAX_LOST_FOUND_PAGE,
      DEFAULT_LOST_FOUND_PAGE
    ),
    limit: makeBoundedIntQuerySchema(
      "Limit",
      1,
      MAX_LOST_FOUND_LIMIT,
      DEFAULT_LOST_FOUND_LIMIT
    ),
  })
  .strict();

export type LostFoundTypeValue = (typeof LOST_FOUND_TYPES)[number];
export type LostFoundStatusValue = (typeof LOST_FOUND_STATUSES)[number];
export type CreateLostFoundPostInput = z.infer<typeof createLostFoundPostSchema>;
export type UpdateLostFoundPostInput = z.infer<typeof updateLostFoundPostSchema>;
export type ListLostFoundQuery = z.infer<typeof listLostFoundQuerySchema>;
export type MyLostFoundQuery = z.infer<typeof myLostFoundQuerySchema>;

import { z } from "zod";
import { makeBoundedIntQuerySchema } from "@/lib/validators/listing";

// ---------------------------------------------------------------------------
// Contact Request Constants (aligned strictly with Prisma ContactStatus)
// ---------------------------------------------------------------------------

export const CONTACT_REQUEST_STATUSES = [
  "PENDING",
  "ACCEPTED",
  "REJECTED",
] as const;

export const CONTACT_REQUEST_DECISION_STATUSES = [
  "ACCEPTED",
  "REJECTED",
] as const;

export const CONTACT_CHANNELS = ["PHONE", "WHATSAPP", "EMAIL"] as const;

export const DEFAULT_CONTACT_REQUEST_PAGE = 1;
export const DEFAULT_CONTACT_REQUEST_LIMIT = 12;
export const MAX_CONTACT_REQUEST_LIMIT = 50;

// ---------------------------------------------------------------------------
// Field & Payload Schemas (.strict() prevents mass assignment / unsupported fields)
// ---------------------------------------------------------------------------

export const contactRequestIdSchema = z
  .string({ error: "Contact request ID is required." })
  .trim()
  .min(8, "Invalid contact request identifier.")
  .max(64, "Invalid contact request identifier.")
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid contact request identifier.");

/**
 * ContactRequest creation currently has no client-supplied database fields:
 * `listingId` comes from the route path and `requesterId` from the session.
 * Rejecting any unexpected keys (including `status`, `requesterId`, `sellerId`,
 * or unsupported `message` until migrated) blocks mass-assignment safely.
 */
export const createContactRequestSchema = z.object({}).strict();

const e164ContactValueSchema = z
  .string({ error: "Contact value is required." })
  .trim()
  .regex(
    /^\+[1-9]\d{7,14}$/,
    "Phone and WhatsApp contacts must use canonical E.164 format."
  );

const emailContactValueSchema = z
  .string({ error: "Contact value is required." })
  .trim()
  .max(254, "Contact email must be at most 254 characters.")
  .refine(
    (value) => !/[\u0000-\u001F\u007F]/.test(value),
    "Contact email contains invalid control characters."
  )
  .pipe(z.email("Enter a valid contact email address."));

const contactDisclosureInputSchema = z.discriminatedUnion("channel", [
  z
    .object({
      channel: z.literal("PHONE"),
      value: e164ContactValueSchema,
      consent: z.literal(true, {
        error: "Explicit consent is required to share contact information.",
      }),
    })
    .strict(),
  z
    .object({
      channel: z.literal("WHATSAPP"),
      value: e164ContactValueSchema,
      consent: z.literal(true, {
        error: "Explicit consent is required to share contact information.",
      }),
    })
    .strict(),
  z
    .object({
      channel: z.literal("EMAIL"),
      value: emailContactValueSchema,
      consent: z.literal(true, {
        error: "Explicit consent is required to share contact information.",
      }),
    })
    .strict(),
]);

export const decideContactRequestSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("ACCEPTED"),
      disclosure: contactDisclosureInputSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal("REJECTED"),
    })
    .strict(),
]);

export const listContactRequestsQuerySchema = z
  .object({
    status: z
      .enum(CONTACT_REQUEST_STATUSES, {
        error: "Invalid contact request status.",
      })
      .optional(),
    page: makeBoundedIntQuerySchema(
      "Page",
      1,
      1000,
      DEFAULT_CONTACT_REQUEST_PAGE
    ),
    limit: makeBoundedIntQuerySchema(
      "Limit",
      1,
      MAX_CONTACT_REQUEST_LIMIT,
      DEFAULT_CONTACT_REQUEST_LIMIT
    ),
  })
  .strict();

export type ContactRequestStatusValue =
  (typeof CONTACT_REQUEST_STATUSES)[number];
export type ContactRequestDecisionInput = z.infer<
  typeof decideContactRequestSchema
>;
export type ContactDisclosureInput = z.infer<
  typeof contactDisclosureInputSchema
>;
export type ListContactRequestsQuery = z.infer<
  typeof listContactRequestsQuerySchema
>;

import { z } from "zod";
import { makeBoundedIntQuerySchema } from "@/lib/validators/listing";

// ---------------------------------------------------------------------------
// Ownership Claim Constants (strictly aligned with Prisma ClaimStatus)
// ---------------------------------------------------------------------------

export const CLAIM_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export const CLAIM_DECISION_STATUSES = ["APPROVED", "REJECTED"] as const;

export const MIN_CLAIM_PROOF_LENGTH = 20;
export const MAX_CLAIM_PROOF_LENGTH = 2000;

export const DEFAULT_CLAIM_PAGE = 1;
export const DEFAULT_CLAIM_LIMIT = 12;
export const MAX_CLAIM_LIMIT = 50;
export const MAX_CLAIM_PAGE = 1000;
export const CLAIM_CONTACT_CHANNELS = ["PHONE", "WHATSAPP", "EMAIL"] as const;

// ---------------------------------------------------------------------------
// Field & Payload Schemas (.strict() prevents mass assignment)
// ---------------------------------------------------------------------------

export const claimIdSchema = z
  .string({ error: "Claim ID is required." })
  .trim()
  .min(8, "Invalid claim identifier.")
  .max(64, "Invalid claim identifier.")
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid claim identifier.");

const UNSAFE_PROOF_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/**
 * Validates private ownership evidence submitted by a claimant (`20–2000` chars).
 * Users must NEVER include passwords, OTPs, government IDs, financial data,
 * or unrelated sensitive secrets.
 */
export const claimProofSchema = z
  .string({ error: "Ownership evidence is required." })
  .refine(
    (val) => !UNSAFE_PROOF_CONTROL_CHARS_RE.test(val),
    "Ownership evidence contains invalid control characters."
  )
  .transform((val) => val.trim())
  .refine(
    (val) => val.length >= MIN_CLAIM_PROOF_LENGTH,
    `Ownership evidence must be at least ${MIN_CLAIM_PROOF_LENGTH} characters.`
  )
  .refine(
    (val) => val.length <= MAX_CLAIM_PROOF_LENGTH,
    `Ownership evidence must be ${MAX_CLAIM_PROOF_LENGTH} characters or fewer.`
  );

export const createClaimSchema = z
  .object({
    proof: claimProofSchema,
  })
  .strict();

export const decideClaimSchema = z
  .object({
    status: z.enum(CLAIM_DECISION_STATUSES, {
      error: "Claim decision must be APPROVED or REJECTED.",
    }),
  })
  .strict();

const e164ClaimContactSchema = z
  .string({ error: "Contact value is required." })
  .trim()
  .regex(
    /^\+[1-9]\d{7,14}$/,
    "Phone and WhatsApp contacts must use canonical E.164 format.",
  );

const emailClaimContactSchema = z
  .string({ error: "Contact value is required." })
  .trim()
  .max(254, "Contact email must be at most 254 characters.")
  .refine(
    (value) => !/[\u0000-\u001F\u007F]/.test(value),
    "Contact email contains invalid control characters.",
  )
  .pipe(z.email("Enter a valid contact email address."));

export const createClaimDisclosureSchema = z.discriminatedUnion("channel", [
  z
    .object({
      channel: z.literal("PHONE"),
      value: e164ClaimContactSchema,
      consent: z.literal(true, {
        error: "Explicit consent is required to share contact information.",
      }),
    })
    .strict(),
  z
    .object({
      channel: z.literal("WHATSAPP"),
      value: e164ClaimContactSchema,
      consent: z.literal(true, {
        error: "Explicit consent is required to share contact information.",
      }),
    })
    .strict(),
  z
    .object({
      channel: z.literal("EMAIL"),
      value: emailClaimContactSchema,
      consent: z.literal(true, {
        error: "Explicit consent is required to share contact information.",
      }),
    })
    .strict(),
]);

export const listClaimsQuerySchema = z
  .object({
    status: z
      .enum(CLAIM_STATUSES, {
        error: "Invalid claim status filter.",
      })
      .optional(),
    page: makeBoundedIntQuerySchema(
      "Page",
      1,
      MAX_CLAIM_PAGE,
      DEFAULT_CLAIM_PAGE
    ),
    limit: makeBoundedIntQuerySchema(
      "Limit",
      1,
      MAX_CLAIM_LIMIT,
      DEFAULT_CLAIM_LIMIT
    ),
  })
  .strict();

export type ClaimStatusValue = (typeof CLAIM_STATUSES)[number];
export type ClaimDecisionStatusValue = (typeof CLAIM_DECISION_STATUSES)[number];
export type CreateClaimInput = z.infer<typeof createClaimSchema>;
export type DecideClaimInput = z.infer<typeof decideClaimSchema>;
export type CreateClaimDisclosureInput = z.infer<
  typeof createClaimDisclosureSchema
>;
export type ListClaimsQuery = z.infer<typeof listClaimsQuerySchema>;

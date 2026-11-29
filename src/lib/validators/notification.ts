import { z } from "zod";
import { makeBoundedIntQuerySchema } from "@/lib/validators/listing";

export const NOTIFICATION_CATEGORIES = [
  "ALL",
  "CONTACT_REQUESTS",
  "LOST_AND_FOUND",
  "MODERATION",
] as const;

export type NotificationCategoryFilter =
  (typeof NOTIFICATION_CATEGORIES)[number];

export const DEFAULT_NOTIFICATIONS_PAGE = 1;
export const DEFAULT_NOTIFICATIONS_LIMIT = 20;
export const BELL_NOTIFICATIONS_LIMIT = 8;
export const MAX_NOTIFICATIONS_LIMIT = 50;
export const MAX_NOTIFICATIONS_PAGE = 1000;

export const listNotificationsQuerySchema = z
  .object({
    category: z
      .enum(NOTIFICATION_CATEGORIES, {
        error: "Invalid notification category filter.",
      })
      .optional(),
    page: makeBoundedIntQuerySchema(
      "Page",
      1,
      MAX_NOTIFICATIONS_PAGE,
      DEFAULT_NOTIFICATIONS_PAGE
    ),
    limit: makeBoundedIntQuerySchema(
      "Limit",
      1,
      MAX_NOTIFICATIONS_LIMIT,
      DEFAULT_NOTIFICATIONS_LIMIT
    ),
  })
  .strict();

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

/**
 * Parses URL search parameters cleanly while keeping unknown/duplicate keys so
 * `.strict()` rejects malformed requests with HTTP 400.
 */
export function notificationSearchParamsToRecord(
  requestUrl: string
): Record<string, string | string[]> {
  const url = new URL(requestUrl);
  const optionalKeys = new Set(["category", "page", "limit"]);
  const query: Record<string, string | string[]> = {};

  for (const key of new Set(url.searchParams.keys())) {
    const rawValues = url.searchParams.getAll(key);
    const values = optionalKeys.has(key)
      ? rawValues.filter((value) => value !== "")
      : rawValues;

    if (values.length === 1) {
      query[key] = values[0];
    } else if (values.length > 1) {
      query[key] = values;
    }
  }

  return query;
}

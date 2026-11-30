import { z } from "zod";

export const ADMIN_PAGE_SIZE = 20;
export const ADMIN_MAX_PAGE_SIZE = 50;
export const ADMIN_MAX_PAGE = 10_000;

const boundedPage = z.number().int().min(1).max(ADMIN_MAX_PAGE);
const boundedLimit = z.number().int().min(1).max(ADMIN_MAX_PAGE_SIZE);
const searchQuery = z.string().trim().max(80);

export const adminUsersQuerySchema = z
  .object({
    q: searchQuery.default(""),
    role: z.enum(["ALL", "USER", "ADMIN"]).default("ALL"),
    verified: z.enum(["ALL", "VERIFIED", "UNVERIFIED"]).default("ALL"),
    page: boundedPage.default(1),
    limit: boundedLimit.default(ADMIN_PAGE_SIZE),
  })
  .strict();

export const adminListingsQuerySchema = z
  .object({
    q: searchQuery.default(""),
    type: z.enum(["ALL", "SALE", "LOST", "FOUND"]).default("ALL"),
    status: z
      .enum(["ALL", "ACTIVE", "SOLD", "RESOLVED", "REMOVED"])
      .default("ALL"),
    page: boundedPage.default(1),
    limit: boundedLimit.default(ADMIN_PAGE_SIZE),
  })
  .strict();

export const adminReportsQuerySchema = z
  .object({
    q: searchQuery.default(""),
    status: z
      .enum(["ALL", "PENDING", "REVIEWED", "DISMISSED"])
      .default("ALL"),
    page: boundedPage.default(1),
    limit: boundedLimit.default(ADMIN_PAGE_SIZE),
  })
  .strict();

export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;
export type AdminListingsQuery = z.infer<typeof adminListingsQuerySchema>;
export type AdminReportsQuery = z.infer<typeof adminReportsQuerySchema>;

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockLockTx = {
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
};

vi.mock("@/lib/prisma", () => {
  const client = {
    $transaction: vi.fn(
      async (fn: (tx: typeof mockLockTx) => Promise<unknown>) => fn(mockLockTx)
    ),
  };
  return { default: client, prisma: client };
});

vi.mock("@/lib/services/claim-proof-maintenance", () => ({
  cleanupExpiredClaimProofs: vi.fn(),
}));

vi.mock("@/lib/services/claim-disclosures", () => ({
  cleanupExpiredClaimDisclosures: vi.fn(),
}));

import prisma from "@/lib/prisma";
import { cleanupExpiredClaimProofs } from "@/lib/services/claim-proof-maintenance";
import { cleanupExpiredClaimDisclosures } from "@/lib/services/claim-disclosures";
import {
  MAINTENANCE_BATCH_SIZE,
  runScheduledCleanup,
} from "@/lib/services/maintenance";
import * as cronRoute from "@/app/api/cron/cleanup/route";

const VALID_CRON_SECRET = "0123456789abcdef0123456789abcdef";

describe("Day 7 Phase D — Scheduled Maintenance & Cron Endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = VALID_CRON_SECRET;
    vi.mocked(mockLockTx.$executeRaw).mockResolvedValue(1);
    vi.mocked(mockLockTx.$queryRaw).mockResolvedValue([{ acquired: true }]);
    vi.mocked(cleanupExpiredClaimProofs).mockResolvedValue({ erasedCount: 0 });
    vi.mocked(cleanupExpiredClaimDisclosures).mockResolvedValue(0);
  });

  describe("GET /api/cron/cleanup authentication & contract", () => {
    it("exports only GET (Node.js runtime & dynamic by default under Next.js 16 cacheComponents)", () => {
      expect(typeof cronRoute.GET).toBe("function");
      expect("POST" in cronRoute).toBe(false);
      expect("PATCH" in cronRoute).toBe(false);
      expect("DELETE" in cronRoute).toBe(false);
    });

    it("fails closed with 503 and no DB calls when CRON_SECRET is missing or too short", async () => {
      delete process.env.CRON_SECRET;
      const missingRes = await cronRoute.GET(
        new Request("https://khoj.local/api/cron/cleanup", {
          headers: { authorization: `Bearer ${VALID_CRON_SECRET}` },
        })
      );
      expect(missingRes.status).toBe(503);
      expect(missingRes.headers.get("cache-control")).toBe("no-store");
      expect(prisma.$transaction).not.toHaveBeenCalled();

      process.env.CRON_SECRET = "short-secret";
      const shortRes = await cronRoute.GET(
        new Request("https://khoj.local/api/cron/cleanup", {
          headers: { authorization: "Bearer short-secret" },
        })
      );
      expect(shortRes.status).toBe(503);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("rejects missing, wrong, query-string, and User-Agent-only authorization with 401 before DB access", async () => {
      const cases = [
        new Request("https://khoj.local/api/cron/cleanup"),
        new Request(
          `https://khoj.local/api/cron/cleanup?secret=${VALID_CRON_SECRET}`,
          { headers: { "user-agent": "vercel-cron/1.0" } }
        ),
        new Request("https://khoj.local/api/cron/cleanup", {
          headers: { authorization: "Basic dXNlcjpwYXNz" },
        }),
        new Request("https://khoj.local/api/cron/cleanup", {
          headers: { authorization: "Bearer wrong-secret-of-same-length-1234" },
        }),
      ];

      for (const req of cases) {
        const res = await cronRoute.GET(req);
        expect(res.status).toBe(401);
        expect(res.headers.get("cache-control")).toBe("no-store");
      }
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("executes cleanup for valid bearer token, ignores client query params, and returns no-store", async () => {
      vi.mocked(cleanupExpiredClaimProofs).mockResolvedValueOnce({
        erasedCount: 4,
      });
      vi.mocked(cleanupExpiredClaimDisclosures).mockResolvedValueOnce(2);

      const res = await cronRoute.GET(
        new Request(
          "https://khoj.local/api/cron/cleanup?batchSize=99999&maxBatches=999",
          {
            headers: { authorization: `Bearer ${VALID_CRON_SECRET}` },
          }
        )
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = await res.json();
      expect(body.status).toBe("SUCCEEDED");
      expect(body.proofsErased).toBe(4);
      expect(body.disclosuresErased).toBe(2);
      expect(cleanupExpiredClaimProofs).toHaveBeenCalledWith(
        MAINTENANCE_BATCH_SIZE,
        expect.objectContaining({ timeoutMs: expect.any(Number) })
      );
      expect(cleanupExpiredClaimDisclosures).toHaveBeenCalledWith(
        MAINTENANCE_BATCH_SIZE,
        expect.objectContaining({ timeoutMs: expect.any(Number) })
      );
    });
  });

  describe("runScheduledCleanup orchestration & concurrency", () => {
    it("skips cleanly when PostgreSQL advisory lock is already held", async () => {
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
      vi.mocked(mockLockTx.$queryRaw).mockResolvedValueOnce([
        { acquired: false },
      ]);

      const result = await runScheduledCleanup();
      expect(result.status).toBe("SKIPPED");
      expect(result.proofsErased).toBe(0);
      expect(result.disclosuresErased).toBe(0);
      expect(cleanupExpiredClaimProofs).not.toHaveBeenCalled();
      expect(cleanupExpiredClaimDisclosures).not.toHaveBeenCalled();
      infoSpy.mockRestore();
    });

    it("bounds batches, reports hasMore backlog, and handles idempotent repeat delivery", async () => {
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
      vi.mocked(cleanupExpiredClaimProofs)
        .mockResolvedValueOnce({ erasedCount: 100 })
        .mockResolvedValueOnce({ erasedCount: 100 });
      vi.mocked(cleanupExpiredClaimDisclosures).mockResolvedValueOnce(15);

      const first = await runScheduledCleanup({
        batchSize: 100,
        maxBatchesPerType: 2,
      });
      expect(first.status).toBe("SUCCEEDED");
      expect(first.proofsErased).toBe(200);
      expect(first.disclosuresErased).toBe(15);
      expect(first.batchesCompleted).toBe(3);
      expect(first.hasMore).toBe(true);

      // Duplicate delivery after drain is idempotent (0 erased)
      vi.mocked(cleanupExpiredClaimProofs).mockResolvedValueOnce({
        erasedCount: 0,
      });
      vi.mocked(cleanupExpiredClaimDisclosures).mockResolvedValueOnce(0);
      const second = await runScheduledCleanup();
      expect(second.status).toBe("SUCCEEDED");
      expect(second.proofsErased).toBe(0);
      expect(second.disclosuresErased).toBe(0);
      expect(second.hasMore).toBe(false);
      infoSpy.mockRestore();
    });

    it("reports PARTIAL status, sanitized timeout category, and privacy-safe logs on mid-run failure", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(cleanupExpiredClaimProofs).mockResolvedValueOnce({
        erasedCount: 12,
      });
      vi.mocked(cleanupExpiredClaimDisclosures).mockRejectedValueOnce(
        Object.assign(new Error("canceling statement due to statement timeout"), {
          code: "57014",
        })
      );

      const result = await runScheduledCleanup();
      expect(result.status).toBe("PARTIAL");
      expect(result.proofsErased).toBe(12);
      expect(result.disclosuresErased).toBe(0);
      expect(result.hasMore).toBe(true);
      expect(result.failureCategories).toEqual(["database_timeout"]);

      const logged = JSON.stringify(errorSpy.mock.calls[0]?.[1] ?? {});
      expect(logged).not.toMatch(/CRON_SECRET|Bearer|\bproof\b|email|ciphertext/i);
      errorSpy.mockRestore();
    });

    it("stops cleanly when execution budget is exhausted", async () => {
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
      const nowSpy = vi.spyOn(Date, "now");
      // First call at start (1000), second call already past 1000ms budget
      nowSpy.mockReturnValueOnce(1_000).mockReturnValue(2_500);

      const result = await runScheduledCleanup({ budgetMs: 1_000 });
      expect(result.status).toBe("SUCCEEDED");
      expect(result.stoppedByBudget).toBe(true);
      expect(result.hasMore).toBe(true);
      expect(cleanupExpiredClaimProofs).not.toHaveBeenCalled();

      nowSpy.mockRestore();
      infoSpy.mockRestore();
    });
  });
});

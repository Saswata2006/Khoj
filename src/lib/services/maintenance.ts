import "server-only";
import { randomUUID } from "node:crypto";
import prisma from "@/lib/prisma";
import { cleanupExpiredClaimDisclosures } from "@/lib/services/claim-disclosures";
import { cleanupExpiredClaimProofs } from "@/lib/services/claim-proof-maintenance";

export const MAINTENANCE_BATCH_SIZE = 100;
export const MAINTENANCE_MAX_BATCHES_PER_TYPE = 10;
export const MAINTENANCE_MAX_EXECUTION_BUDGET_MS = 30_000;
export const MAINTENANCE_PER_BATCH_DB_TIMEOUT_MS = 8_000;
export const MAINTENANCE_SERIALIZATION_RETRIES = 1;

const ADVISORY_LOCK_KEY_1 = 75461001;
const ADVISORY_LOCK_KEY_2 = 1;

export type MaintenanceRunStatus =
  | "SUCCEEDED"
  | "PARTIAL"
  | "SKIPPED"
  | "FAILED";

export type MaintenanceFailureCategory =
  | "database_timeout"
  | "serialization_conflict"
  | "lock_error"
  | "database_error";

export interface ScheduledCleanupResult {
  invocationId: string;
  status: MaintenanceRunStatus;
  durationMs: number;
  proofsErased: number;
  disclosuresErased: number;
  batchesCompleted: number;
  hasMore: boolean;
  stoppedByBudget: boolean;
  failureCategories: MaintenanceFailureCategory[];
}

export interface ScheduledCleanupOptions {
  batchSize?: number;
  maxBatchesPerType?: number;
  budgetMs?: number;
  perBatchTimeoutMs?: number;
}

type AdvisoryLockRow = { acquired: boolean };

function classifyFailure(error: unknown): MaintenanceFailureCategory {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  const message = error instanceof Error ? error.message.toLowerCase() : "";

  if (
    code === "57014" ||
    code === "P2024" ||
    message.includes("statement timeout") ||
    message.includes("transaction already closed") ||
    message.includes("timed out")
  ) {
    return "database_timeout";
  }

  if (
    code === "40001" ||
    code === "P2034" ||
    message.includes("could not serialize") ||
    message.includes("write conflict")
  ) {
    return "serialization_conflict";
  }

  return "database_error";
}

async function runWithSerializationRetry<T>(
  operation: () => Promise<T>,
  remainingMs: () => number
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      const category = classifyFailure(error);
      if (
        category === "serialization_conflict" &&
        attempt < MAINTENANCE_SERIALIZATION_RETRIES &&
        remainingMs() >= 1_000
      ) {
        attempt++;
        continue;
      }
      throw error;
    }
  }
}

async function drainBoundedBatches(
  runBatch: (batchSize: number, timeoutMs: number) => Promise<number>,
  batchSize: number,
  maxBatches: number,
  perBatchTimeoutMs: number,
  remainingMs: () => number
): Promise<{
  erased: number;
  batches: number;
  hasMore: boolean;
  stoppedByBudget: boolean;
  failureCategory: MaintenanceFailureCategory | null;
}> {
  let erased = 0;
  let batches = 0;
  let hasMore = false;
  let stoppedByBudget = false;
  let failureCategory: MaintenanceFailureCategory | null = null;

  for (let i = 0; i < maxBatches; i++) {
    const left = remainingMs();
    if (left < 500) {
      stoppedByBudget = true;
      hasMore = true;
      break;
    }

    const batchTimeout = Math.min(perBatchTimeoutMs, Math.max(500, left - 250));
    try {
      const count = await runWithSerializationRetry(
        () => runBatch(batchSize, batchTimeout),
        remainingMs
      );
      erased += count;
      batches++;

      if (count < batchSize) {
        hasMore = false;
        break;
      }

      if (i === maxBatches - 1) {
        hasMore = true;
      }
    } catch (error) {
      failureCategory = classifyFailure(error);
      hasMore = true;
      break;
    }
  }

  return { erased, batches, hasMore, stoppedByBudget, failureCategory };
}

/**
 * Server-only scheduled security maintenance orchestrator.
 *
 * Coordinates overlapping serverless invocations via a PostgreSQL
 * transaction-scoped advisory lock (`pg_try_advisory_xact_lock`) so locks
 * automatically release on completion, failure, or connection drop.
 * Each cleanup batch runs in its own bounded `Serializable` transaction with
 * `FOR UPDATE SKIP LOCKED` and explicit DB `statement_timeout`.
 */
export async function runScheduledCleanup(
  options: ScheduledCleanupOptions = {}
): Promise<ScheduledCleanupResult> {
  const invocationId = randomUUID();
  const startedAt = Date.now();
  const batchSize = Math.max(
    1,
    Math.min(500, Math.trunc(options.batchSize ?? MAINTENANCE_BATCH_SIZE))
  );
  const maxBatches = Math.max(
    1,
    Math.min(
      50,
      Math.trunc(options.maxBatchesPerType ?? MAINTENANCE_MAX_BATCHES_PER_TYPE)
    )
  );
  const budgetMs = Math.max(
    1_000,
    Math.min(
      MAINTENANCE_MAX_EXECUTION_BUDGET_MS,
      Math.trunc(options.budgetMs ?? MAINTENANCE_MAX_EXECUTION_BUDGET_MS)
    )
  );
  const perBatchTimeoutMs = Math.max(
    500,
    Math.min(
      budgetMs,
      Math.trunc(
        options.perBatchTimeoutMs ?? MAINTENANCE_PER_BATCH_DB_TIMEOUT_MS
      )
    )
  );

  const remainingMs = () => budgetMs - (Date.now() - startedAt);

  let proofsErased = 0;
  let disclosuresErased = 0;
  let batchesCompleted = 0;
  let hasMore = false;
  let stoppedByBudget = false;
  const failureCategories: MaintenanceFailureCategory[] = [];

  try {
    const lockOutcome = await prisma.$transaction(
      async (lockTx) => {
        await lockTx.$executeRaw`
          SELECT set_config('statement_timeout', ${String(budgetMs)}, true)
        `;
        const lockRows = await lockTx.$queryRaw<AdvisoryLockRow[]>`
          SELECT pg_try_advisory_xact_lock(${ADVISORY_LOCK_KEY_1}, ${ADVISORY_LOCK_KEY_2}) AS "acquired"
        `;
        if (!lockRows[0]?.acquired) {
          return { acquired: false as const };
        }

        const proofResult = await drainBoundedBatches(
          async (size, timeoutMs) => {
            const res = await cleanupExpiredClaimProofs(size, { timeoutMs });
            return res.erasedCount;
          },
          batchSize,
          maxBatches,
          perBatchTimeoutMs,
          remainingMs
        );
        proofsErased += proofResult.erased;
        batchesCompleted += proofResult.batches;
        hasMore = hasMore || proofResult.hasMore;
        stoppedByBudget = stoppedByBudget || proofResult.stoppedByBudget;
        if (proofResult.failureCategory) {
          failureCategories.push(proofResult.failureCategory);
        }

        const disclosureResult = await drainBoundedBatches(
          (size, timeoutMs) =>
            cleanupExpiredClaimDisclosures(size, { timeoutMs }),
          batchSize,
          maxBatches,
          perBatchTimeoutMs,
          remainingMs
        );
        disclosuresErased += disclosureResult.erased;
        batchesCompleted += disclosureResult.batches;
        hasMore = hasMore || disclosureResult.hasMore;
        stoppedByBudget = stoppedByBudget || disclosureResult.stoppedByBudget;
        if (
          disclosureResult.failureCategory &&
          !failureCategories.includes(disclosureResult.failureCategory)
        ) {
          failureCategories.push(disclosureResult.failureCategory);
        }

        return { acquired: true as const };
      },
      {
        maxWait: 2_000,
        timeout: budgetMs + 2_000,
      }
    );

    if (!lockOutcome.acquired) {
      const skipped: ScheduledCleanupResult = {
        invocationId,
        status: "SKIPPED",
        durationMs: Date.now() - startedAt,
        proofsErased: 0,
        disclosuresErased: 0,
        batchesCompleted: 0,
        hasMore: false,
        stoppedByBudget: false,
        failureCategories: [],
      };
      console.info("[maintenance:cleanup]", skipped);
      return skipped;
    }
  } catch (error) {
    const category =
      batchesCompleted === 0 && failureCategories.length === 0
        ? classifyFailure(error) === "database_error"
          ? "lock_error"
          : classifyFailure(error)
        : classifyFailure(error);
    if (!failureCategories.includes(category)) {
      failureCategories.push(category);
    }
  }

  const status: MaintenanceRunStatus =
    failureCategories.length === 0
      ? "SUCCEEDED"
      : batchesCompleted > 0 || proofsErased > 0 || disclosuresErased > 0
        ? "PARTIAL"
        : "FAILED";

  const result: ScheduledCleanupResult = {
    invocationId,
    status,
    durationMs: Date.now() - startedAt,
    proofsErased,
    disclosuresErased,
    batchesCompleted,
    hasMore,
    stoppedByBudget,
    failureCategories,
  };

  if (status === "FAILED" || status === "PARTIAL") {
    console.error("[maintenance:cleanup]", result);
  } else {
    console.info("[maintenance:cleanup]", result);
  }

  return result;
}

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  isHostedProduction,
  ProductionEnvError,
  validatePreviewEnvironment,
  validateProductionEnvironment,
} from "@/lib/production-env";

function makeValidProdEnv(
  overrides: Record<string, string | undefined> = {}
): Record<string, string | undefined> {
  return {
    VERCEL_ENV: "production",
    NODE_ENV: "production",
    NEXT_PUBLIC_APP_NAME: "Khoj",
    NEXT_PUBLIC_APP_URL: "https://khoj.campus.edu",
    BETTER_AUTH_URL: "https://khoj.campus.edu",
    PRODUCTION_DATABASE_HOST: "ep-prod-khoj-1234.ap-southeast-1.aws.neon.tech",
    DATABASE_URL:
      "postgresql://role:secret@ep-prod-khoj-1234-pooler.ap-southeast-1.aws.neon.tech/khoj?sslmode=require",
    DIRECT_URL:
      "postgresql://role:secret@ep-prod-khoj-1234.ap-southeast-1.aws.neon.tech/khoj?sslmode=require",
    BETTER_AUTH_SECRET: "auth-secret-placeholder-minimum-32-chars-0001",
    OTP_HASH_SECRET: "otp-secret-placeholder-minimum-32-chars-00002",
    CRON_SECRET: "cron-secret-placeholder-minimum-32-chars-0003",
    CONTACT_DISCLOSURE_KEYS: `1:${Buffer.alloc(32, 1).toString("base64")}`,
    CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION: "1",
    CLAIM_DISCLOSURE_KEYS: `1:${Buffer.alloc(32, 2).toString("base64")}`,
    CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION: "1",
    CLAIM_PROOF_KEYS: `1:${Buffer.alloc(32, 3).toString("base64")}`,
    CLAIM_PROOF_ACTIVE_KEY_VERSION: "1",
    SMTP_HOST: "smtp.example.com",
    SMTP_PORT: "587",
    SMTP_USER: "mailer@khoj.campus.edu",
    SMTP_PASS: "smtp-app-password-placeholder",
    EMAIL_FROM: "noreply@khoj.campus.edu",
    CLOUDINARY_CLOUD_NAME: "khoj-prod",
    CLOUDINARY_API_KEY: "123456789012345",
    CLOUDINARY_API_SECRET: "cloudinary-secret-placeholder",
    ...overrides,
  };
}

describe("Phase E2 — Production Environment Hardening", () => {
  it("distinguishes hosted production from local builds, dev, test, and preview", () => {
    expect(isHostedProduction({ VERCEL_ENV: "production", NODE_ENV: "production" })).toBe(true);
    expect(isHostedProduction({ KHOJ_ENFORCE_PRODUCTION_ENV: "1" })).toBe(true);
    expect(
      isHostedProduction({
        VERCEL_ENV: "production",
        NEXT_PHASE: "phase-production-build",
      })
    ).toBe(false);
    expect(
      isHostedProduction({
        KHOJ_ENFORCE_PRODUCTION_ENV: "1",
        NEXT_PHASE: "phase-production-build",
      })
    ).toBe(true);
    expect(isHostedProduction({ NODE_ENV: "production" })).toBe(false);
    expect(isHostedProduction({ VERCEL_ENV: "preview", NODE_ENV: "production" })).toBe(false);
    expect(isHostedProduction({ NODE_ENV: "development" })).toBe(false);
  });

  it("blocks preview deployments from targeting PRODUCTION_DATABASE_HOST", () => {
    expect(() =>
      validatePreviewEnvironment({
        VERCEL_ENV: "preview",
        PRODUCTION_DATABASE_HOST: "ep-prod-khoj-1234.ap-southeast-1.aws.neon.tech",
        DATABASE_URL:
          "postgresql://r:s@ep-prod-khoj-1234-pooler.ap-southeast-1.aws.neon.tech/khoj?sslmode=require",
      })
    ).toThrow(/preview must not target PRODUCTION_DATABASE_HOST/);

    expect(() =>
      validatePreviewEnvironment({
        VERCEL_ENV: "preview",
        PRODUCTION_DATABASE_HOST: "ep-prod-khoj-1234.ap-southeast-1.aws.neon.tech",
        DATABASE_URL:
          "postgresql://r:s@ep-preview-9999-pooler.ap-southeast-1.aws.neon.tech/khoj?sslmode=require",
      })
    ).not.toThrow();
  });

  it("accepts a complete, valid hosted production configuration", () => {
    expect(() => validateProductionEnvironment(makeValidProdEnv())).not.toThrow();
  });

  it("rejects localhost, loopback, non-HTTPS URLs, and mismatched auth/app origins", () => {
    for (const badUrl of [
      "http://khoj.campus.edu",
      "https://localhost:3000",
      "https://127.0.0.1:3000",
      "https://[::1]:3000",
      "https://app.khoj.local",
    ]) {
      expect(() =>
        validateProductionEnvironment(
          makeValidProdEnv({
            NEXT_PUBLIC_APP_URL: badUrl,
            BETTER_AUTH_URL: badUrl,
          })
        )
      ).toThrow(ProductionEnvError);
    }

    expect(() =>
      validateProductionEnvironment(
        makeValidProdEnv({
          NEXT_PUBLIC_APP_URL: "https://khoj.campus.edu",
          BETTER_AUTH_URL: "https://other.campus.edu",
        })
      )
    ).toThrow(/origin must match/);
  });

  it("rejects disposable DB targets, missing PRODUCTION_DATABASE_HOST, and pooled/direct mismatches", () => {
    expect(() =>
      validateProductionEnvironment(
        makeValidProdEnv({
          PRODUCTION_DATABASE_HOST:
            "ep-delicate-waterfall-bimec8fv.c-5.ap-southeast-1.aws.neon.tech",
          DATABASE_URL:
            "postgresql://r:s@ep-delicate-waterfall-bimec8fv-pooler.c-5.ap-southeast-1.aws.neon.tech/khoj?sslmode=require",
          DIRECT_URL:
            "postgresql://r:s@ep-delicate-waterfall-bimec8fv.c-5.ap-southeast-1.aws.neon.tech/khoj?sslmode=require",
        })
      )
    ).toThrow(/disposable or development database/);

    expect(() =>
      validateProductionEnvironment(
        makeValidProdEnv({ PRODUCTION_DATABASE_HOST: undefined })
      )
    ).toThrow(/PRODUCTION_DATABASE_HOST/);

    // Non-pooled DATABASE_URL or pooled DIRECT_URL rejected
    expect(() =>
      validateProductionEnvironment(
        makeValidProdEnv({
          DATABASE_URL:
            "postgresql://r:s@ep-prod-khoj-1234.ap-southeast-1.aws.neon.tech/khoj?sslmode=require",
        })
      )
    ).toThrow(/pooled Neon hostname/);

    expect(() =>
      validateProductionEnvironment(
        makeValidProdEnv({
          DIRECT_URL:
            "postgresql://r:s@ep-prod-khoj-1234-pooler.ap-southeast-1.aws.neon.tech/khoj?sslmode=require",
        })
      )
    ).toThrow(/non-pooled direct Neon hostname/);
  });

  it("rejects weak/reused secrets, reused encryption keys, and missing active versions without leaking secrets", () => {
    const sharedKey = Buffer.alloc(32, 9).toString("base64");
    const secretMarker = "SUPER_SECRET_SHOULD_NEVER_APPEAR_IN_ERROR_12345";

    let caught: unknown;
    try {
      validateProductionEnvironment(
        makeValidProdEnv({
          BETTER_AUTH_SECRET: secretMarker,
          OTP_HASH_SECRET: secretMarker,
          CRON_SECRET: "short",
          CONTACT_DISCLOSURE_KEYS: `1:${sharedKey}`,
          CLAIM_PROOF_KEYS: `2:${sharedKey}`,
          CLAIM_PROOF_ACTIVE_KEY_VERSION: "1",
        })
      );
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(ProductionEnvError);
    const message = (caught as Error).message;
    expect(message).toContain("OTP_HASH_SECRET must be independent");
    expect(message).toContain("CRON_SECRET must be at least 32 characters");
    expect(message).toContain("CLAIM_PROOF_ACTIVE_KEY_VERSION (1) is not present");
    expect(message).toContain("Encryption keys must not be reused");
    expect(message).not.toContain(secretMarker);
    expect(message).not.toContain(sharedKey);
  });

  it("enforces non-pooled, non-disposable DIRECT_URL matching PRODUCTION_DATABASE_HOST in prisma.config.ts during production migrations", async () => {
    const prev = { ...process.env };
    try {
      process.env.DOTENV_CONFIG_PATH = "/tmp/khoj-absent-env";
      process.env.KHOJ_PRODUCTION_MIGRATION = "1";
      process.env.PRODUCTION_DATABASE_HOST =
        "ep-prod-khoj-1234.ap-southeast-1.aws.neon.tech";
      process.env.DIRECT_URL =
        "postgresql://r:s@ep-delicate-waterfall-bimec8fv.c-5.ap-southeast-1.aws.neon.tech/khoj?sslmode=require";

      vi.resetModules();
      await expect(import("../../prisma.config")).rejects.toThrow(
        /disposable development branch/
      );

      process.env.DIRECT_URL =
        "postgresql://r:s@ep-prod-khoj-1234.ap-southeast-1.aws.neon.tech/khoj?sslmode=require";
      vi.resetModules();
      await expect(import("../../prisma.config")).resolves.toBeDefined();
    } finally {
      process.env = prev;
    }
  });
});

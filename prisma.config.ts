import { defineConfig, env } from "@prisma/config";
import dotenv from "dotenv";

dotenv.config();

const isProductionMigration =
  process.env.KHOJ_PRODUCTION_MIGRATION === "1" ||
  (process.env.VERCEL_ENV === "production" &&
    process.argv.some((arg) => arg === "migrate"));

if (isProductionMigration) {
  const directRaw = process.env.DIRECT_URL?.trim() ?? "";
  const prodHost = process.env.PRODUCTION_DATABASE_HOST?.trim().toLowerCase() ?? "";
  if (!directRaw) {
    throw new Error("DIRECT_URL is required for production migrations.");
  }
  if (!prodHost) {
    throw new Error(
      "PRODUCTION_DATABASE_HOST is required for production migrations."
    );
  }
  const directUrl = new URL(directRaw);
  const directHost = directUrl.hostname.toLowerCase();
  if (directHost.includes("ep-delicate-waterfall-bimec8fv")) {
    throw new Error(
      "Production migrations must not target the disposable development branch."
    );
  }
  if (directHost.includes("-pooler.")) {
    throw new Error("Production migrations must use a non-pooled DIRECT_URL.");
  }
  const sslMode = directUrl.searchParams.get("sslmode")?.toLowerCase();
  if (sslMode !== "require" && sslMode !== "verify-full") {
    throw new Error(
      "Production migration DIRECT_URL must enforce sslmode=require or verify-full."
    );
  }
  if (directHost !== prodHost) {
    throw new Error(
      "Production migration DIRECT_URL host does not match PRODUCTION_DATABASE_HOST."
    );
  }
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: env("DIRECT_URL"),
  },
});

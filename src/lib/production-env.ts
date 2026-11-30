import "server-only";
import { createHash } from "node:crypto";

const KNOWN_DISPOSABLE_OR_DEV_DB_FRAGMENTS = [
  "ep-delicate-waterfall-bimec8fv",
] as const;

const LOOPBACK_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "0.0.0.0",
]);

export class ProductionEnvError extends Error {
  public readonly issues: readonly string[];

  constructor(issues: string[]) {
    super(`Invalid production environment configuration: ${issues.join("; ")}`);
    this.name = "ProductionEnvError";
    this.issues = issues;
  }
}

function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

function isLoopbackOrLocalHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return (
    LOOPBACK_HOSTS.has(normalized) ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".localhost")
  );
}

function parseHttpUrl(
  raw: string | undefined,
  name: string,
  issues: string[]
): URL | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    issues.push(`${name} is required in production`);
    return null;
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    issues.push(`${name} must be a valid URL`);
    return null;
  }
  if (url.protocol !== "https:") {
    issues.push(`${name} must use https:// in production`);
  }
  if (isLoopbackOrLocalHost(url.hostname)) {
    issues.push(`${name} must not target localhost or loopback in production`);
  }
  return url;
}

function parsePostgresUrl(
  raw: string | undefined,
  name: string,
  issues: string[]
): URL | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    issues.push(`${name} is required in production`);
    return null;
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    issues.push(`${name} must be a valid PostgreSQL connection URL`);
    return null;
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    issues.push(`${name} must use postgresql:// or postgres://`);
  }
  if (isLoopbackOrLocalHost(url.hostname)) {
    issues.push(`${name} must not target localhost or loopback in production`);
  }
  const sslMode = url.searchParams.get("sslmode")?.toLowerCase();
  if (sslMode !== "require" && sslMode !== "verify-full") {
    issues.push(`${name} must enforce sslmode=require or sslmode=verify-full`);
  }
  const dbName = url.pathname.replace(/^\/+/, "");
  if (!dbName) {
    issues.push(`${name} must specify a database name`);
  }
  return url;
}

function isKnownDisposableDbHost(
  hostname: string,
  extraDisallowedRaw: string | undefined
): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (
    KNOWN_DISPOSABLE_OR_DEV_DB_FRAGMENTS.some((frag) =>
      normalized.includes(frag)
    )
  ) {
    return true;
  }
  const extra = (extraDisallowedRaw ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return extra.some((entry) => normalized === entry || normalized.includes(entry));
}

function parseKeyMap(
  keysRaw: string | undefined,
  activeRaw: string | undefined,
  keysName: string,
  activeName: string,
  issues: string[]
): string[] {
  const trimmedKeys = keysRaw?.trim() ?? "";
  if (!trimmedKeys) {
    issues.push(`${keysName} is required in production`);
    return [];
  }

  const activeVersion = Number(activeRaw?.trim() ?? "");
  if (!Number.isInteger(activeVersion) || activeVersion <= 0) {
    issues.push(`${activeName} must be a positive integer`);
  }

  const seenVersions = new Set<number>();
  const keyHashes: string[] = [];

  for (const entry of trimmedKeys.split(",").map((s) => s.trim()).filter(Boolean)) {
    const colon = entry.indexOf(":");
    if (colon <= 0) {
      issues.push(`${keysName} contains a malformed version:base64 entry`);
      continue;
    }
    const version = Number(entry.slice(0, colon));
    const secretB64 = entry.slice(colon + 1);
    if (!Number.isInteger(version) || version <= 0 || seenVersions.has(version)) {
      issues.push(`${keysName} contains an invalid or duplicate key version`);
      continue;
    }
    const decoded = Buffer.from(secretB64, "base64");
    if (decoded.length !== 32) {
      issues.push(`${keysName} key version ${version} must decode to 32 bytes`);
      continue;
    }
    seenVersions.add(version);
    keyHashes.push(sha256Hex(decoded));
  }

  if (
    Number.isInteger(activeVersion) &&
    activeVersion > 0 &&
    !seenVersions.has(activeVersion)
  ) {
    issues.push(`${activeName} (${activeVersion}) is not present in ${keysName}`);
  }

  return keyHashes;
}

/**
 * Distinguishes actual hosted production runtime from local `next build`,
 * local development, test runners, and Vercel preview deployments.
 */
export function isHostedProduction(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (env.KHOJ_ENFORCE_PRODUCTION_ENV === "1") {
    return true;
  }
  if (env.NEXT_PHASE === "phase-production-build") {
    return false;
  }
  return env.VERCEL_ENV === "production";
}

/**
 * Ensures Vercel preview deployments cannot accidentally reuse explicitly
 * configured production database targets or production enforcement flags.
 */
export function validatePreviewEnvironment(
  env: Record<string, string | undefined> = process.env
): void {
  if (env.VERCEL_ENV !== "preview" || env.NEXT_PHASE === "phase-production-build") {
    return;
  }
  const issues: string[] = [];
  const prodHost = env.PRODUCTION_DATABASE_HOST?.trim().toLowerCase() ?? "";
  if (prodHost) {
    for (const [name, raw] of [
      ["DATABASE_URL", env.DATABASE_URL],
      ["DIRECT_URL", env.DIRECT_URL],
    ] as const) {
      const trimmed = raw?.trim();
      if (!trimmed) continue;
      try {
        const host = new URL(trimmed).hostname.toLowerCase();
        if (host === prodHost || host.replace("-pooler.", ".") === prodHost) {
          issues.push(`${name} in preview must not target PRODUCTION_DATABASE_HOST`);
        }
      } catch {
        // Ignore malformed preview URLs here
      }
    }
  }
  if (issues.length > 0) {
    throw new ProductionEnvError(issues);
  }
}

/**
 * Validates all production-critical URLs, Neon database targets, auth/cron
 * secrets, independent encryption keys, and external service credentials
 * without exposing secret values.
 */
export function validateProductionEnvironment(
  env: Record<string, string | undefined> = process.env
): void {
  const issues: string[] = [];

  // 1. Application URLs and origin parity
  const appUrl = parseHttpUrl(
    env.NEXT_PUBLIC_APP_URL,
    "NEXT_PUBLIC_APP_URL",
    issues
  );
  const authUrl = parseHttpUrl(env.BETTER_AUTH_URL, "BETTER_AUTH_URL", issues);
  if (appUrl && authUrl && appUrl.origin !== authUrl.origin) {
    issues.push("BETTER_AUTH_URL origin must match NEXT_PUBLIC_APP_URL origin");
  }

  // 2. Database target safety (pooled DATABASE_URL + direct DIRECT_URL + explicit target)
  const expectedProdHost = env.PRODUCTION_DATABASE_HOST?.trim().toLowerCase() ?? "";
  if (!expectedProdHost) {
    issues.push(
      "PRODUCTION_DATABASE_HOST is required in production to bind explicit target verification"
    );
  } else if (
    isLoopbackOrLocalHost(expectedProdHost) ||
    expectedProdHost.includes("-pooler.") ||
    isKnownDisposableDbHost(expectedProdHost, env.DISALLOWED_DATABASE_HOSTS)
  ) {
    issues.push(
      "PRODUCTION_DATABASE_HOST must be a non-pooled, non-disposable production hostname"
    );
  }

  const pooledUrl = parsePostgresUrl(env.DATABASE_URL, "DATABASE_URL", issues);
  const directUrl = parsePostgresUrl(env.DIRECT_URL, "DIRECT_URL", issues);

  if (pooledUrl) {
    const h = pooledUrl.hostname.toLowerCase();
    if (isKnownDisposableDbHost(h, env.DISALLOWED_DATABASE_HOSTS)) {
      issues.push("DATABASE_URL must not reference a disposable or development database");
    }
    if (!h.includes("-pooler.")) {
      issues.push("DATABASE_URL must use the pooled Neon hostname (-pooler)");
    }
    if (expectedProdHost && h.replace("-pooler.", ".") !== expectedProdHost) {
      issues.push("DATABASE_URL does not match PRODUCTION_DATABASE_HOST");
    }
  }

  if (directUrl) {
    const h = directUrl.hostname.toLowerCase();
    if (isKnownDisposableDbHost(h, env.DISALLOWED_DATABASE_HOSTS)) {
      issues.push("DIRECT_URL must not reference a disposable or development database");
    }
    if (h.includes("-pooler.")) {
      issues.push("DIRECT_URL must use the non-pooled direct Neon hostname");
    }
    if (expectedProdHost && h !== expectedProdHost) {
      issues.push("DIRECT_URL does not match PRODUCTION_DATABASE_HOST");
    }
  }

  if (pooledUrl && directUrl && pooledUrl.pathname !== directUrl.pathname) {
    issues.push("DATABASE_URL and DIRECT_URL must target the same database name");
  }

  // 3. Auth, OTP, and Cron secrets
  const secretSpecs = [
    ["BETTER_AUTH_SECRET", env.BETTER_AUTH_SECRET],
    ["OTP_HASH_SECRET", env.OTP_HASH_SECRET],
    ["CRON_SECRET", env.CRON_SECRET],
  ] as const;
  const secretHashes = new Map<string, string>();
  for (const [name, raw] of secretSpecs) {
    const trimmed = raw?.trim() ?? "";
    if (trimmed.length < 32) {
      issues.push(`${name} must be at least 32 characters in production`);
      continue;
    }
    const digest = sha256Hex(trimmed);
    const reusedFrom = secretHashes.get(digest);
    if (reusedFrom) {
      issues.push(`${name} must be independent from ${reusedFrom}`);
    } else {
      secretHashes.set(digest, name);
    }
  }

  // 4. Independent AES-256-GCM encryption keys across all 3 purposes
  const contactHashes = parseKeyMap(
    env.CONTACT_DISCLOSURE_KEYS,
    env.CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION,
    "CONTACT_DISCLOSURE_KEYS",
    "CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION",
    issues
  );
  const claimDisclosureHashes = parseKeyMap(
    env.CLAIM_DISCLOSURE_KEYS,
    env.CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION,
    "CLAIM_DISCLOSURE_KEYS",
    "CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION",
    issues
  );
  const claimProofHashes = parseKeyMap(
    env.CLAIM_PROOF_KEYS,
    env.CLAIM_PROOF_ACTIVE_KEY_VERSION,
    "CLAIM_PROOF_KEYS",
    "CLAIM_PROOF_ACTIVE_KEY_VERSION",
    issues
  );

  const allKeyHashes = [
    ...contactHashes,
    ...claimDisclosureHashes,
    ...claimProofHashes,
  ];
  if (new Set(allKeyHashes).size !== allKeyHashes.length) {
    issues.push(
      "Encryption keys must not be reused across CONTACT_DISCLOSURE_KEYS, CLAIM_DISCLOSURE_KEYS, and CLAIM_PROOF_KEYS"
    );
  }

  // 5. SMTP and Cloudinary credentials
  for (const [name, raw] of [
    ["SMTP_HOST", env.SMTP_HOST],
    ["SMTP_USER", env.SMTP_USER],
    ["SMTP_PASS", env.SMTP_PASS],
    ["EMAIL_FROM", env.EMAIL_FROM],
    ["CLOUDINARY_CLOUD_NAME", env.CLOUDINARY_CLOUD_NAME],
    ["CLOUDINARY_API_KEY", env.CLOUDINARY_API_KEY],
    ["CLOUDINARY_API_SECRET", env.CLOUDINARY_API_SECRET],
  ] as const) {
    if (!raw?.trim()) {
      issues.push(`${name} is required in production`);
    }
  }
  const smtpPort = Number(env.SMTP_PORT ?? "587");
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    issues.push("SMTP_PORT must be a valid TCP port");
  }

  if (issues.length > 0) {
    throw new ProductionEnvError(issues);
  }
}

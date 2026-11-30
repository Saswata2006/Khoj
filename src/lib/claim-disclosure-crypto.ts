import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { ContactChannel } from "@prisma/client";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DOMAIN = "khoj-claim-disclosure-v1";

export interface ClaimDisclosureContext {
  claimId: string;
  channel: ContactChannel;
  finderId: string;
  claimantId: string;
}

export interface EncryptedClaimDisclosure {
  encryptedValue: Buffer;
  encryptionIv: Buffer;
  encryptionTag: Buffer;
  encryptionKeyVersion: number;
}

export interface StoredClaimDisclosureCiphertext {
  encryptedValue: Uint8Array | null;
  encryptionIv: Uint8Array | null;
  encryptionTag: Uint8Array | null;
  encryptionKeyVersion: number;
}

export class ClaimDisclosureCryptoError extends Error {
  constructor(message = "Claim contact encryption is unavailable.") {
    super(message);
    this.name = "ClaimDisclosureCryptoError";
  }
}

function positiveVersion(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new ClaimDisclosureCryptoError();
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ClaimDisclosureCryptoError();
  }
  return value;
}

function configuredKeys(): Map<number, Buffer> {
  const raw = process.env.CLAIM_DISCLOSURE_KEYS?.trim();
  if (!raw) throw new ClaimDisclosureCryptoError();
  const keys = new Map<number, Buffer>();
  for (const entry of raw.split(",")) {
    const separator = entry.indexOf(":");
    if (separator < 1) throw new ClaimDisclosureCryptoError();
    const version = positiveVersion(entry.slice(0, separator).trim());
    const encoded = entry.slice(separator + 1).trim();
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new ClaimDisclosureCryptoError();
    }
    const key = Buffer.from(encoded, "base64");
    if (key.length !== KEY_BYTES || keys.has(version)) {
      throw new ClaimDisclosureCryptoError();
    }
    keys.set(version, key);
  }
  return keys;
}

function activeKey() {
  const raw = process.env.CLAIM_DISCLOSURE_ACTIVE_KEY_VERSION?.trim();
  if (!raw) throw new ClaimDisclosureCryptoError();
  const version = positiveVersion(raw);
  const key = configuredKeys().get(version);
  if (!key) throw new ClaimDisclosureCryptoError();
  return { version, key };
}

function additionalData(context: ClaimDisclosureContext): Buffer {
  const fields = [
    DOMAIN,
    context.claimId,
    context.channel,
    context.finderId,
    context.claimantId,
  ];
  if (fields.some((field) => !field || /[\u0000-\u001F\u007F]/.test(field))) {
    throw new ClaimDisclosureCryptoError();
  }
  return Buffer.from(fields.join("\u001f"), "utf8");
}

export function encryptClaimDisclosure(
  plaintext: string,
  context: ClaimDisclosureContext,
): EncryptedClaimDisclosure {
  if (!plaintext) throw new ClaimDisclosureCryptoError();
  const { version, key } = activeKey();
  const encryptionIv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, encryptionIv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(additionalData(context));
  const encryptedValue = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return {
    encryptedValue,
    encryptionIv,
    encryptionTag: cipher.getAuthTag(),
    encryptionKeyVersion: version,
  };
}

export function decryptClaimDisclosure(
  stored: StoredClaimDisclosureCiphertext,
  context: ClaimDisclosureContext,
): string {
  try {
    if (
      !stored.encryptedValue ||
      stored.encryptedValue.byteLength < 1 ||
      !stored.encryptionIv ||
      stored.encryptionIv.byteLength !== IV_BYTES ||
      !stored.encryptionTag ||
      stored.encryptionTag.byteLength !== TAG_BYTES ||
      !Number.isSafeInteger(stored.encryptionKeyVersion) ||
      stored.encryptionKeyVersion < 1
    ) {
      throw new Error("Malformed ciphertext");
    }
    const key = configuredKeys().get(stored.encryptionKeyVersion);
    if (!key) throw new Error("Unknown key version");
    const decipher = createDecipheriv(
      ALGORITHM,
      key,
      Buffer.from(stored.encryptionIv),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(additionalData(context));
    decipher.setAuthTag(Buffer.from(stored.encryptionTag));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(stored.encryptedValue)),
      decipher.final(),
    ]).toString("utf8");
    if (!plaintext) throw new Error("Empty plaintext");
    return plaintext;
  } catch {
    throw new ClaimDisclosureCryptoError(
      "Claim contact information could not be decrypted.",
    );
  }
}

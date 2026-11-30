import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DOMAIN = "khoj-claim-proof-v1";

export interface ClaimProofContext {
  claimId: string;
  listingId: string;
  claimantId: string;
  finderId: string;
}

export interface EncryptedClaimProof {
  encryptedProof: Buffer;
  proofEncryptionIv: Buffer;
  proofEncryptionTag: Buffer;
  proofEncryptionKeyVersion: number;
}

export interface StoredClaimProofCiphertext {
  encryptedProof: Uint8Array | null;
  proofEncryptionIv: Uint8Array | null;
  proofEncryptionTag: Uint8Array | null;
  proofEncryptionKeyVersion: number | null;
}

export class ClaimProofCryptoError extends Error {
  constructor(message = "Ownership evidence encryption is unavailable.") {
    super(message);
    this.name = "ClaimProofCryptoError";
  }
}

function positiveVersion(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new ClaimProofCryptoError();
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ClaimProofCryptoError();
  }
  return value;
}

function configuredKeys(): Map<number, Buffer> {
  const raw = process.env.CLAIM_PROOF_KEYS?.trim();
  if (!raw) throw new ClaimProofCryptoError();
  const keys = new Map<number, Buffer>();
  for (const entry of raw.split(",")) {
    const separator = entry.indexOf(":");
    if (separator < 1) throw new ClaimProofCryptoError();
    const version = positiveVersion(entry.slice(0, separator).trim());
    const encoded = entry.slice(separator + 1).trim();
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new ClaimProofCryptoError();
    }
    const key = Buffer.from(encoded, "base64");
    if (key.length !== KEY_BYTES || keys.has(version)) {
      throw new ClaimProofCryptoError();
    }
    keys.set(version, key);
  }
  return keys;
}

function activeKey(): { version: number; key: Buffer } {
  const raw = process.env.CLAIM_PROOF_ACTIVE_KEY_VERSION?.trim();
  if (!raw) throw new ClaimProofCryptoError();
  const version = positiveVersion(raw);
  const key = configuredKeys().get(version);
  if (!key) throw new ClaimProofCryptoError();
  return { version, key };
}

function additionalData(context: ClaimProofContext): Buffer {
  const fields = [
    DOMAIN,
    context.claimId,
    context.listingId,
    context.claimantId,
    context.finderId,
  ];
  if (fields.some((field) => !field || /[\u0000-\u001F\u007F]/.test(field))) {
    throw new ClaimProofCryptoError();
  }
  return Buffer.from(fields.join("\u001f"), "utf8");
}

export function encryptClaimProof(
  plaintext: string,
  context: ClaimProofContext
): EncryptedClaimProof {
  if (!plaintext) throw new ClaimProofCryptoError();
  const { version, key } = activeKey();
  const proofEncryptionIv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, proofEncryptionIv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(additionalData(context));
  const encryptedProof = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return {
    encryptedProof,
    proofEncryptionIv,
    proofEncryptionTag: cipher.getAuthTag(),
    proofEncryptionKeyVersion: version,
  };
}

export function decryptClaimProof(
  stored: StoredClaimProofCiphertext,
  context: ClaimProofContext
): string {
  try {
    if (
      !stored.encryptedProof ||
      stored.encryptedProof.byteLength < 1 ||
      !stored.proofEncryptionIv ||
      stored.proofEncryptionIv.byteLength !== IV_BYTES ||
      !stored.proofEncryptionTag ||
      stored.proofEncryptionTag.byteLength !== TAG_BYTES ||
      stored.proofEncryptionKeyVersion === null ||
      !Number.isSafeInteger(stored.proofEncryptionKeyVersion) ||
      stored.proofEncryptionKeyVersion < 1
    ) {
      throw new Error("Malformed ciphertext");
    }
    const key = configuredKeys().get(stored.proofEncryptionKeyVersion);
    if (!key) throw new Error("Unknown key version");
    const decipher = createDecipheriv(
      ALGORITHM,
      key,
      Buffer.from(stored.proofEncryptionIv),
      { authTagLength: TAG_BYTES }
    );
    decipher.setAAD(additionalData(context));
    decipher.setAuthTag(Buffer.from(stored.proofEncryptionTag));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(stored.encryptedProof)),
      decipher.final(),
    ]).toString("utf8");
    if (!plaintext) throw new Error("Empty plaintext");
    return plaintext;
  } catch {
    throw new ClaimProofCryptoError(
      "Ownership evidence is temporarily unavailable. Please try again later."
    );
  }
}

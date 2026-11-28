import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import type { ContactChannel } from "@prisma/client";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface ContactDisclosureContext {
  requestId: string;
  channel: ContactChannel;
  buyerId: string;
  sellerId: string;
}

export interface EncryptedContactDisclosure {
  encryptedValue: Buffer;
  encryptionIv: Buffer;
  encryptionTag: Buffer;
  encryptionKeyVersion: number;
}

export interface StoredContactDisclosureCiphertext {
  encryptedValue: Uint8Array | null;
  encryptionIv: Uint8Array | null;
  encryptionTag: Uint8Array | null;
  encryptionKeyVersion: number;
}

export class ContactDisclosureCryptoError extends Error {
  constructor(message = "Contact disclosure encryption is unavailable.") {
    super(message);
    this.name = "ContactDisclosureCryptoError";
  }
}

function parsePositiveVersion(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new ContactDisclosureCryptoError();
  const version = Number(raw);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new ContactDisclosureCryptoError();
  }
  return version;
}

function configuredKeys(): Map<number, Buffer> {
  const raw = process.env.CONTACT_DISCLOSURE_KEYS?.trim();
  if (!raw) throw new ContactDisclosureCryptoError();

  const keys = new Map<number, Buffer>();
  for (const entry of raw.split(",")) {
    const separator = entry.indexOf(":");
    if (separator < 1) throw new ContactDisclosureCryptoError();
    const version = parsePositiveVersion(entry.slice(0, separator).trim());
    const encoded = entry.slice(separator + 1).trim();
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new ContactDisclosureCryptoError();
    }
    const key = Buffer.from(encoded, "base64");
    if (key.length !== KEY_BYTES || keys.has(version)) {
      throw new ContactDisclosureCryptoError();
    }
    keys.set(version, key);
  }
  return keys;
}

function activeKey(): { version: number; key: Buffer } {
  const rawVersion = process.env.CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION?.trim();
  if (!rawVersion) throw new ContactDisclosureCryptoError();
  const version = parsePositiveVersion(rawVersion);
  const key = configuredKeys().get(version);
  if (!key) throw new ContactDisclosureCryptoError();
  return { version, key };
}

function aad(context: ContactDisclosureContext): Buffer {
  const fields = [
    "khoj-contact-disclosure-v1",
    context.requestId,
    context.channel,
    context.buyerId,
    context.sellerId,
  ];
  if (fields.some((value) => !value || /[\u0000-\u001F\u007F]/.test(value))) {
    throw new ContactDisclosureCryptoError();
  }
  return Buffer.from(fields.join("\u001f"), "utf8");
}

export function encryptContactDisclosure(
  plaintext: string,
  context: ContactDisclosureContext
): EncryptedContactDisclosure {
  if (!plaintext) throw new ContactDisclosureCryptoError();
  const { version, key } = activeKey();
  const encryptionIv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, encryptionIv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(aad(context));
  const encryptedValue = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const encryptionTag = cipher.getAuthTag();

  return {
    encryptedValue,
    encryptionIv,
    encryptionTag,
    encryptionKeyVersion: version,
  };
}

export function decryptContactDisclosure(
  stored: StoredContactDisclosureCiphertext,
  context: ContactDisclosureContext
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
      { authTagLength: TAG_BYTES }
    );
    decipher.setAAD(aad(context));
    decipher.setAuthTag(Buffer.from(stored.encryptionTag));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(stored.encryptedValue)),
      decipher.final(),
    ]).toString("utf8");
    if (!plaintext) throw new Error("Empty plaintext");
    return plaintext;
  } catch {
    throw new ContactDisclosureCryptoError(
      "Contact disclosure could not be decrypted."
    );
  }
}

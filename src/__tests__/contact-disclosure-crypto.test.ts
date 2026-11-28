import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  ContactDisclosureCryptoError,
  decryptContactDisclosure,
  encryptContactDisclosure,
} from "@/lib/contact-disclosure-crypto";

const KEY_ONE = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";
const KEY_TWO = "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=";

const context = {
  requestId: "creq_crypto_12345",
  channel: "WHATSAPP" as const,
  buyerId: "usr_buyer_1",
  sellerId: "usr_seller_1",
};

beforeEach(() => {
  process.env.CONTACT_DISCLOSURE_KEYS = `1:${KEY_ONE},2:${KEY_TWO}`;
  process.env.CONTACT_DISCLOSURE_ACTIVE_KEY_VERSION = "2";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("contact disclosure AES-256-GCM", () => {
  it("encrypts and decrypts with a versioned 256-bit key and random IVs", () => {
    const first = encryptContactDisclosure("+919876543210", context);
    const second = encryptContactDisclosure("+919876543210", context);

    expect(first.encryptionKeyVersion).toBe(2);
    expect(first.encryptionIv).toHaveLength(12);
    expect(first.encryptionTag).toHaveLength(16);
    expect(first.encryptionIv.equals(second.encryptionIv)).toBe(false);
    expect(first.encryptedValue.toString("utf8")).not.toContain("9876543210");
    expect(decryptContactDisclosure(first, context)).toBe("+919876543210");
  });

  it("fails closed for tag tampering, the wrong key, and unknown versions", () => {
    const encrypted = encryptContactDisclosure("seller@example.com", {
      ...context,
      channel: "EMAIL",
    });
    const badTag = Buffer.from(encrypted.encryptionTag);
    badTag[0] ^= 0xff;
    expect(() =>
      decryptContactDisclosure(
        { ...encrypted, encryptionTag: badTag },
        { ...context, channel: "EMAIL" }
      )
    ).toThrow(ContactDisclosureCryptoError);

    process.env.CONTACT_DISCLOSURE_KEYS = `2:${KEY_ONE}`;
    expect(() =>
      decryptContactDisclosure(encrypted, { ...context, channel: "EMAIL" })
    ).toThrow(ContactDisclosureCryptoError);

    process.env.CONTACT_DISCLOSURE_KEYS = `1:${KEY_ONE}`;
    expect(() =>
      decryptContactDisclosure(encrypted, { ...context, channel: "EMAIL" })
    ).toThrow(ContactDisclosureCryptoError);
  });

  it("rejects cross-request and cross-participant ciphertext substitution", () => {
    const encrypted = encryptContactDisclosure("+14155550123", context);
    expect(() =>
      decryptContactDisclosure(encrypted, {
        ...context,
        requestId: "creq_other_99999",
      })
    ).toThrow(ContactDisclosureCryptoError);
    expect(() =>
      decryptContactDisclosure(encrypted, {
        ...context,
        buyerId: "usr_other_buyer",
      })
    ).toThrow(ContactDisclosureCryptoError);
  });

  it("rejects missing and malformed key configuration without exposing key material", () => {
    delete process.env.CONTACT_DISCLOSURE_KEYS;
    expect(() => encryptContactDisclosure("+14155550123", context)).toThrow(
      "Contact disclosure encryption is unavailable."
    );

    process.env.CONTACT_DISCLOSURE_KEYS = "1:not-a-32-byte-key";
    expect(() => encryptContactDisclosure("+14155550123", context)).toThrow(
      ContactDisclosureCryptoError
    );
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { ContactDisclosurePanel } from "@/components/contact-requests/ContactDisclosurePanel";
import {
  recoverRevocationState,
  revealContactDisclosure,
  revokeContactDisclosureAccess,
  validateContactValue,
  validateSafeContactLink,
} from "@/lib/contact-disclosure-ui";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Day 5 Phase D3 contact validation and safe links", () => {
  it("requires blank-safe, channel-specific contact values", () => {
    expect(validateContactValue("WHATSAPP", "")).toMatchObject({ valid: false });
    expect(validateContactValue("PHONE", "9876543210")).toMatchObject({
      valid: false,
    });
    expect(validateContactValue("WHATSAPP", " +919876543210 ")).toEqual({
      valid: true,
      value: "+919876543210",
    });
    expect(validateContactValue("EMAIL", "seller@example.com")).toEqual({
      valid: true,
      value: "seller@example.com",
    });
    expect(validateContactValue("EMAIL", "seller@example.com\nBcc:x@y.test")).toMatchObject({
      valid: false,
    });
  });

  it("accepts only exact channel-bound links and rejects executable URLs", () => {
    expect(
      validateSafeContactLink("PHONE", "+919876543210", "tel:+919876543210")
    ).toBe(true);
    expect(
      validateSafeContactLink(
        "WHATSAPP",
        "+919876543210",
        "https://wa.me/919876543210"
      )
    ).toBe(true);
    expect(
      validateSafeContactLink(
        "EMAIL",
        "seller+market@example.com",
        "mailto:seller%2Bmarket%40example.com"
      )
    ).toBe(true);
    expect(
      validateSafeContactLink("PHONE", "+919876543210", "javascript:alert(1)")
    ).toBe(false);
    expect(
      validateSafeContactLink(
        "WHATSAPP",
        "+919876543210",
        "https://evil.example/919876543210"
      )
    ).toBe(false);
  });
});

describe("Day 5 Phase D3 intentional reveal", () => {
  it("does not fetch plaintext or render a contact value in initial SSR output", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const html = renderToStaticMarkup(
      React.createElement(ContactDisclosurePanel, {
        requestId: "creq_1234567890",
        status: "AVAILABLE",
        channel: "WHATSAPP",
        consentedAt: "2026-11-28T12:30:00.000Z",
        viewerRole: "BUYER",
        listingStatus: "ACTIVE",
        message: "Contact can be intentionally revealed.",
      })
    );

    expect(html).toContain("Reveal Contact");
    expect(html).toContain("Shared WhatsApp");
    expect(html).not.toContain("+919876543210");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns a validated disclosure only from the no-store reveal endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          contactDisclosure: {
            channel: "PHONE",
            value: "+919876543210",
            href: "tel:+919876543210",
            consentedAt: "2026-11-28T12:30:00.000Z",
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await revealContactDisclosure("creq_1234567890");
    expect(result).toEqual({
      ok: true,
      disclosure: {
        channel: "PHONE",
        value: "+919876543210",
        href: "tel:+919876543210",
        consentedAt: "2026-11-28T12:30:00.000Z",
      },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/contact-requests/creq_1234567890/contact-disclosure",
      expect.objectContaining({ method: "GET", cache: "no-store" })
    );
  });

  it("rejects unsafe response links and sanitizes server failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            contactDisclosure: {
              channel: "PHONE",
              value: "+919876543210",
              href: "javascript:alert(1)",
              consentedAt: "2026-11-28T12:30:00.000Z",
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "postgresql://secret@internal" }), {
          status: 500,
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    const unsafe = await revealContactDisclosure("creq_1234567890");
    expect(unsafe).toMatchObject({ ok: false, status: 0 });
    if (!unsafe.ok) expect(unsafe.error).not.toContain("javascript");

    const failed = await revealContactDisclosure("creq_1234567890");
    expect(failed).toMatchObject({
      ok: false,
      status: 500,
      error: "Unable to reveal contact information.",
    });
  });

  it("shows a bounded rate-limit retry message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Too many reveal attempts." }), {
          status: 429,
          headers: { "Retry-After": "42" },
        })
      )
    );

    const result = await revealContactDisclosure("creq_1234567890");
    expect(result).toMatchObject({ ok: false, status: 429 });
    if (!result.ok) expect(result.error).toContain("42 seconds");
  });
});

describe("Day 5 Phase D3 terminal revocation", () => {
  it("confirms a metadata-only revocation response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          contactDisclosure: {
            status: "REVOKED",
            canRevealContact: false,
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(revokeContactDisclosureAccess("creq_1234567890")).resolves.toEqual({
      ok: true,
      status: 200,
      confirmedRevoked: true,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/contact-requests/creq_1234567890/contact-disclosure",
      { method: "DELETE" }
    );
  });

  it("recovers an ambiguous revocation only from confirmed server state", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network interrupted"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            contactRequest: {
              status: "ACCEPTED",
              contactDisclosure: { status: "REVOKED" },
            },
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(revokeContactDisclosureAccess("creq_1234567890")).resolves.toEqual({
      ok: true,
      status: 200,
      confirmedRevoked: true,
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/contact-requests/creq_1234567890",
      { cache: "no-store" }
    );
  });

  it("does not infer revocation from an accepted request with active disclosure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            contactRequest: {
              status: "ACCEPTED",
              contactDisclosure: { status: "AVAILABLE" },
            },
          }),
          { status: 200 }
        )
      )
    );

    const result = await recoverRevocationState("creq_1234567890");
    expect(result).toMatchObject({ ok: false, status: 200 });
  });
});

describe("Day 5 Phase D3 client memory and interaction guards", () => {
  it("keeps plaintext ephemeral and guards copy, hide, revoke, and late responses", () => {
    const source = fs.readFileSync(
      path.join(
        process.cwd(),
        "src/components/contact-requests/ContactDisclosurePanel.tsx"
      ),
      "utf8"
    );

    expect(source).toContain("revealGenerationRef.current += 1");
    expect(source).toContain("controller.signal.aborted");
    expect(source).toContain("revealControllerRef.current?.abort()");
    expect(source).toContain("setRevealed(null)");
    expect(source).toContain("navigator.clipboard.writeText");
    expect(source).toContain("Hide Contact");
    expect(source).toContain("revokeInFlightRef.current");
    expect(source).toContain("Revoke contact access?");
    expect(source).toContain("cannot be remotely erased");
    expect(source).not.toContain("localStorage");
    expect(source).not.toContain("sessionStorage");
  });
});

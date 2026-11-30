// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimDisclosurePanel } from "@/components/claims/ClaimDisclosurePanel";
import { ClaimSession } from "@/components/claims/ClaimSession";

const session = vi.hoisted(() => ({
  state: { data: { user: { id: "finder" }, session: { id: "session-a" } } },
  notify: () => {},
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: {
      get: () => session.state,
      subscribe: (fn: () => void) => {
        session.notify = fn;
        return () => {};
      },
    },
  },
}));

const fetchMock = vi.fn();
const clipboard = vi.fn();
let root: Root;
const claimId = "claim12345";
const contact = "+919876543210";

function metadata(status = "AVAILABLE", overrides: Record<string, unknown> = {}) {
  return Response.json({
    contactDisclosure: {
      status,
      channel: status === "NOT_SHARED" ? null : "WHATSAPP",
      consentedAt: status === "NOT_SHARED" ? null : "2026-11-29T12:00:00.000Z",
      expiresAt: status === "NOT_SHARED" ? null : "2026-12-06T12:00:00.000Z",
      revokedAt: status === "REVOKED" ? "2026-11-30T12:00:00.000Z" : null,
      canReveal: status === "AVAILABLE",
      canShare: status === "NOT_SHARED",
      canRevoke: status === "AVAILABLE",
      ...overrides,
    },
  });
}

function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!found) throw new Error(`Missing button ${name}`);
  return found as HTMLButtonElement;
}

async function click(name: string) {
  await act(async () => button(name).click());
}

async function renderPanel() {
  await act(async () => {
    root.render(
      <ClaimSession viewerId="finder">
        <ClaimDisclosurePanel claimId={claimId} viewerId="finder" />
      </ClaimSession>,
    );
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: clipboard.mockReset().mockResolvedValue(undefined) },
  });
  session.state = {
    data: { user: { id: "finder" }, session: { id: "session-a" } },
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("claim recovery contact controls in a simulated DOM", () => {
  it("loads metadata without plaintext, then reveals, copies and hides on demand", async () => {
    fetchMock
      .mockResolvedValueOnce(metadata())
      .mockResolvedValueOnce(
        Response.json({
          contactDisclosure: {
            channel: "WHATSAPP",
            value: contact,
            href: "https://wa.me/919876543210",
            consentedAt: "2026-11-29T12:00:00.000Z",
            expiresAt: "2026-12-06T12:00:00.000Z",
          },
        }),
      );
    await renderPanel();
    expect(fetchMock.mock.calls[0][0]).toContain("?mode=metadata");
    expect(document.body.textContent).not.toContain(contact);
    await click("Reveal Contact");
    expect(document.body.textContent).toContain(contact);
    await click("Copy");
    expect(clipboard).toHaveBeenCalledWith(contact);
    await click("Hide");
    expect(document.body.textContent).not.toContain(contact);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aborts a reveal and prevents a late response from crossing an account change", async () => {
    let finish!: (response: Response) => void;
    fetchMock
      .mockResolvedValueOnce(metadata())
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => { finish = resolve; }),
      );
    await renderPanel();
    await act(async () => button("Reveal Contact").click());
    const revealSignal = fetchMock.mock.calls[1][1].signal as AbortSignal;
    await act(async () => {
      session.state = {
        data: { user: { id: "other" }, session: { id: "session-b" } },
      };
      session.notify();
    });
    expect(revealSignal.aborted).toBe(true);
    await act(async () => finish(Response.json({ contactDisclosure: { channel: "WHATSAPP", value: contact, href: "https://wa.me/919876543210", consentedAt: "2026-11-29T12:00:00.000Z", expiresAt: "2026-12-06T12:00:00.000Z" } })));
    expect(document.body.textContent).not.toContain(contact);
  });

  it("aborts authoritative recovery so stale metadata cannot cross an account change", async () => {
    let finishRecovery!: (response: Response) => void;
    fetchMock
      .mockResolvedValueOnce(metadata())
      .mockRejectedValueOnce(new TypeError("interrupted"))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishRecovery = resolve;
          }),
      );
    await renderPanel();
    await click("Reveal Contact");
    const recoverySignal = fetchMock.mock.calls[2][1].signal as AbortSignal;
    await act(async () => {
      session.state = {
        data: { user: { id: "other" }, session: { id: "session-b" } },
      };
      session.notify();
    });
    expect(recoverySignal.aborted).toBe(true);
    await act(async () => finishRecovery(metadata("REVOKED")));
    expect(document.body.textContent).not.toContain(contact);
  });

  it("starts blank and unchecked, requires consent, and prevents duplicate sharing", async () => {
    fetchMock
      .mockResolvedValueOnce(metadata("NOT_SHARED"))
      .mockResolvedValueOnce(metadata("AVAILABLE"));
    await renderPanel();
    await click("Share Contact");
    const input = document.querySelector<HTMLInputElement>('input[placeholder="+919876543210"]')!;
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(input.value).toBe("");
    expect(checkbox.checked).toBe(false);
    expect(button("Confirm Sharing").disabled).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, contact);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      checkbox.click();
    });
    expect(button("Confirm Sharing").disabled).toBe(false);
    await act(async () => {
      const submit = button("Confirm Sharing");
      submit.click();
      submit.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ channel: "WHATSAPP", value: contact, consent: true }),
    });
    expect(document.body.textContent).not.toContain(contact);
  });
});

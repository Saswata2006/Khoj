// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimReview } from "@/components/claims/ClaimReview";
import { ClaimSubmission } from "@/components/claims/ClaimSubmission";

const session = vi.hoisted(() => ({
  state: { data: { user: { id: "member" }, session: { id: "session" } } },
  notify: () => {},
}));
const refresh = vi.hoisted(() => vi.fn());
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
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const fetchMock = vi.fn();
let root: Root;
const proof = "The watch clasp has a hand-etched blue star.";
const summary = {
  id: "claim12345",
  claimantId: "member",
  reporter: { id: "member" },
  viewerRole: "REPORTER",
  listing: { status: "ACTIVE" },
  status: "PENDING",
  lifecycle: { canDecide: true, message: "Awaiting review" },
};
const response = (claim: unknown) => Response.json({ claim });
function button(name: string) {
  const el = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === name,
  );
  if (!el) throw new Error("Missing button " + name);
  return el;
}
async function click(name: string) {
  await act(async () => button(name).click());
}
async function renderReview() {
  await act(async () =>
    root.render(
      <ClaimReview id={summary.id} viewerId="member" title="Silver watch" />,
    ),
  );
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  refresh.mockClear();
  session.state = {
    data: { user: { id: "member" }, session: { id: "session" } },
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("claim controls in a simulated DOM", () => {
  it("checks scoped status first, validates trimmed evidence and guards double submission", async () => {
    fetchMock.mockResolvedValueOnce(response(null));
    await act(async () =>
      root.render(
        <ClaimSubmission viewerId="member" postId="found12345" active />,
      ),
    );
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/lost-found/found12345/claims",
    );
    await click("Submit ownership claim");
    expect(button("Submit claim").disabled).toBe(true);
    expect(document.body.textContent).toContain(
      "government identification numbers",
    );
    const input = document.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, proof);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(button("Submit claim").disabled).toBe(false);
    fetchMock.mockResolvedValueOnce(
      response({ ...summary, viewerRole: "CLAIMANT" }),
    );
    await act(async () => {
      const submit = button("Submit claim");
      submit.click();
      submit.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ proof }),
    });
    expect(document.body.textContent).toContain("PENDING");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("loads proof only on open and clears it when the signed-in account changes", async () => {
    await renderReview();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(response({ ...summary, proof }));
    await click("View claim details");
    expect(document.body.textContent).toContain(proof);
    await act(async () => {
      session.state = {
        data: { user: { id: "other" }, session: { id: "other-session" } },
      };
      session.notify();
    });
    expect(document.body.textContent).not.toContain(proof);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("ignores a late detail response after closing", async () => {
    let finish!: (r: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    await renderReview();
    await click("View claim details");
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!
        .click(),
    );
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => finish(response({ ...summary, proof })));
    expect(document.body.textContent).not.toContain(proof);
  });

  it("confirms reporter decisions and recovers the actual opposite result after interruption", async () => {
    fetchMock
      .mockResolvedValueOnce(response({ ...summary, proof }))
      .mockRejectedValueOnce(new TypeError("interrupted"))
      .mockResolvedValueOnce(
        response({
          ...summary,
          proof,
          status: "REJECTED",
          lifecycle: { canDecide: false, message: "Declined" },
        }),
      );
    await renderReview();
    await click("View claim details");
    await click("Approve claim");
    expect(document.body.textContent).toContain(
      "Other pending claims will be rejected",
    );
    await act(async () => {
      const confirm = button("Confirm decision");
      confirm.click();
      confirm.click();
    });
    expect(fetchMock.mock.calls.map((c) => c[1].method)).toEqual([
      "GET",
      "PATCH",
      "GET",
    ]);
    expect(document.body.textContent).toContain("Current status: REJECTED");
    expect(refresh).toHaveBeenCalled();
  });

  it("shows authoritative decision timestamps and preserves honest legacy null copy", async () => {
    fetchMock.mockResolvedValueOnce(
      response({
        ...summary,
        proof,
        status: "APPROVED",
        decidedAt: "2026-11-30T08:30:00.000Z",
        lifecycle: { canDecide: false, message: "Approved" },
      }),
    );
    await renderReview();
    await click("View claim details");
    expect(document.body.textContent).toContain("Decided");
    expect(document.body.textContent).not.toContain(
      "Decision time was not recorded",
    );

    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!
        .click(),
    );
    fetchMock.mockResolvedValueOnce(
      response({
        ...summary,
        proof,
        status: "REJECTED",
        decidedAt: null,
        lifecycle: { canDecide: false, message: "Declined" },
      }),
    );
    await click("View claim details");
    expect(document.body.textContent).toContain(
      "Decision time was not recorded",
    );
  });

  it.each([
    ["CLAIMANT", true],
    ["REPORTER", false],
  ])(
    "hides decisions for role %s and canDecide %s",
    async (viewerRole, canDecide) => {
      fetchMock.mockResolvedValueOnce(
        response({
          ...summary,
          viewerRole,
          proof,
          lifecycle: { canDecide, message: "Review status" },
        }),
      );
      await renderReview();
      await click("View claim details");
      expect(document.body.textContent).toContain(proof);
      expect(document.body.textContent).not.toContain("Approve claim");
    },
  );
});

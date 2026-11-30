"use client";
import { Fragment, useSyncExternalStore, type ReactNode } from "react";
import { authClient } from "@/lib/auth-client";

function subscribe(notify: () => void) {
  return authClient.useSession.subscribe(notify);
}

function snapshot() {
  const state = authClient.useSession.get();
  return state.error ? null : state.data;
}

export function ClaimSession({
  viewerId,
  children,
  allowServerSummary = false,
}: {
  viewerId: string;
  children: ReactNode;
  allowServerSummary?: boolean;
}) {
  const session = useSyncExternalStore(subscribe, snapshot, () => undefined);
  if (session === undefined && allowServerSummary) return children;
  if (session === undefined)
    return <p role="status">Checking your claim access…</p>;
  if (session?.user.id !== viewerId)
    return (
      <p role="status">
        Checking account access. Refresh this page if your account has changed.
      </p>
    );
  return <Fragment key={session.session.id}>{children}</Fragment>;
}

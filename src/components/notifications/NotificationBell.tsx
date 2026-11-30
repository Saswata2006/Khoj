"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Bell,
  Inbox,
  RefreshCw,
} from "lucide-react";
import type { NotificationsFeedResponseDTO } from "@/lib/notifications/registry";
import { fetchNotificationsFeed } from "@/lib/notifications-ui";
import { BELL_NOTIFICATIONS_LIMIT } from "@/lib/validators/notification";
import { NotificationFeedList } from "@/components/notifications/NotificationFeedList";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

interface NotificationBellProps {
  open?: boolean;
  onOpenChange?: (nextOpen: boolean) => void;
  userId: string;
}

export function NotificationBell({
  open: controlledOpen,
  onOpenChange,
  userId,
}: NotificationBellProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const panelId = useId();

  const [feedState, setFeedState] = useState<{
    ownerUserId: string;
    data: NotificationsFeedResponseDTO;
  } | null>(null);
  const [loadingUserId, setLoadingUserId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{
    ownerUserId: string;
    message: string;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const feed = feedState?.ownerUserId === userId ? feedState.data : null;
  const errorMessage =
    errorState?.ownerUserId === userId ? errorState.message : null;
  const loading = loadingUserId === userId || (!feed && !errorMessage);

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange]
  );

  const loadFeed = useCallback(async () => {
    const requestUserId = userId;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoadingUserId(requestUserId);
    setErrorState((prev) =>
      prev?.ownerUserId === requestUserId ? null : prev
    );

    try {
      const result = await fetchNotificationsFeed({
        page: 1,
        limit: BELL_NOTIFICATIONS_LIMIT,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (result.ok) {
        setFeedState({ ownerUserId: requestUserId, data: result.data });
      } else {
        setErrorState({ ownerUserId: requestUserId, message: result.message });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setErrorState({
        ownerUserId: requestUserId,
        message: "Unable to load notifications right now.",
      });
    } finally {
      if (!controller.signal.aborted) {
        setLoadingUserId((prev) => (prev === requestUserId ? null : prev));
      }
    }
  }, [userId]);

  useEffect(() => {
    const requestUserId = userId;
    const controller = new AbortController();
    abortRef.current = controller;

    fetchNotificationsFeed({
      page: 1,
      limit: BELL_NOTIFICATIONS_LIMIT,
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok) {
          setFeedState({ ownerUserId: requestUserId, data: result.data });
          setErrorState((prev) =>
            prev?.ownerUserId === requestUserId ? null : prev
          );
        } else {
          setErrorState({
            ownerUserId: requestUserId,
            message: result.message,
          });
        }
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setErrorState({
          ownerUserId: requestUserId,
          message: "Unable to load notifications right now.",
        });
      });

    return () => {
      controller.abort();
    };
  }, [userId]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen, setOpen]);

  const pendingIncomingCount =
    feed?.pendingActions?.total ?? feed?.pendingIncomingCount ?? 0;
  const triggerAriaLabel =
    pendingIncomingCount > 0
      ? `Notifications, ${pendingIncomingCount} pending ${pendingIncomingCount === 1 ? "action" : "actions"}`
      : "Notifications";

  const handleToggle = () => {
    const nextOpen = !isOpen;
    setOpen(nextOpen);
    if (nextOpen) {
      void loadFeed();
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={triggerAriaLabel}
        title={
          pendingIncomingCount > 0
            ? `${pendingIncomingCount} pending ${pendingIncomingCount === 1 ? "action" : "actions"}`
            : "Activity notifications"
        }
        className={cn(
          "relative inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#27272A] bg-[#141418] text-[#A1A1AA] transition-colors hover:border-[#3F3F46] hover:bg-[#18181B] hover:text-[#FAFAFA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]",
          isOpen && "border-[#10B981]/50 bg-[#18181B] text-[#FAFAFA]"
        )}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {pendingIncomingCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 flex min-w-4 h-4 items-center justify-center rounded-full border border-[#0C0C0F] bg-[#F59E0B] px-1 font-mono text-[9px] font-bold leading-none text-[#09090B]"
          >
            {pendingIncomingCount > 99 ? "99+" : pendingIncomingCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Recent account activity"
          className="absolute right-0 mt-2 w-[calc(100vw-2rem)] max-w-sm sm:w-96 origin-top-right rounded-2xl border border-[#27272A] bg-[#141418] p-3 shadow-2xl surface-specular z-50"
        >
          <div className="flex items-start justify-between gap-3 border-b border-[#27272A] pb-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-heading text-sm font-semibold text-[#FAFAFA]">
                  Notifications
                </h2>
                {pendingIncomingCount > 0 && (
                  <span className="rounded-full border border-[#F59E0B]/30 bg-[#F59E0B]/12 px-2 py-0.5 font-mono text-[10px] font-medium text-[#FBBF24]">
                    {pendingIncomingCount} pending{" "}
                    {pendingIncomingCount === 1 ? "action" : "actions"}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#71717A]">
                Marketplace and lost &amp; found activity
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadFeed()}
              disabled={loading}
              aria-label="Refresh notifications"
              title="Refresh activity"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#27272A] bg-[#18181B] text-[#A1A1AA] transition-colors hover:border-[#3F3F46] hover:text-[#FAFAFA] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", loading && "animate-spin")}
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="max-h-96 overflow-y-auto py-2">
            {loading && !feed ? (
              <div className="space-y-2 py-1" aria-label="Loading notifications">
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
              </div>
            ) : errorMessage && !feed ? (
              <div
                role="alert"
                className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-3.5 text-center"
              >
                <AlertCircle
                  className="mx-auto h-5 w-5 text-[#FCA5A5]"
                  aria-hidden="true"
                />
                <p className="mt-1.5 text-xs font-medium text-[#FAFAFA]">
                  Could not load activity
                </p>
                <p className="mt-0.5 text-[11px] text-[#FCA5A5]">
                  {errorMessage}
                </p>
                <button
                  type="button"
                  onClick={() => void loadFeed()}
                  className="mt-2.5 inline-flex items-center gap-1 rounded-lg border border-[#27272A] bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-[#FAFAFA] hover:border-[#3F3F46]"
                >
                  Try again
                </button>
              </div>
            ) : !feed || feed.notifications.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#3F3F46] bg-[#111113] px-4 py-6 text-center">
                <Inbox
                  className="mx-auto h-5 w-5 text-[#71717A]"
                  aria-hidden="true"
                />
                <p className="mt-2 text-xs font-medium text-[#FAFAFA]">
                  No activity yet
                </p>
                <p className="mt-1 text-[11px] text-[#A1A1AA]">
                  Contact requests and ownership claim updates will appear here.
                </p>
              </div>
            ) : (
              <>
                {errorMessage && (
                  <p
                    role="status"
                    className="mb-2 rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2.5 py-1.5 text-[11px] text-[#FBBF24]"
                  >
                    Refresh failed: {errorMessage}
                  </p>
                )}
                <NotificationFeedList
                  items={feed.notifications}
                  variant="compact"
                  onItemSelect={() => setOpen(false)}
                />
              </>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[#27272A] pt-2.5">
            <div className="flex items-center gap-3">
              <Link
                href="/dashboard/contact-requests"
                onClick={() => setOpen(false)}
                className="text-[11px] font-medium text-[#A1A1AA] transition-colors hover:text-[#FAFAFA]"
              >
                Contact Requests
              </Link>
              <Link
                href="/dashboard/claims"
                onClick={() => setOpen(false)}
                className="text-[11px] font-medium text-[#A1A1AA] transition-colors hover:text-[#FAFAFA]"
              >
                Claims
              </Link>
            </div>
            <Link
              href="/dashboard/notifications"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#34D399] transition-colors hover:text-[#6EE7B7]"
            >
              <span>View All</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

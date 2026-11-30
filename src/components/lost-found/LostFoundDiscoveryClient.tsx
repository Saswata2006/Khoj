"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Compass,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  SearchX,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  buildLostFoundHref,
  CATEGORY_LIST,
  getCategoryLabel,
  type CloudinaryDeliveryPolicy,
  type LostFoundCardClientDTO,
  type LostFoundDiscoveryState,
  type LostFoundPaginationMeta,
  type LostFoundPublicStatusFilter,
  type LostFoundSortOption,
  type LostFoundTypeFilter,
} from "@/lib/lost-found-ui";
import { cn } from "@/lib/utils";
import { LostFoundCard } from "@/components/lost-found/LostFoundCard";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

export interface LostFoundDiscoveryClientProps {
  appliedState: LostFoundDiscoveryState;
  appliedQueryString: string;
  posts: LostFoundCardClientDTO[];
  pagination: LostFoundPaginationMeta | null;
  loadError: string | null;
  queryWarnings?: string[];
  deliveryPolicy?: CloudinaryDeliveryPolicy;
}

const TYPE_TABS: Array<{ value: LostFoundTypeFilter; label: string }> = [
  { value: "ALL", label: "All Items" },
  { value: "LOST", label: "Lost Items" },
  { value: "FOUND", label: "Found Items" },
];

export function LostFoundDiscoveryClient({
  appliedState,
  appliedQueryString,
  posts,
  pagination,
  loadError,
  queryWarnings = [],
  deliveryPolicy,
}: LostFoundDiscoveryClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const [draftQ, setDraftQ] = useState<{ syncedKey: string; value: string }>({
    syncedKey: appliedQueryString,
    value: appliedState.q,
  });
  const [draftLocation, setDraftLocation] = useState<{
    syncedKey: string;
    value: string;
  }>({
    syncedKey: appliedQueryString,
    value: appliedState.location,
  });

  const searchInputValue =
    draftQ.syncedKey === appliedQueryString ? draftQ.value : appliedState.q;
  const locationInputValue =
    draftLocation.syncedKey === appliedQueryString
      ? draftLocation.value
      : appliedState.location;

  const navigateWithPatch = (patch: Partial<LostFoundDiscoveryState>) => {
    const href = buildLostFoundHref(appliedState, patch);
    setMobileSheetOpen(false);
    startTransition(() => {
      router.push(href);
    });
  };

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    navigateWithPatch({ q: searchInputValue.trim() });
  };

  const handleLocationApply = (event: FormEvent) => {
    event.preventDefault();
    navigateWithPatch({ location: locationInputValue.trim() });
  };

  const hasFilters = Boolean(
    appliedState.q ||
      appliedState.type !== "ALL" ||
      appliedState.category ||
      appliedState.location ||
      appliedState.status !== "ACTIVE" ||
      appliedState.sort !== "newest"
  );

  const activeFilterCount =
    (appliedState.category ? 1 : 0) +
    (appliedState.location ? 1 : 0) +
    (appliedState.status !== "ACTIVE" ? 1 : 0);

  const renderFilterForm = () => (
    <div className="space-y-5">
      <div className="space-y-2">
        <label
          htmlFor="lf-filter-status"
          className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]"
        >
          Post Status
        </label>
        <div
          id="lf-filter-status"
          className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#27272A] bg-[#09090B] p-1"
        >
          {(["ACTIVE", "RESOLVED"] as LostFoundPublicStatusFilter[]).map(
            (st) => {
              const selected = appliedState.status === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => navigateWithPatch({ status: st })}
                  aria-pressed={selected}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
                    selected
                      ? "bg-[#18181B] text-[#FAFAFA] border border-[#3F3F46]"
                      : "text-[#A1A1AA] hover:text-[#FAFAFA]"
                  )}
                >
                  {st === "ACTIVE" ? "Active" : "Resolved"}
                </button>
              );
            }
          )}
        </div>
      </div>

      <div className="space-y-2">
        <label
          htmlFor="lf-filter-category"
          className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]"
        >
          Category
        </label>
        <Select
          id="lf-filter-category"
          value={appliedState.category}
          onChange={(e) =>
            navigateWithPatch({
              category: e.target.value as LostFoundDiscoveryState["category"],
            })
          }
        >
          <option value="">All Categories</option>
          {CATEGORY_LIST.map((cat) => (
            <option key={cat.value} value={cat.value}>
              {cat.label}
            </option>
          ))}
        </Select>
      </div>

      <form onSubmit={handleLocationApply} className="space-y-2">
        <label
          htmlFor="lf-filter-location"
          className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]"
        >
          General Area / Campus Spot
        </label>
        <div className="flex gap-1.5">
          <Input
            id="lf-filter-location"
            value={locationInputValue}
            maxLength={120}
            onChange={(e) =>
              setDraftLocation({
                syncedKey: appliedQueryString,
                value: e.target.value,
              })
            }
            placeholder="e.g. Library, Block B"
          />
          <Button type="submit" variant="outline" size="sm">
            Apply
          </Button>
        </div>
      </form>

      {hasFilters && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            navigateWithPatch({
              q: "",
              type: "ALL",
              category: "",
              location: "",
              status: "ACTIVE",
              sort: "newest",
            })
          }
          className="w-full justify-center gap-1.5 text-xs text-[#A1A1AA] hover:text-[#FAFAFA]"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset All Filters</span>
        </Button>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Type Tabs + Search + Sort Bar */}
      <div className="space-y-3 rounded-2xl border border-[#27272A] bg-[#111113] p-4 surface-specular">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div
            role="tablist"
            aria-label="Lost and Found post type"
            className="grid grid-cols-3 gap-1 rounded-xl bg-[#09090B] p-1 lg:w-auto"
          >
            {TYPE_TABS.map((tab) => {
              const selected = appliedState.type === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => navigateWithPatch({ type: tab.value })}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]",
                    selected && tab.value === "LOST"
                      ? "border-[#F59E0B]/35 bg-[#F59E0B]/15 text-[#FBBF24]"
                      : selected && tab.value === "FOUND"
                        ? "border-[#10B981]/35 bg-[#10B981]/15 text-[#34D399]"
                        : selected
                          ? "border-[#3F3F46] bg-[#18181B] text-[#FAFAFA]"
                          : "border-transparent text-[#A1A1AA] hover:text-[#FAFAFA]"
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center lg:max-w-2xl">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 flex gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  aria-label="Search lost and found items"
                  placeholder="Search items, landmarks, descriptions..."
                  maxLength={100}
                  value={searchInputValue}
                  onChange={(e) =>
                    setDraftQ({
                      syncedKey: appliedQueryString,
                      value: e.target.value,
                    })
                  }
                  className="pl-9 pr-8"
                />
                {searchInputValue && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setDraftQ({ syncedKey: appliedQueryString, value: "" });
                      if (appliedState.q) navigateWithPatch({ q: "" });
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#FAFAFA]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <Button type="submit" variant="outline" size="default">
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <span>Search</span>
                )}
              </Button>
            </form>

            <div className="flex items-center gap-2">
              <Select
                aria-label="Sort posts"
                value={appliedState.sort}
                onChange={(e) =>
                  navigateWithPatch({
                    sort: e.target.value as LostFoundSortOption,
                  })
                }
                className="w-full sm:w-36"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </Select>

              <Sheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen}>
                <SheetTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="default"
                      className="lg:hidden gap-1.5"
                    />
                  }
                >
                  <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                  <span>Filters</span>
                  {activeFilterCount > 0 && (
                    <Badge variant="accent" className="px-1.5 text-[10px]">
                      {activeFilterCount}
                    </Badge>
                  )}
                </SheetTrigger>
                <SheetContent side="left" className="bg-[#111113] border-[#27272A]">
                  <SheetHeader>
                    <SheetTitle>Filter Lost &amp; Found</SheetTitle>
                    <SheetDescription>
                      Narrow posts by status, category, or general area.
                    </SheetDescription>
                  </SheetHeader>
                  <div className="p-4">{renderFilterForm()}</div>
                </SheetContent>
              </Sheet>
            </div>
          </div>
        </div>

        {/* Applied Filter Chips */}
        {hasFilters && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[#27272A] pt-3">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              Active filters:
            </span>
            {appliedState.type !== "ALL" && (
              <button
                type="button"
                onClick={() => navigateWithPatch({ type: "ALL" })}
                className="inline-flex items-center gap-1 rounded-full border border-[#27272A] bg-[#18181B] px-2.5 py-0.5 text-xs text-[#FAFAFA] hover:border-[#3F3F46]"
              >
                <span>Type: {appliedState.type}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedState.q && (
              <button
                type="button"
                onClick={() => navigateWithPatch({ q: "" })}
                className="inline-flex items-center gap-1 rounded-full border border-[#27272A] bg-[#18181B] px-2.5 py-0.5 text-xs text-[#FAFAFA] hover:border-[#3F3F46]"
              >
                <span>Keyword: {appliedState.q}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedState.category && (
              <button
                type="button"
                onClick={() => navigateWithPatch({ category: "" })}
                className="inline-flex items-center gap-1 rounded-full border border-[#27272A] bg-[#18181B] px-2.5 py-0.5 text-xs text-[#FAFAFA] hover:border-[#3F3F46]"
              >
                <span>{getCategoryLabel(appliedState.category)}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedState.location && (
              <button
                type="button"
                onClick={() => navigateWithPatch({ location: "" })}
                className="inline-flex items-center gap-1 rounded-full border border-[#27272A] bg-[#18181B] px-2.5 py-0.5 text-xs text-[#FAFAFA] hover:border-[#3F3F46]"
              >
                <MapPin className="h-3 w-3 text-[#71717A]" />
                <span>{appliedState.location}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedState.status !== "ACTIVE" && (
              <button
                type="button"
                onClick={() => navigateWithPatch({ status: "ACTIVE" })}
                className="inline-flex items-center gap-1 rounded-full border border-[#27272A] bg-[#18181B] px-2.5 py-0.5 text-xs text-[#FAFAFA] hover:border-[#3F3F46]"
              >
                <span>Status: {appliedState.status}</span>
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {queryWarnings.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-2.5 text-xs text-[#FBBF24]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{queryWarnings.join(" ")}</span>
        </div>
      )}

      {/* Main Grid: Desktop Sidebar + Results */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start">
        <aside
          aria-label="Lost and Found filters"
          className="hidden lg:block sticky top-24 rounded-2xl border border-[#27272A] bg-[#111113] p-5 surface-specular"
        >
          <h2 className="mb-4 font-heading text-sm font-semibold text-[#FAFAFA]">
            Filter Posts
          </h2>
          {renderFilterForm()}
        </aside>

        <div className="space-y-4">
          {pagination && !loadError && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
              <span>
                Showing {posts.length} of {pagination.total}{" "}
                {pagination.total === 1 ? "post" : "posts"}
              </span>
              {isPending && (
                <span className="inline-flex items-center gap-1.5 text-[#34D399]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Updating results...</span>
                </span>
              )}
            </div>
          )}

          {loadError ? (
            <div
              role="alert"
              className="rounded-2xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-6 text-center"
            >
              <AlertCircle
                className="mx-auto h-6 w-6 text-[#FCA5A5]"
                aria-hidden="true"
              />
              <h2 className="mt-3 font-semibold text-[#FAFAFA]">
                Lost &amp; Found feed unavailable
              </h2>
              <p className="mx-auto mt-1 max-w-lg text-sm text-[#FCA5A5]">
                {loadError}
              </p>
            </div>
          ) : isPending ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <Skeleton key={idx} className="h-72 w-full rounded-2xl" />
              ))}
            </div>
          ) : posts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#3F3F46] bg-[#111113] px-6 py-12 text-center">
              {hasFilters ? (
                <>
                  <SearchX
                    className="mx-auto h-7 w-7 text-[#71717A]"
                    aria-hidden="true"
                  />
                  <h2 className="mt-3 font-semibold text-[#FAFAFA]">
                    No matching Lost &amp; Found posts
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-sm text-[#A1A1AA]">
                    Try broadening your keyword search, location filter, or
                    switching between Active and Resolved posts.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        navigateWithPatch({
                          q: "",
                          type: "ALL",
                          category: "",
                          location: "",
                          status: "ACTIVE",
                          sort: "newest",
                        })
                      }
                    >
                      Clear All Filters
                    </Button>
                    <Link
                      href="/lost-found/create"
                      className={buttonVariants({ variant: "accent", size: "sm" })}
                    >
                      Post Lost or Found Item
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  <Compass
                    className="mx-auto h-7 w-7 text-[#71717A]"
                    aria-hidden="true"
                  />
                  <h2 className="mt-3 font-semibold text-[#FAFAFA]">
                    No active Lost &amp; Found posts yet
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-sm text-[#A1A1AA]">
                    Misplaced an item or found something around your community?
                    Create the first post to help reconnect it safely.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                    <Link
                      href="/lost-found/create?type=LOST"
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      <Plus className="h-3.5 w-3.5 text-[#FBBF24]" />
                      <span>Report Lost Item</span>
                    </Link>
                    <Link
                      href="/lost-found/create?type=FOUND"
                      className={buttonVariants({ variant: "accent", size: "sm" })}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Report Found Item</span>
                    </Link>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {posts.map((post) => (
                <LostFoundCard
                  key={post.id}
                  post={post}
                  deliveryPolicy={deliveryPolicy}
                />
              ))}
            </div>
          )}

          {pagination && pagination.totalPages > 1 && !loadError && (
            <nav
              aria-label="Lost and Found pagination"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#27272A] bg-[#111113] p-3"
            >
              <Link
                href={buildLostFoundHref(appliedState, {
                  page: Math.max(1, pagination.page - 1),
                })}
                aria-disabled={!pagination.hasPreviousPage}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  !pagination.hasPreviousPage && "pointer-events-none opacity-40"
                )}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Previous</span>
              </Link>
              <span className="font-mono text-xs text-[#A1A1AA]">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <Link
                href={buildLostFoundHref(appliedState, {
                  page: Math.min(pagination.totalPages, pagination.page + 1),
                })}
                aria-disabled={!pagination.hasNextPage}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  !pagination.hasNextPage && "pointer-events-none opacity-40"
                )}
              >
                <span>Next</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </nav>
          )}
        </div>
      </div>
    </div>
  );
}

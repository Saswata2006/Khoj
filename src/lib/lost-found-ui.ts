import type { Category, Condition, ListingStatus } from "@prisma/client";
import {
  CATEGORY_LIST,
  CATEGORIES,
  CONDITIONS,
} from "@/constants/categories";
import { sanitizeRedirectPath } from "@/lib/auth-ui";
import {
  getCategoryLabel,
  getConditionMeta,
  isAllowedCloudinaryImageUrl,
  MAX_IMAGES_PER_LISTING,
  MAX_IMAGE_BYTES,
  validateSelectedImageFiles,
  type CloudinaryDeliveryPolicy,
  type QueuedUploadItem,
  type UploadedImageSummary,
} from "@/lib/marketplace-ui";
import {
  createLostFoundPostSchema,
  DEFAULT_LOST_FOUND_LIMIT,
  DEFAULT_LOST_FOUND_PAGE,
  LOST_FOUND_PUBLIC_STATUSES,
  LOST_FOUND_SORT_OPTIONS,
  LOST_FOUND_STATUSES,
  LOST_FOUND_TYPES,
  MAX_LOST_FOUND_PAGE,
  updateLostFoundPostSchema,
  type CreateLostFoundPostInput,
  type LostFoundStatusValue,
  type LostFoundTypeValue,
  type UpdateLostFoundPostInput,
} from "@/lib/validators/lost-found";
import {
  MAX_LOCATION_FILTER_LENGTH,
  MAX_SEARCH_QUERY_LENGTH,
} from "@/lib/validators/listing";

export {
  CATEGORY_LIST,
  LOST_FOUND_PUBLIC_STATUSES,
  LOST_FOUND_SORT_OPTIONS,
  LOST_FOUND_STATUSES,
  LOST_FOUND_TYPES,
  MAX_IMAGES_PER_LISTING,
  MAX_IMAGE_BYTES,
  getCategoryLabel,
  getConditionMeta,
  isAllowedCloudinaryImageUrl,
  validateSelectedImageFiles,
  type CloudinaryDeliveryPolicy,
  type LostFoundStatusValue,
  type LostFoundTypeValue,
  type QueuedUploadItem,
  type UploadedImageSummary,
};

export interface LostFoundPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface LostFoundCardClientDTO {
  id: string;
  title: string;
  type: LostFoundTypeValue;
  category: Category;
  condition: Condition | null;
  price: null;
  location: string;
  status: ListingStatus;
  createdAt: Date | string;
  updatedAt: Date | string;
  images: UploadedImageSummary[];
}

export interface LostFoundPostClientDTO extends LostFoundCardClientDTO {
  description: string;
  reporter: {
    id: string;
    name: string | null;
    image: string | null;
  };
}

export interface LostFoundFormValues {
  type: LostFoundTypeValue;
  title: string;
  category: string;
  condition: string;
  location: string;
  description: string;
}

export type LostFoundFormFieldErrors = Partial<
  Record<keyof LostFoundFormValues, string>
>;

export type LostFoundTypeFilter = "ALL" | LostFoundTypeValue;
export type LostFoundPublicStatusFilter = "ACTIVE" | "RESOLVED";
export type LostFoundSortOption = (typeof LOST_FOUND_SORT_OPTIONS)[number];

export interface LostFoundDiscoveryState {
  q: string;
  type: LostFoundTypeFilter;
  category: Category | "";
  location: string;
  status: LostFoundPublicStatusFilter;
  sort: LostFoundSortOption;
  page: number;
}

export interface ParsedLostFoundSearchResult {
  state: LostFoundDiscoveryState;
  backendQuery: {
    q?: string;
    type?: LostFoundTypeValue;
    category?: Category;
    location?: string;
    status: LostFoundPublicStatusFilter;
    sort: LostFoundSortOption;
    page: number;
    limit: number;
  };
  canonicalSearch: string;
  warnings: string[];
}

type RawSearchParamValue = string | string[] | undefined;

const HAS_CONTROL_CHARS_RE = /[\x00-\x1F\x7F]/;

function firstSearchValue(value: RawSearchParamValue): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

function normalizeSearchText(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function buildLostFoundLoginHref(path: string): string {
  const safePath = sanitizeRedirectPath(path, "/lost-found");
  return `/login?redirectTo=${encodeURIComponent(safePath)}`;
}

export function parseLostFoundTypeParam(
  raw: RawSearchParamValue
): LostFoundTypeValue | undefined {
  const first = firstSearchValue(raw)?.trim().toUpperCase();
  if (first === "LOST" || first === "FOUND") {
    return first;
  }
  return undefined;
}

export function parseLostFoundSearchParams(
  rawParams: Record<string, RawSearchParamValue>
): ParsedLostFoundSearchResult {
  const warnings: string[] = [];

  const rawQ = firstSearchValue(rawParams.q);
  let q = "";
  if (rawQ !== undefined && rawQ.trim() !== "") {
    if (HAS_CONTROL_CHARS_RE.test(rawQ)) {
      warnings.push("Ignored unsupported control characters in keyword filter.");
    } else {
      const normalized = normalizeSearchText(rawQ);
      if (normalized.length > MAX_SEARCH_QUERY_LENGTH) {
        q = normalized.slice(0, MAX_SEARCH_QUERY_LENGTH);
        warnings.push(
          `Search keyword trimmed to ${MAX_SEARCH_QUERY_LENGTH} characters.`
        );
      } else {
        q = normalized;
      }
    }
  }

  const rawType = firstSearchValue(rawParams.type)?.trim().toUpperCase();
  let type: LostFoundTypeFilter = "ALL";
  if (rawType && rawType !== "ALL") {
    if (rawType === "LOST" || rawType === "FOUND") {
      type = rawType;
    } else {
      warnings.push("Ignored unrecognized Lost & Found type filter.");
    }
  }

  const rawCategory = firstSearchValue(rawParams.category)?.trim().toUpperCase();
  let category: Category | "" = "";
  if (rawCategory) {
    if (rawCategory in CATEGORIES) {
      category = rawCategory as Category;
    } else {
      warnings.push("Ignored unrecognized category filter.");
    }
  }

  const rawLocation = firstSearchValue(rawParams.location);
  let location = "";
  if (rawLocation !== undefined && rawLocation.trim() !== "") {
    if (HAS_CONTROL_CHARS_RE.test(rawLocation)) {
      warnings.push("Ignored unsupported characters in location filter.");
    } else {
      const normalized = normalizeSearchText(rawLocation);
      if (normalized.length > MAX_LOCATION_FILTER_LENGTH) {
        location = normalized.slice(0, MAX_LOCATION_FILTER_LENGTH);
      } else {
        location = normalized;
      }
    }
  }

  const rawStatus = firstSearchValue(rawParams.status)?.trim().toUpperCase();
  let status: LostFoundPublicStatusFilter = "ACTIVE";
  if (rawStatus) {
    if (rawStatus === "ACTIVE" || rawStatus === "RESOLVED") {
      status = rawStatus;
    } else {
      warnings.push("Status filter defaults to Active items publicly.");
    }
  }

  const rawSort = firstSearchValue(rawParams.sort)?.trim();
  let sort: LostFoundSortOption = "newest";
  if (rawSort) {
    if (rawSort === "newest" || rawSort === "oldest") {
      sort = rawSort;
    } else {
      warnings.push("Ignored unsupported sort order.");
    }
  }

  const rawPage = firstSearchValue(rawParams.page)?.trim();
  let page = DEFAULT_LOST_FOUND_PAGE;
  if (rawPage) {
    const parsedPage = /^\d+$/.test(rawPage) ? Number(rawPage) : Number.NaN;
    if (
      Number.isSafeInteger(parsedPage) &&
      parsedPage >= 1 &&
      parsedPage <= MAX_LOST_FOUND_PAGE
    ) {
      page = parsedPage;
    } else {
      warnings.push("Invalid page reset to page 1.");
    }
  }

  const state: LostFoundDiscoveryState = {
    q,
    type,
    category,
    location,
    status,
    sort,
    page,
  };

  return {
    state,
    backendQuery: {
      ...(q ? { q } : {}),
      ...(type !== "ALL" ? { type } : {}),
      ...(category ? { category } : {}),
      ...(location ? { location } : {}),
      status,
      sort,
      page,
      limit: DEFAULT_LOST_FOUND_LIMIT,
    },
    canonicalSearch: serializeLostFoundSearchParams(state),
    warnings,
  };
}

export function serializeLostFoundSearchParams(
  state: LostFoundDiscoveryState
): string {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.type !== "ALL") params.set("type", state.type);
  if (state.category) params.set("category", state.category);
  if (state.location) params.set("location", state.location);
  if (state.status !== "ACTIVE") params.set("status", state.status);
  if (state.sort !== "newest") params.set("sort", state.sort);
  if (state.page > 1) params.set("page", String(state.page));
  return params.toString();
}

export function buildLostFoundHref(
  current: LostFoundDiscoveryState,
  patch: Partial<LostFoundDiscoveryState>
): string {
  const next: LostFoundDiscoveryState = {
    ...current,
    ...patch,
    page: patch.page !== undefined ? patch.page : 1,
  };
  const qs = serializeLostFoundSearchParams(next);
  return qs ? `/lost-found?${qs}` : "/lost-found";
}

export interface DashboardLostFoundState {
  type?: LostFoundTypeValue;
  status?: LostFoundStatusValue;
  page: number;
}

export function parseDashboardLostFoundParams(params: {
  type?: RawSearchParamValue;
  status?: RawSearchParamValue;
  page?: RawSearchParamValue;
}): DashboardLostFoundState {
  const type = parseLostFoundTypeParam(params.type);

  const rawStatus = firstSearchValue(params.status)?.trim().toUpperCase();
  const status: LostFoundStatusValue | undefined =
    rawStatus === "ACTIVE" ||
    rawStatus === "RESOLVED" ||
    rawStatus === "REMOVED"
      ? rawStatus
      : undefined;

  const rawPage = firstSearchValue(params.page)?.trim();
  const parsedPage = rawPage && /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;
  const page =
    Number.isSafeInteger(parsedPage) &&
    parsedPage >= 1 &&
    parsedPage <= MAX_LOST_FOUND_PAGE
      ? parsedPage
      : 1;

  return { type, status, page };
}

export function buildDashboardLostFoundHref(
  current: DashboardLostFoundState,
  patch: Partial<DashboardLostFoundState>
): string {
  const next: DashboardLostFoundState = {
    ...current,
    ...patch,
    page: patch.page !== undefined ? patch.page : 1,
  };
  const search = new URLSearchParams();
  if (next.type) search.set("type", next.type);
  if (next.status) search.set("status", next.status);
  if (next.page > 1) search.set("page", String(next.page));
  const query = search.toString();
  return query ? `/dashboard/lost-found?${query}` : "/dashboard/lost-found";
}

export function getLostFoundTypeMeta(type: LostFoundTypeValue): {
  label: string;
  shortLabel: string;
  badgeVariant: "warning" | "accent";
  accentText: string;
  accentBorder: string;
  accentBg: string;
} {
  if (type === "LOST") {
    return {
      label: "Lost Item",
      shortLabel: "Lost",
      badgeVariant: "warning",
      accentText: "text-[#FBBF24]",
      accentBorder: "border-[#F59E0B]/35",
      accentBg: "bg-[#F59E0B]/12",
    };
  }
  return {
    label: "Found Item",
    shortLabel: "Found",
    badgeVariant: "accent",
    accentText: "text-[#34D399]",
    accentBorder: "border-[#10B981]/35",
    accentBg: "bg-[#10B981]/12",
  };
}

export function getLostFoundStatusMeta(status: ListingStatus): {
  label: string;
  variant: "accent" | "outline" | "secondary" | "destructive";
  description: string;
} {
  if (status === "ACTIVE") {
    return {
      label: "Active",
      variant: "accent",
      description: "Currently active on Lost & Found",
    };
  }
  if (status === "RESOLVED") {
    return {
      label: "Resolved",
      variant: "outline",
      description: "Marked recovered or returned by the post owner",
    };
  }
  if (status === "REMOVED") {
    return {
      label: "Removed",
      variant: "destructive",
      description: "Removed from public Lost & Found discovery",
    };
  }
  return {
    label: "Closed",
    variant: "secondary",
    description: "Unavailable",
  };
}

export function validateLostFoundCreateValues(values: LostFoundFormValues): {
  valid: boolean;
  fieldErrors: LostFoundFormFieldErrors;
  data?: CreateLostFoundPostInput;
} {
  const conditionValue =
    values.condition && values.condition in CONDITIONS
      ? (values.condition as Condition)
      : null;

  const result = createLostFoundPostSchema.safeParse({
    type: values.type,
    title: values.title,
    category: values.category,
    condition: conditionValue,
    location: values.location,
    description: values.description,
    price: null,
  });

  if (result.success) {
    return { valid: true, fieldErrors: {}, data: result.data };
  }

  const fieldErrors: LostFoundFormFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as keyof LostFoundFormValues | undefined;
    if (field && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }
  return { valid: false, fieldErrors };
}

export function validateLostFoundUpdateValues(
  values: Omit<LostFoundFormValues, "type">
): {
  valid: boolean;
  fieldErrors: LostFoundFormFieldErrors;
  data?: UpdateLostFoundPostInput;
} {
  const conditionValue =
    values.condition && values.condition in CONDITIONS
      ? (values.condition as Condition)
      : null;

  const result = updateLostFoundPostSchema.safeParse({
    title: values.title,
    category: values.category,
    condition: conditionValue,
    location: values.location,
    description: values.description,
  });

  if (result.success) {
    return { valid: true, fieldErrors: {}, data: result.data };
  }

  const fieldErrors: LostFoundFormFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as keyof LostFoundFormValues | undefined;
    if (field && !fieldErrors[field]) {
      fieldErrors[field] = issue.message;
    }
  }
  return { valid: false, fieldErrors };
}

// ---------------------------------------------------------------------------
// Create Draft Recovery (tab-scoped sessionStorage; never leaks across tabs)
// ---------------------------------------------------------------------------

export const PENDING_LOST_FOUND_CREATE_KEY = "khoj.pendingLostFoundCreate";
const RECOVERY_TTL_MS = 2 * 60 * 60 * 1000;

export interface PendingLostFoundRecovery {
  postId: string;
  type: LostFoundTypeValue;
  title: string;
  savedAt: number;
}

export function parsePendingLostFoundRecoveryRaw(
  raw: string | null
): PendingLostFoundRecovery | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingLostFoundRecovery>;
    if (
      typeof parsed?.postId === "string" &&
      parsed.postId.trim().length > 0 &&
      (parsed.type === "LOST" || parsed.type === "FOUND") &&
      typeof parsed.title === "string" &&
      typeof parsed.savedAt === "number" &&
      Date.now() - parsed.savedAt <= RECOVERY_TTL_MS
    ) {
      return parsed as PendingLostFoundRecovery;
    }
  } catch {
    // Ignore malformed recovery data
  }
  return null;
}

export function readPendingLostFoundRecoveryRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(PENDING_LOST_FOUND_CREATE_KEY);
  } catch {
    return null;
  }
}

export function savePendingLostFoundRecovery(
  postId: string,
  type: LostFoundTypeValue,
  title: string
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      PENDING_LOST_FOUND_CREATE_KEY,
      JSON.stringify({ postId, type, title, savedAt: Date.now() })
    );
  } catch {
    // Non-fatal
  }
}

export function clearPendingLostFoundRecovery(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PENDING_LOST_FOUND_CREATE_KEY);
  } catch {
    // Non-fatal
  }
}

// ---------------------------------------------------------------------------
// API Request Helpers (No-Store, Bounded & Sanitized Errors)
// ---------------------------------------------------------------------------

export interface LostFoundMutationResult {
  ok: boolean;
  post?: LostFoundPostClientDTO;
  error?: string;
  requiresAuth?: boolean;
  retryAfterSeconds?: number;
  ambiguous?: boolean;
}

function parseServerErrorMessage(payload: unknown, fallback: string): string {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof (payload as { error?: unknown }).error === "string"
  ) {
    return (payload as { error: string }).error;
  }
  return fallback;
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const parsed = Number(headerValue.trim());
  return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : undefined;
}

export async function createLostFoundPostRequest(
  input: CreateLostFoundPostInput
): Promise<LostFoundMutationResult> {
  try {
    const response = await fetch("/api/lost-found", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      return {
        ok: false,
        requiresAuth: response.status === 401,
        retryAfterSeconds:
          response.status === 429
            ? parseRetryAfter(response.headers.get("Retry-After"))
            : undefined,
        error: parseServerErrorMessage(
          payload,
          "Unable to create Lost & Found post."
        ),
      };
    }

    const post = (payload as { post?: LostFoundPostClientDTO } | null)?.post;
    if (!post?.id) {
      return {
        ok: false,
        ambiguous: true,
        error: "Post saved, but server confirmation was incomplete.",
      };
    }

    return { ok: true, post };
  } catch {
    return {
      ok: false,
      ambiguous: true,
      error:
        "Network interruption while saving your post. Check My Lost & Found before trying again.",
    };
  }
}

export async function uploadLostFoundImageRequest(
  postId: string,
  file: File
): Promise<{
  ok: boolean;
  image?: UploadedImageSummary;
  error?: string;
}> {
  try {
    const formData = new FormData();
    formData.append("file", file);

    const response = await fetch(
      `/api/lost-found/${encodeURIComponent(postId)}/images`,
      {
        method: "POST",
        body: formData,
      }
    );
    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      return {
        ok: false,
        error: parseServerErrorMessage(
          payload,
          "Unable to upload image for this post."
        ),
      };
    }

    const image = (payload as { image?: UploadedImageSummary } | null)?.image;
    if (!image?.id) {
      return { ok: false, error: "Unexpected response from image upload." };
    }
    return { ok: true, image };
  } catch {
    return {
      ok: false,
      error: "Network interruption while uploading image.",
    };
  }
}

export async function deleteLostFoundImageRequest(
  postId: string,
  imageId: string
): Promise<{ ok: boolean; error?: string; notice?: string }> {
  try {
    const response = await fetch(
      `/api/lost-found/${encodeURIComponent(postId)}/images/${encodeURIComponent(
        imageId
      )}`,
      { method: "DELETE" }
    );
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        ok: false,
        error: parseServerErrorMessage(payload, "Unable to delete photo."),
      };
    }
    const notice = (payload as { notice?: string } | null)?.notice;
    return { ok: true, ...(notice ? { notice } : {}) };
  } catch {
    return { ok: false, error: "Network error while removing photo." };
  }
}

export async function uploadPendingLostFoundImages(options: {
  postId: string;
  queue: QueuedUploadItem[];
  onItemStatus: (
    queueId: string,
    patch: Partial<Pick<QueuedUploadItem, "status" | "error" | "uploadedImage">>
  ) => void;
  onImageUploaded: (image: UploadedImageSummary) => void;
}): Promise<{ uploadedCount: number; failedCount: number }> {
  let uploadedCount = 0;
  let failedCount = 0;

  for (const item of options.queue) {
    if (item.status === "uploaded") continue;

    options.onItemStatus(item.id, { status: "uploading", error: undefined });
    const res = await uploadLostFoundImageRequest(options.postId, item.file);
    if (res.ok && res.image) {
      uploadedCount++;
      options.onItemStatus(item.id, {
        status: "uploaded",
        uploadedImage: res.image,
      });
      options.onImageUploaded(res.image);
    } else {
      failedCount++;
      options.onItemStatus(item.id, {
        status: "error",
        error: res.error ?? "Upload failed.",
      });
    }
  }

  return { uploadedCount, failedCount };
}

export async function updateLostFoundPostRequest(
  postId: string,
  input: UpdateLostFoundPostInput
): Promise<LostFoundMutationResult> {
  try {
    const response = await fetch(`/api/lost-found/${encodeURIComponent(postId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        ok: false,
        requiresAuth: response.status === 401,
        error: parseServerErrorMessage(payload, "Unable to update post."),
      };
    }
    const post = (payload as { post?: LostFoundPostClientDTO } | null)?.post;
    return { ok: true, post };
  } catch {
    return { ok: false, error: "Network error while saving changes." };
  }
}

export async function resolveLostFoundPostRequest(
  postId: string
): Promise<LostFoundMutationResult> {
  return updateLostFoundPostRequest(postId, { status: "RESOLVED" });
}

export async function removeLostFoundPostRequest(
  postId: string
): Promise<LostFoundMutationResult> {
  try {
    const response = await fetch(`/api/lost-found/${encodeURIComponent(postId)}`, {
      method: "DELETE",
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        ok: false,
        requiresAuth: response.status === 401,
        error: parseServerErrorMessage(payload, "Unable to remove post."),
      };
    }
    const post = (payload as { post?: LostFoundPostClientDTO } | null)?.post;
    return { ok: true, post };
  } catch {
    return { ok: false, error: "Network error while removing post." };
  }
}

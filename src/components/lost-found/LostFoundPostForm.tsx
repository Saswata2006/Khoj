"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { CATEGORY_LIST, CONDITIONS } from "@/constants/categories";
import {
  clearPendingLostFoundRecovery,
  createLostFoundPostRequest,
  deleteLostFoundImageRequest,
  parsePendingLostFoundRecoveryRaw,
  readPendingLostFoundRecoveryRaw,
  savePendingLostFoundRecovery,
  updateLostFoundPostRequest,
  uploadPendingLostFoundImages,
  validateLostFoundCreateValues,
  validateLostFoundUpdateValues,
  validateSelectedImageFiles,
  type LostFoundFormFieldErrors,
  type LostFoundFormValues,
  type LostFoundPostClientDTO,
  type LostFoundTypeValue,
  type QueuedUploadItem,
  type UploadedImageSummary,
} from "@/lib/lost-found-ui";
import { cn } from "@/lib/utils";
import { ListingImageUploader } from "@/components/marketplace/ListingImageUploader";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

const subscribeNoop = () => () => {};
const getTrue = () => true;
const getFalse = () => false;
const getNull = () => null;

function generateQueueId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `lf_img_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export interface LostFoundPostFormProps {
  mode: "create" | "edit";
  initialType?: LostFoundTypeValue;
  initialPost?: LostFoundPostClientDTO;
}

export function LostFoundPostForm({
  mode,
  initialType = "LOST",
  initialPost,
}: LostFoundPostFormProps) {
  const router = useRouter();
  const isCreate = mode === "create";
  const titleId = useId();
  const categoryId = useId();
  const conditionId = useId();
  const locationId = useId();
  const descriptionId = useId();

  const isHydrated = useSyncExternalStore(subscribeNoop, getTrue, getFalse);
  const rawRecovery = useSyncExternalStore(
    subscribeNoop,
    readPendingLostFoundRecoveryRaw,
    getNull
  );
  const recoveredDraft =
    isCreate && isHydrated ? parsePendingLostFoundRecoveryRaw(rawRecovery) : null;

  const [values, setValues] = useState<LostFoundFormValues>({
    type: initialPost?.type ?? initialType,
    title: initialPost?.title ?? "",
    category: initialPost?.category ?? "",
    condition: initialPost?.condition ?? "",
    location: initialPost?.location ?? "",
    description: initialPost?.description ?? "",
  });
  const [fieldErrors, setFieldErrors] = useState<LostFoundFormFieldErrors>({});

  const [queuedImages, setQueuedImages] = useState<QueuedUploadItem[]>([]);
  const [uploadedImages, setUploadedImages] = useState<UploadedImageSummary[]>(
    initialPost?.images ?? []
  );
  const [selectionErrors, setSelectionErrors] = useState<string[]>([]);
  const [deletingImageIds, setDeletingImageIds] = useState<string[]>([]);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [ambiguousError, setAmbiguousError] = useState(false);
  const [dismissedRecovery, setDismissedRecovery] = useState(false);
  const [createdPostId, setCreatedPostId] = useState<string | null>(
    initialPost?.id ?? null
  );
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const queueRef = useRef<QueuedUploadItem[]>([]);

  useEffect(() => {
    queueRef.current = queuedImages;
  }, [queuedImages]);

  useEffect(() => {
    return () => {
      for (const item of queueRef.current) {
        if (item.previewUrl.startsWith("blob:")) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  const updateField = <K extends keyof LostFoundFormValues>(
    field: K,
    next: LostFoundFormValues[K]
  ) => {
    setValues((prev) => ({ ...prev, [field]: next }));
    setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    setSubmitError(null);
  };

  const handleAddFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    const activeQueued = queuedImages.filter((item) => item.status !== "uploaded");
    const { accepted, errors } = validateSelectedImageFiles(
      incoming,
      uploadedImages.length + activeQueued.length
    );
    setSelectionErrors(errors);

    if (accepted.length === 0) return;

    const newItems: QueuedUploadItem[] = accepted.map((file) => ({
      id: generateQueueId(),
      file,
      previewUrl: URL.createObjectURL(file),
      status: "queued",
    }));

    setQueuedImages((prev) => [...prev, ...newItems]);
  };

  const handleRemoveQueuedImage = (queueId: string) => {
    setQueuedImages((prev) => {
      const target = prev.find((item) => item.id === queueId);
      if (target?.previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== queueId);
    });
  };

  const handleDeleteExistingImage = async (imageId: string) => {
    const postId = createdPostId ?? initialPost?.id;
    if (!postId) return;

    setDeletingImageIds((prev) => [...prev, imageId]);
    setDeleteError(null);

    const res = await deleteLostFoundImageRequest(postId, imageId);
    setDeletingImageIds((prev) => prev.filter((id) => id !== imageId));

    if (!res.ok) {
      setDeleteError(res.error ?? "Unable to remove photo.");
      return;
    }

    setUploadedImages((prev) => prev.filter((img) => img.id !== imageId));
    if (res.notice) {
      setDeleteError(res.notice);
    }
  };

  const updateQueuedStatus = (
    queueId: string,
    patch: Partial<Pick<QueuedUploadItem, "status" | "error" | "uploadedImage">>
  ) => {
    setQueuedImages((prev) =>
      prev.map((item) => (item.id === queueId ? { ...item, ...patch } : item))
    );
  };

  const runUploadsForPost = async (postId: string, queue: QueuedUploadItem[]) => {
    const { failedCount } = await uploadPendingLostFoundImages({
      postId,
      queue,
      onItemStatus: updateQueuedStatus,
      onImageUploaded: (image) => {
        setUploadedImages((prev) =>
          prev.some((existing) => existing.id === image.id)
            ? prev
            : [...prev, image]
        );
      },
    });
    return failedCount;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlightRef.current) return;

    setSubmitError(null);
    setAmbiguousError(false);
    setSuccessMessage(null);

    if (isCreate) {
      const validation = validateLostFoundCreateValues(values);
      if (!validation.valid || !validation.data) {
        setFieldErrors(validation.fieldErrors);
        return;
      }

      inFlightRef.current = true;
      setIsSubmitting(true);

      let postId = createdPostId;
      if (!postId) {
        const res = await createLostFoundPostRequest(validation.data);
        if (!res.ok || !res.post) {
          setIsSubmitting(false);
          inFlightRef.current = false;
          setSubmitError(res.error ?? "Unable to publish Lost & Found post.");
          setAmbiguousError(Boolean(res.ambiguous));
          return;
        }
        postId = res.post.id;
        setCreatedPostId(postId);
        savePendingLostFoundRecovery(postId, res.post.type, res.post.title);
      }

      const pendingItems = queueRef.current.filter(
        (item) => item.status !== "uploaded"
      );
      if (pendingItems.length > 0) {
        const failedCount = await runUploadsForPost(postId, pendingItems);
        if (failedCount > 0) {
          setIsSubmitting(false);
          inFlightRef.current = false;
          setSubmitError(
            `${failedCount} ${
              failedCount === 1 ? "photo failed" : "photos failed"
            } to upload. Retry the failed photos or continue to your saved post without duplicating it.`
          );
          return;
        }
      }

      clearPendingLostFoundRecovery();
      inFlightRef.current = false;
      setIsSubmitting(false);
      router.push(`/lost-found/${postId}?created=1`);
      router.refresh();
      return;
    }

    if (!initialPost) return;
    const validation = validateLostFoundUpdateValues(values);
    if (!validation.valid || !validation.data) {
      setFieldErrors(validation.fieldErrors);
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);

    const updateRes = await updateLostFoundPostRequest(
      initialPost.id,
      validation.data
    );
    if (!updateRes.ok) {
      setIsSubmitting(false);
      inFlightRef.current = false;
      setSubmitError(updateRes.error ?? "Unable to save post changes.");
      return;
    }

    const pendingItems = queueRef.current.filter(
      (item) => item.status !== "uploaded"
    );
    if (pendingItems.length > 0) {
      const failedCount = await runUploadsForPost(initialPost.id, pendingItems);
      if (failedCount > 0) {
        setIsSubmitting(false);
        inFlightRef.current = false;
        setSubmitError(
          `Post details were updated, but ${failedCount} photo(s) failed to upload. Retry or review on the post page.`
        );
        return;
      }
    }

    setSuccessMessage("Changes saved cleanly.");
    inFlightRef.current = false;
    setIsSubmitting(false);
    router.push(`/lost-found/${initialPost.id}`);
    router.refresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href={
              isCreate
                ? "/lost-found"
                : `/lost-found/${initialPost?.id ?? ""}`
            }
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1AA] hover:text-[#FAFAFA]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isCreate ? "Back to Lost & Found" : "Back to post"}</span>
          </Link>
          <h1 className="font-heading text-section-heading text-[#FAFAFA]">
            {isCreate ? "Post a Lost or Found Item" : "Edit Lost & Found Post"}
          </h1>
          <p className="text-sm text-[#A1A1AA]">
            {isCreate
              ? "Share clear public details and general areas to help reconnect misplaced items safely."
              : "Update public item details or photos while your post remains active."}
          </p>
        </div>
      </div>

      {/* Draft Recovery Notice after refresh during partial photo failure */}
      {isCreate && recoveredDraft && !createdPostId && !dismissedRecovery && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-2xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#FAFAFA]">
              Recovered recently created post: &quot;{recoveredDraft.title}&quot;
            </p>
            <p className="text-xs text-[#FBBF24]">
              Your post was already saved before refresh. Finish editing or add
              remaining photos there instead of creating a duplicate.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/lost-found/${recoveredDraft.postId}/edit`}
              onClick={() => clearPendingLostFoundRecovery()}
              className={buttonVariants({ variant: "accent", size: "sm" })}
            >
              Finish Saved Post
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                clearPendingLostFoundRecovery();
                setDismissedRecovery(true);
              }}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Safety & Privacy Guidance */}
      <div className="rounded-2xl border border-[#F59E0B]/30 bg-[#F59E0B]/8 p-4 sm:p-5 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#FAFAFA]">
          <ShieldAlert className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />
          <span>Public Privacy &amp; Ownership Proof Guidelines</span>
        </div>
        <ul className="grid grid-cols-1 gap-1.5 text-xs text-[#A1A1AA] sm:grid-cols-2">
          <li>• Posts are publicly visible across Khoj Lost &amp; Found.</li>
          <li>
            • Use general landmarks (e.g., Library Ground Floor), never private
            home addresses.
          </li>
          <li>
            • Do NOT post serial numbers, ID card numbers, or private ownership
            details that only the owner would know.
          </li>
          <li>
            • Found-item reporters should withhold unique identifying details so
            claimants can prove ownership privately later.
          </li>
        </ul>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7 border-[#27272A] bg-[#111113] surface-specular">
          <CardHeader>
            <CardTitle>Item Details</CardTitle>
            <CardDescription>
              Lost &amp; Found posts have no price and are isolated from
              Marketplace listings.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            {/* Post Type Selection (Create) or Locked Badge (Edit) */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#FAFAFA]">
                Report Type
              </span>
              {isCreate ? (
                <div className="grid grid-cols-2 gap-2.5">
                  {(["LOST", "FOUND"] as const).map((postType) => {
                    const selected = values.type === postType;
                    return (
                      <button
                        key={postType}
                        type="button"
                        disabled={Boolean(createdPostId)}
                        onClick={() => updateField("type", postType)}
                        aria-pressed={selected}
                        className={cn(
                          "rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981] disabled:opacity-60",
                          selected && postType === "LOST"
                            ? "border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FBBF24]"
                            : selected && postType === "FOUND"
                              ? "border-[#10B981]/50 bg-[#10B981]/15 text-[#34D399]"
                              : "border-[#27272A] bg-[#18181B] text-[#A1A1AA] hover:border-[#3F3F46]"
                        )}
                      >
                        <span className="block text-xs font-semibold">
                          {postType === "LOST" ? "Lost Item" : "Found Item"}
                        </span>
                        <span className="mt-0.5 block text-[11px] opacity-80">
                          {postType === "LOST"
                            ? "I misplaced something"
                            : "I found someone's item"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-xl border border-[#27272A] bg-[#18181B] px-3.5 py-2.5 text-xs text-[#A1A1AA]">
                  <span className="inline-flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Report type cannot be changed after publishing</span>
                  </span>
                  <Badge
                    variant={values.type === "LOST" ? "warning" : "accent"}
                  >
                    {values.type}
                  </Badge>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={titleId}
                className="block text-xs font-medium text-[#FAFAFA]"
              >
                Item Title *
              </label>
              <Input
                id={titleId}
                value={values.title}
                maxLength={120}
                onChange={(e) => updateField("title", e.target.value)}
                placeholder="e.g. Black Casio Calculator or Blue Hydro Flask"
                aria-invalid={Boolean(fieldErrors.title)}
              />
              {fieldErrors.title && (
                <p className="text-xs text-[#FCA5A5]">{fieldErrors.title}</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor={categoryId}
                  className="block text-xs font-medium text-[#FAFAFA]"
                >
                  Category *
                </label>
                <Select
                  id={categoryId}
                  value={values.category}
                  onChange={(e) => updateField("category", e.target.value)}
                  hasError={Boolean(fieldErrors.category)}
                >
                  <option value="">Select category</option>
                  {CATEGORY_LIST.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </Select>
                {fieldErrors.category && (
                  <p className="text-xs text-[#FCA5A5]">
                    {fieldErrors.category}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={conditionId}
                  className="block text-xs font-medium text-[#FAFAFA]"
                >
                  Item Condition{" "}
                  <span className="text-[#71717A]">(Optional)</span>
                </label>
                <Select
                  id={conditionId}
                  value={values.condition}
                  onChange={(e) => updateField("condition", e.target.value)}
                >
                  <option value="">Not specified</option>
                  {Object.entries(CONDITIONS).map(([key, meta]) => (
                    <option key={key} value={key}>
                      {meta.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={locationId}
                className="block text-xs font-medium text-[#FAFAFA]"
              >
                {values.type === "LOST"
                  ? "Last Seen General Area *"
                  : "Found / Held General Location *"}
              </label>
              <Input
                id={locationId}
                value={values.location}
                maxLength={120}
                onChange={(e) => updateField("location", e.target.value)}
                placeholder="e.g. Lecture Hall Corridor, Main Library Desk"
                aria-invalid={Boolean(fieldErrors.location)}
              />
              {fieldErrors.location && (
                <p className="text-xs text-[#FCA5A5]">{fieldErrors.location}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={descriptionId}
                className="block text-xs font-medium text-[#FAFAFA]"
              >
                Public Description *
              </label>
              <textarea
                id={descriptionId}
                rows={5}
                maxLength={3000}
                value={values.description}
                onChange={(e) => updateField("description", e.target.value)}
                placeholder="Describe visible traits and approximate timeframe—without posting private ID numbers, contact numbers, or proof needed to claim ownership."
                aria-invalid={Boolean(fieldErrors.description)}
                className="min-h-[130px] w-full rounded-lg border border-[#27272A] bg-[#111113] px-3 py-2.5 text-sm text-[#FAFAFA] placeholder:text-[#71717A] transition-colors outline-none hover:border-[#3F3F46] focus-visible:border-[#10B981] focus-visible:ring-3 focus-visible:ring-[#10B981]/25 disabled:cursor-not-allowed disabled:bg-[#18181B] disabled:opacity-55 aria-invalid:border-[#EF4444] aria-invalid:ring-3 aria-invalid:ring-[#EF4444]/25"
              />
              {fieldErrors.description && (
                <p className="text-xs text-[#FCA5A5]">
                  {fieldErrors.description}
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Image Upload Panel */}
        <div className="lg:col-span-5 space-y-6">
          <Card className="border-[#27272A] bg-[#111113] surface-specular">
            <CardHeader>
              <CardTitle>Item Photos (Optional)</CardTitle>
              <CardDescription>
                Up to 5 sanitized photos (JPEG, PNG, WebP, max 3 MiB each).
                Do not upload photos revealing sensitive IDs or secret proof.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ListingImageUploader
                existingImages={uploadedImages}
                queuedImages={queuedImages}
                onAddFiles={handleAddFiles}
                onRemoveQueuedImage={handleRemoveQueuedImage}
                onRetryQueuedImage={(queueId) => {
                  const postId = createdPostId ?? initialPost?.id;
                  const target = queuedImages.find((item) => item.id === queueId);
                  if (postId && target) {
                    void runUploadsForPost(postId, [target]);
                  }
                }}
                onDeleteExistingImage={
                  createdPostId || initialPost?.id
                    ? handleDeleteExistingImage
                    : undefined
                }
                deletingImageIds={deletingImageIds}
                selectionErrors={selectionErrors}
                deleteError={deleteError}
                disabled={isSubmitting}
              />
            </CardContent>
          </Card>

          {submitError && (
            <div
              role="alert"
              className="rounded-2xl border border-[#EF4444]/35 bg-[#EF4444]/10 p-4 text-xs text-[#FCA5A5] space-y-2"
            >
              <div className="flex items-start gap-2 font-medium">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{submitError}</span>
              </div>
              {(createdPostId || ambiguousError) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {createdPostId && (
                    <Link
                      href={`/lost-found/${createdPostId}`}
                      className={buttonVariants({
                        variant: "outline",
                        size: "xs",
                      })}
                    >
                      Open Saved Post
                    </Link>
                  )}
                  <Link
                    href="/dashboard/lost-found"
                    className={buttonVariants({
                      variant: "outline",
                      size: "xs",
                    })}
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Check My Lost &amp; Found</span>
                  </Link>
                </div>
              )}
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-2xl border border-[#10B981]/35 bg-[#10B981]/10 p-4 text-xs text-[#34D399]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          <Card className="border-[#27272A] bg-[#111113]">
            <CardFooter className="flex flex-col gap-2.5 p-5 sm:flex-row">
              <Button
                type="submit"
                variant="accent"
                disabled={isSubmitting}
                className="w-full sm:flex-1"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>
                      {isCreate ? "Publishing Post..." : "Saving Changes..."}
                    </span>
                  </>
                ) : createdPostId && isCreate ? (
                  <>
                    <RefreshCw className="h-4 w-4" />
                    <span>Retry Pending Photo Uploads</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    <span>{isCreate ? "Publish Post" : "Save Changes"}</span>
                  </>
                )}
              </Button>
              <Link
                href={
                  isCreate
                    ? "/lost-found"
                    : `/lost-found/${initialPost?.id ?? ""}`
                }
                className={cn(
                  buttonVariants({ variant: "outline", size: "default" }),
                  "w-full sm:w-auto"
                )}
              >
                Cancel
              </Link>
            </CardFooter>
          </Card>
        </div>
      </form>
    </div>
  );
}

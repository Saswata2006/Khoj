-- Day 7 Phase B2: additive reporting enums, nullable report decision metadata,
-- lossless legacy reason preservation, and append-only moderation audit history.
-- Do not modify previously applied migrations.

CREATE TYPE "ReportReason" AS ENUM (
  'SCAM_OR_FRAUD',
  'PROHIBITED_ITEM',
  'SPAM_OR_DUPLICATE',
  'MISLEADING_INFO',
  'HARASSMENT_OR_ABUSE',
  'PERSONAL_INFO_EXPOSURE',
  'OTHER'
);

CREATE TYPE "ModerationActionType" AS ENUM (
  'DISMISS_REPORT',
  'RESOLVE_REPORT',
  'REMOVE_LISTING'
);

ALTER TABLE "reports"
  ADD COLUMN "legacyReason" TEXT,
  ADD COLUMN "decidedAt" TIMESTAMP(3),
  ADD COLUMN "decidedById" TEXT;

-- Losslessly preserve any legacy free-text reason not matching a canonical enum
-- without overwriting or truncating historical descriptions.
UPDATE "reports"
SET "legacyReason" = "reason"
WHERE UPPER(btrim("reason")) NOT IN (
  'SCAM_OR_FRAUD',
  'PROHIBITED_ITEM',
  'SPAM_OR_DUPLICATE',
  'MISLEADING_INFO',
  'HARASSMENT_OR_ABUSE',
  'PERSONAL_INFO_EXPOSURE',
  'OTHER'
);

ALTER TABLE "reports"
  ALTER COLUMN "reason" TYPE "ReportReason"
  USING (
    CASE UPPER(btrim("reason"))
      WHEN 'SCAM_OR_FRAUD' THEN 'SCAM_OR_FRAUD'::"ReportReason"
      WHEN 'PROHIBITED_ITEM' THEN 'PROHIBITED_ITEM'::"ReportReason"
      WHEN 'SPAM_OR_DUPLICATE' THEN 'SPAM_OR_DUPLICATE'::"ReportReason"
      WHEN 'MISLEADING_INFO' THEN 'MISLEADING_INFO'::"ReportReason"
      WHEN 'HARASSMENT_OR_ABUSE' THEN 'HARASSMENT_OR_ABUSE'::"ReportReason"
      WHEN 'PERSONAL_INFO_EXPOSURE' THEN 'PERSONAL_INFO_EXPOSURE'::"ReportReason"
      ELSE 'OTHER'::"ReportReason"
    END
  );

ALTER TABLE "reports"
  ADD CONSTRAINT "reports_decidedById_fkey"
  FOREIGN KEY ("decidedById") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Enforce 1000-char description limit on INSERT or when description itself is
-- modified, so legacy reports with >1000-char descriptions can still be
-- moderated (status/decidedAt/decidedById updated) without truncation or error.
CREATE FUNCTION "enforce_report_description_length"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (TG_OP = 'INSERT' OR NEW."description" IS DISTINCT FROM OLD."description")
     AND NEW."description" IS NOT NULL
     AND char_length(NEW."description") > 1000 THEN
    RAISE EXCEPTION 'report description must be 1000 characters or fewer'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "reports_description_length_trigger"
BEFORE INSERT OR UPDATE OF "description"
ON "reports"
FOR EACH ROW
EXECUTE FUNCTION "enforce_report_description_length"();

ALTER TABLE "reports"
  ADD CONSTRAINT "reports_decision_consistency_check"
  CHECK (
    (
      "status" = 'PENDING'::"ReportStatus"
      AND "decidedAt" IS NULL
      AND "decidedById" IS NULL
    )
    OR
    (
      "status" IN ('REVIEWED'::"ReportStatus", 'DISMISSED'::"ReportStatus")
      AND ("decidedAt" IS NULL OR "decidedAt" >= "createdAt")
    )
  );

CREATE INDEX "reports_status_createdAt_idx"
  ON "reports"("status", "createdAt" DESC, "id" DESC);
CREATE INDEX "reports_listingId_status_idx"
  ON "reports"("listingId", "status");
CREATE INDEX "reports_decidedById_idx"
  ON "reports"("decidedById");

-- Defense in depth: terminal reports (REVIEWED / DISMISSED) cannot be reopened
-- or have their decision metadata or integrity-sensitive fields altered.
-- Allows decidedById -> NULL only for ON DELETE SET NULL FK compatibility.
CREATE FUNCTION "prevent_terminal_report_status_change"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."status" IN ('REVIEWED'::"ReportStatus", 'DISMISSED'::"ReportStatus") THEN
    IF NEW."status" IS DISTINCT FROM OLD."status"
       OR NEW."decidedAt" IS DISTINCT FROM OLD."decidedAt"
       OR NEW."reason" IS DISTINCT FROM OLD."reason"
       OR NEW."legacyReason" IS DISTINCT FROM OLD."legacyReason"
       OR NEW."description" IS DISTINCT FROM OLD."description"
       OR NEW."listingId" IS DISTINCT FROM OLD."listingId"
       OR NEW."reporterId" IS DISTINCT FROM OLD."reporterId"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR (NEW."decidedById" IS DISTINCT FROM OLD."decidedById" AND NEW."decidedById" IS NOT NULL) THEN
      RAISE EXCEPTION 'terminal report status and decision metadata cannot be modified'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "reports_terminal_status_trigger"
BEFORE UPDATE
ON "reports"
FOR EACH ROW
EXECUTE FUNCTION "prevent_terminal_report_status_change"();

-- Append-only moderation audit history.
-- All foreign keys use ON DELETE RESTRICT so FK actions never conflict with
-- the trigger forbidding UPDATE/DELETE on moderation_actions.
CREATE TABLE "moderation_actions" (
  "id" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "reportId" TEXT,
  "listingId" TEXT NOT NULL,
  "actionType" "ModerationActionType" NOT NULL,
  "previousListingStatus" "ListingStatus",
  "resultingListingStatus" "ListingStatus",
  "previousReportStatus" "ReportStatus",
  "resultingReportStatus" "ReportStatus",
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "moderation_actions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "moderation_actions_reason_check"
    CHECK (char_length(btrim("reason")) >= 10 AND char_length("reason") <= 500),
  CONSTRAINT "moderation_actions_state_consistency_check"
    CHECK (
      (
        "actionType" = 'DISMISS_REPORT'::"ModerationActionType"
        AND "reportId" IS NOT NULL
        AND "previousReportStatus" = 'PENDING'::"ReportStatus"
        AND "resultingReportStatus" = 'DISMISSED'::"ReportStatus"
        AND "previousListingStatus" IS NULL
        AND "resultingListingStatus" IS NULL
      )
      OR
      (
        "actionType" = 'RESOLVE_REPORT'::"ModerationActionType"
        AND "reportId" IS NOT NULL
        AND "previousReportStatus" = 'PENDING'::"ReportStatus"
        AND "resultingReportStatus" = 'REVIEWED'::"ReportStatus"
        AND "previousListingStatus" IS NULL
        AND "resultingListingStatus" IS NULL
      )
      OR
      (
        "actionType" = 'REMOVE_LISTING'::"ModerationActionType"
        AND "previousListingStatus" IS NOT NULL
        AND "previousListingStatus" <> 'REMOVED'::"ListingStatus"
        AND "resultingListingStatus" = 'REMOVED'::"ListingStatus"
        AND (
          ("reportId" IS NULL AND "previousReportStatus" IS NULL AND "resultingReportStatus" IS NULL)
          OR
          ("reportId" IS NOT NULL AND "previousReportStatus" = 'PENDING'::"ReportStatus" AND "resultingReportStatus" = 'REVIEWED'::"ReportStatus")
        )
      )
    )
);

CREATE INDEX "moderation_actions_listingId_createdAt_idx"
  ON "moderation_actions"("listingId", "createdAt" DESC);
CREATE INDEX "moderation_actions_reportId_createdAt_idx"
  ON "moderation_actions"("reportId", "createdAt" DESC);
CREATE INDEX "moderation_actions_actorId_createdAt_idx"
  ON "moderation_actions"("actorId", "createdAt" DESC);
CREATE INDEX "moderation_actions_createdAt_id_idx"
  ON "moderation_actions"("createdAt" DESC, "id" DESC);

ALTER TABLE "moderation_actions"
  ADD CONSTRAINT "moderation_actions_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "moderation_actions"
  ADD CONSTRAINT "moderation_actions_reportId_fkey"
  FOREIGN KEY ("reportId") REFERENCES "reports"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "moderation_actions"
  ADD CONSTRAINT "moderation_actions_listingId_fkey"
  FOREIGN KEY ("listingId") REFERENCES "listings"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "prevent_moderation_action_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'moderation_actions is append-only and cannot be updated or deleted'
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER "moderation_actions_append_only_trigger"
BEFORE UPDATE OR DELETE
ON "moderation_actions"
FOR EACH ROW
EXECUTE FUNCTION "prevent_moderation_action_mutation"();

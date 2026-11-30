-- Day 6 Phase D2B: additive, claim-specific recovery contact disclosure.
-- This migration intentionally leaves historical Claim.decidedAt values NULL.

-- Fail closed if legacy application races produced multiple approved claims.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "claims"
    WHERE "status" = 'APPROVED'::"ClaimStatus"
    GROUP BY "listingId"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'cannot add approved-claim uniqueness: duplicate approved claims exist'
      USING ERRCODE = '23505';
  END IF;
END;
$$;

ALTER TABLE "claims"
  ADD COLUMN "decidedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "claims_one_approved_per_listing_idx"
  ON "claims"("listingId")
  WHERE "status" = 'APPROVED'::"ClaimStatus";

CREATE TABLE "claim_disclosures" (
  "id" TEXT NOT NULL,
  "claimId" TEXT NOT NULL,
  "channel" "ContactChannel" NOT NULL,
  "encryptedValue" BYTEA,
  "encryptionIv" BYTEA,
  "encryptionTag" BYTEA,
  "encryptionKeyVersion" INTEGER NOT NULL,
  "consentedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "claim_disclosures_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "claim_disclosures_key_version_check"
    CHECK ("encryptionKeyVersion" IS NOT NULL AND "encryptionKeyVersion" > 0),
  CONSTRAINT "claim_disclosures_expiry_check"
    CHECK (
      "consentedAt" IS NOT NULL
      AND "expiresAt" IS NOT NULL
      AND "expiresAt" > "consentedAt"
      AND "expiresAt" <= "consentedAt" + INTERVAL '7 days'
    ),
  CONSTRAINT "claim_disclosures_payload_state_check"
    CHECK (
      (
        "revokedAt" IS NULL
        AND "encryptedValue" IS NOT NULL
        AND octet_length("encryptedValue") > 0
        AND "encryptionIv" IS NOT NULL
        AND octet_length("encryptionIv") = 12
        AND "encryptionTag" IS NOT NULL
        AND octet_length("encryptionTag") = 16
      )
      OR
      (
        "revokedAt" IS NOT NULL
        AND "encryptedValue" IS NULL
        AND "encryptionIv" IS NULL
        AND "encryptionTag" IS NULL
      )
    ),
  CONSTRAINT "claim_disclosures_revocation_time_check"
    CHECK (
      "revokedAt" IS NULL
      OR ("revokedAt" IS NOT NULL AND "revokedAt" >= "consentedAt")
    )
);

CREATE UNIQUE INDEX "claim_disclosures_claimId_key"
  ON "claim_disclosures"("claimId");
CREATE INDEX "claim_disclosures_revokedAt_idx"
  ON "claim_disclosures"("revokedAt");
CREATE INDEX "claim_disclosures_expiresAt_idx"
  ON "claim_disclosures"("expiresAt");
CREATE INDEX "claim_disclosures_active_expiry_idx"
  ON "claim_disclosures"("expiresAt")
  WHERE "revokedAt" IS NULL;

ALTER TABLE "claim_disclosures"
  ADD CONSTRAINT "claim_disclosures_claimId_fkey"
  FOREIGN KEY ("claimId") REFERENCES "claims"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Lock order for disclosure creation is listing -> claim -> disclosure.
CREATE FUNCTION "enforce_claim_disclosure_parent"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  parent_claim_status "ClaimStatus";
  locked_listing_id TEXT;
  claim_listing_id TEXT;
  parent_listing_type "ListingType";
  parent_listing_status "ListingStatus";
BEGIN
  -- These are deliberately separate statements. A joined FOR UPDATE does not
  -- formally guarantee table lock acquisition order chosen by the planner.
  SELECT l."id", l."type", l."status"
  INTO locked_listing_id, parent_listing_type, parent_listing_status
  FROM "listings" l
  WHERE l."id" = (
    SELECT c."listingId" FROM "claims" c WHERE c."id" = NEW."claimId"
  )
  FOR UPDATE OF l;

  SELECT c."listingId", c."status"
  INTO claim_listing_id, parent_claim_status
  FROM "claims" c
  WHERE c."id" = NEW."claimId"
  FOR UPDATE OF c;

  IF locked_listing_id IS NULL
     OR claim_listing_id IS DISTINCT FROM locked_listing_id
     OR parent_claim_status IS DISTINCT FROM 'APPROVED'::"ClaimStatus"
     OR parent_listing_type IS DISTINCT FROM 'FOUND'::"ListingType"
     OR parent_listing_status IS DISTINCT FROM 'ACTIVE'::"ListingStatus" THEN
    RAISE EXCEPTION 'claim disclosure requires an approved claim on an active found listing'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "claim_disclosures_parent_trigger"
BEFORE INSERT OR UPDATE OF "claimId"
ON "claim_disclosures"
FOR EACH ROW
EXECUTE FUNCTION "enforce_claim_disclosure_parent"();

CREATE FUNCTION "prevent_disclosed_claim_status_change"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."status" <> 'APPROVED'::"ClaimStatus"
     AND EXISTS (
       SELECT 1 FROM "claim_disclosures" WHERE "claimId" = NEW."id"
     ) THEN
    RAISE EXCEPTION 'claim with disclosure history must remain approved'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "claims_disclosure_status_trigger"
BEFORE UPDATE OF "status"
ON "claims"
FOR EACH ROW
WHEN (OLD."status" IS DISTINCT FROM NEW."status")
EXECUTE FUNCTION "prevent_disclosed_claim_status_change"();

-- Resolution/removal atomically blocks future recovery contact access and
-- erases active payload bytes. expiresAt remains the authoritative EXPIRED marker.
CREATE FUNCTION "invalidate_claim_disclosures_on_listing_close"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."type" = 'FOUND'::"ListingType"
     AND OLD."status" = 'ACTIVE'::"ListingStatus"
     AND NEW."status" IN ('RESOLVED'::"ListingStatus", 'REMOVED'::"ListingStatus") THEN
    UPDATE "claim_disclosures" d
    SET "revokedAt" = GREATEST(statement_timestamp()::timestamp(3), d."consentedAt"),
        "encryptedValue" = NULL,
        "encryptionIv" = NULL,
        "encryptionTag" = NULL,
        "updatedAt" = statement_timestamp()::timestamp(3)
    FROM "claims" c
    WHERE c."id" = d."claimId"
      AND c."listingId" = NEW."id"
      AND d."revokedAt" IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "listings_claim_disclosure_close_trigger"
BEFORE UPDATE OF "status"
ON "listings"
FOR EACH ROW
WHEN (OLD."status" IS DISTINCT FROM NEW."status")
EXECUTE FUNCTION "invalidate_claim_disclosures_on_listing_close"();

-- Time-dependent expiry is enforced by reveal queries using database time.
-- PostgreSQL CHECK constraints intentionally do not call now().

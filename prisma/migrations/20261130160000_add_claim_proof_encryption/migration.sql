-- Day 7 Phase C2: additive AES-256-GCM ownership-proof encryption envelope,
-- retention/erasure metadata, 3-state integrity checks, and closure erasure trigger.
-- Do not modify previously applied migrations.

ALTER TABLE "claims"
  ALTER COLUMN "proof" DROP NOT NULL,
  ADD COLUMN "encryptedProof" BYTEA,
  ADD COLUMN "proofEncryptionIv" BYTEA,
  ADD COLUMN "proofEncryptionTag" BYTEA,
  ADD COLUMN "proofEncryptionKeyVersion" INTEGER,
  ADD COLUMN "proofExpiresAt" TIMESTAMP(3),
  ADD COLUMN "proofErasedAt" TIMESTAMP(3);

ALTER TABLE "claims"
  ADD CONSTRAINT "claims_proof_key_version_check"
  CHECK ("proofEncryptionKeyVersion" IS NULL OR "proofEncryptionKeyVersion" > 0);

-- Three valid storage states during transitional C2-C3:
-- 1) Legacy plaintext (proof NOT NULL, envelope/erasure NULL)
-- 2) Active encrypted (proof/erasure NULL, 12-byte IV, 16-byte tag, positive key version)
-- 3) Terminal erased (proof & all crypto metadata NULL, proofErasedAt NOT NULL)
ALTER TABLE "claims"
  ADD CONSTRAINT "claims_proof_envelope_state_check"
  CHECK (
    (
      "proof" IS NOT NULL
      AND "encryptedProof" IS NULL
      AND "proofEncryptionIv" IS NULL
      AND "proofEncryptionTag" IS NULL
      AND "proofEncryptionKeyVersion" IS NULL
      AND "proofErasedAt" IS NULL
    )
    OR
    (
      "proof" IS NULL
      AND "proofErasedAt" IS NULL
      AND "encryptedProof" IS NOT NULL
      AND octet_length("encryptedProof") > 0
      AND "proofEncryptionIv" IS NOT NULL
      AND octet_length("proofEncryptionIv") = 12
      AND "proofEncryptionTag" IS NOT NULL
      AND octet_length("proofEncryptionTag") = 16
      AND "proofEncryptionKeyVersion" IS NOT NULL
      AND "proofEncryptionKeyVersion" > 0
    )
    OR
    (
      "proof" IS NULL
      AND "proofErasedAt" IS NOT NULL
      AND "encryptedProof" IS NULL
      AND "proofEncryptionIv" IS NULL
      AND "proofEncryptionTag" IS NULL
      AND "proofEncryptionKeyVersion" IS NULL
    )
  );

ALTER TABLE "claims"
  ADD CONSTRAINT "claims_proof_erasure_time_check"
  CHECK ("proofErasedAt" IS NULL OR "proofErasedAt" >= "createdAt");

ALTER TABLE "claims"
  ADD CONSTRAINT "claims_proof_expiry_time_check"
  CHECK ("proofExpiresAt" IS NULL OR "proofExpiresAt" >= "createdAt");

CREATE INDEX "claims_proofExpiresAt_idx"
  ON "claims"("proofExpiresAt");

-- Partial indexes for bounded C3 backfill and Phase D expired-proof cleanup
CREATE INDEX "claims_legacy_proof_backfill_idx"
  ON "claims"("id")
  WHERE "proof" IS NOT NULL;

CREATE INDEX "claims_proof_cleanup_idx"
  ON "claims"("proofExpiresAt")
  WHERE "proofErasedAt" IS NULL AND "proofExpiresAt" IS NOT NULL;

-- Defense in depth: closing a FOUND listing (RESOLVED or REMOVED) atomically
-- erases all un-erased ownership proof payloads on its claims.
CREATE FUNCTION "invalidate_claim_proofs_on_listing_close"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."type" = 'FOUND'::"ListingType"
     AND NEW."status" IN ('RESOLVED'::"ListingStatus", 'REMOVED'::"ListingStatus") THEN
    UPDATE "claims"
    SET "proof" = NULL,
        "encryptedProof" = NULL,
        "proofEncryptionIv" = NULL,
        "proofEncryptionTag" = NULL,
        "proofEncryptionKeyVersion" = NULL,
        "proofErasedAt" = GREATEST(statement_timestamp()::timestamp(3), "createdAt"),
        "updatedAt" = statement_timestamp()::timestamp(3)
    WHERE "listingId" = NEW."id"
      AND "proofErasedAt" IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "listings_claim_proof_close_trigger"
BEFORE UPDATE OF "status"
ON "listings"
FOR EACH ROW
WHEN (OLD."status" IS DISTINCT FROM NEW."status")
EXECUTE FUNCTION "invalidate_claim_proofs_on_listing_close"();

-- Day 5 Phase D2: additive, request-specific consent-based contact disclosure.
-- Prepared for review only. Do not apply to production without the documented
-- key-management, backup, staging, and live-concurrency prerequisites.

CREATE TYPE "ContactChannel" AS ENUM ('PHONE', 'WHATSAPP', 'EMAIL');

-- Nullable by design: legacy terminal requests retain an unknown decision time,
-- and old application versions remain compatible during a staged deployment.
ALTER TABLE "contact_requests"
  ADD COLUMN "decidedAt" TIMESTAMP(3);

CREATE TABLE "contact_disclosures" (
  "id" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "channel" "ContactChannel" NOT NULL,
  "encryptedValue" BYTEA,
  "encryptionIv" BYTEA,
  "encryptionTag" BYTEA,
  "encryptionKeyVersion" INTEGER NOT NULL,
  "consentedAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "contact_disclosures_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "contact_disclosures_key_version_check"
    CHECK ("encryptionKeyVersion" > 0),
  CONSTRAINT "contact_disclosures_payload_state_check"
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
  CONSTRAINT "contact_disclosures_revocation_time_check"
    CHECK ("revokedAt" IS NULL OR "revokedAt" >= "consentedAt")
);

CREATE UNIQUE INDEX "contact_disclosures_requestId_key"
  ON "contact_disclosures"("requestId");

CREATE INDEX "contact_disclosures_revokedAt_idx"
  ON "contact_disclosures"("revokedAt");

ALTER TABLE "contact_disclosures"
  ADD CONSTRAINT "contact_disclosures_requestId_fkey"
  FOREIGN KEY ("requestId") REFERENCES "contact_requests"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Defense in depth: a disclosure may reference only an ACCEPTED request.
-- FOR UPDATE locks the parent during this trigger check. Application writes
-- additionally use Serializable transactions.
CREATE FUNCTION "enforce_contact_disclosure_accepted_request"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status "ContactStatus";
BEGIN
  SELECT "status"
  INTO parent_status
  FROM "contact_requests"
  WHERE "id" = NEW."requestId"
  FOR UPDATE;

  IF parent_status IS DISTINCT FROM 'ACCEPTED'::"ContactStatus" THEN
    RAISE EXCEPTION 'contact disclosure requires an accepted contact request'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "contact_disclosures_accepted_request_trigger"
BEFORE INSERT OR UPDATE OF "requestId"
ON "contact_disclosures"
FOR EACH ROW
EXECUTE FUNCTION "enforce_contact_disclosure_accepted_request"();

-- Prevent a parent request with disclosure history from being changed away
-- from ACCEPTED through direct SQL or an unsafe future application mutation.
CREATE FUNCTION "prevent_disclosed_request_status_change"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."status" <> 'ACCEPTED'::"ContactStatus"
     AND EXISTS (
       SELECT 1 FROM "contact_disclosures"
       WHERE "requestId" = NEW."id"
     ) THEN
    RAISE EXCEPTION 'request with disclosure history must remain accepted'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "contact_requests_disclosure_status_trigger"
BEFORE UPDATE OF "status"
ON "contact_requests"
FOR EACH ROW
WHEN (OLD."status" IS DISTINCT FROM NEW."status")
EXECUTE FUNCTION "prevent_disclosed_request_status_change"();

-- Integrity limitation: ACCEPTED does not imply that a disclosure exists.
-- This is intentional for legacy accepted rows and staged old-app compatibility.
-- These cross-table triggers protect ordinary sequential/direct mutations but
-- are not claimed as a formal proof against every arbitrary concurrent
-- READ COMMITTED direct-SQL schedule. Production must restrict direct table
-- writes, retain Serializable application transactions, and run the documented
-- live race tests before activation.

-- Day 7 Phase C4B: Permanent plaintext proof prohibition & final encrypted-or-erased storage enforcement.
-- Prerequisite: zero "claims"."proof" IS NOT NULL rows may exist (verified below; never auto-erased).
-- Retains the nullable "proof" column temporarily for controlled migration compatibility;
-- physical column drop is deferred to a separate later migration after backup/restore drills.
-- Do not modify previously applied migrations.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "claims" WHERE "proof" IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot enforce encrypted-only ownership proof: legacy plaintext Claim.proof rows remain. Run backfillLegacyClaimProofs before applying this migration.'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

ALTER TABLE "claims"
  DROP CONSTRAINT "claims_proof_envelope_state_check";

-- Two valid storage states after Phase C4B:
-- 1) Active encrypted (proof/erasure NULL, non-empty ciphertext, 12-byte IV, 16-byte tag, positive key version)
-- 2) Terminal erased (proof & all crypto metadata NULL, proofErasedAt NOT NULL)
ALTER TABLE "claims"
  ADD CONSTRAINT "claims_proof_final_state_check"
  CHECK (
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

DROP INDEX IF EXISTS "claims_legacy_proof_backfill_idx";

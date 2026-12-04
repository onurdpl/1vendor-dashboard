CREATE TYPE "ReturnQuantityDecision" AS ENUM ('ACCEPTED', 'REJECTED');

CREATE TABLE "ReturnItemEvidence" (
  "id" TEXT NOT NULL,
  "returnRecordId" TEXT NOT NULL,
  "sourceShopifyReturnLineItemGid" TEXT NOT NULL,
  "sourceShopifyLineItemId" TEXT NOT NULL,
  "requestedQuantity" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReturnItemEvidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReturnItemEvidence_requestedQuantity_check" CHECK ("requestedQuantity" > 0)
);

CREATE TABLE "ReturnDecisionSubmission" (
  "id" TEXT NOT NULL,
  "returnRecordId" TEXT NOT NULL,
  "submissionKey" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "actorRole" "UserRole" NOT NULL,
  "actorVendorId" TEXT,
  "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReturnDecisionSubmission_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReturnDecisionSubmission_role_check" CHECK (
    ("actorRole" = 'ADMIN' AND "actorVendorId" IS NULL)
    OR ("actorRole" = 'VENDOR' AND "actorVendorId" IS NOT NULL)
  ),
  CONSTRAINT "ReturnDecisionSubmission_key_check" CHECK (length(btrim("submissionKey")) > 0)
);

CREATE TABLE "ReturnDecisionLine" (
  "id" TEXT NOT NULL,
  "returnRecordId" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "returnItemEvidenceId" TEXT NOT NULL,
  "decision" "ReturnQuantityDecision" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "reason" TEXT,
  "vendorRejectionDecisionLineId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReturnDecisionLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReturnDecisionLine_quantity_check" CHECK ("quantity" > 0)
);

CREATE UNIQUE INDEX "ReturnRecord_id_sourceShopifyLineItemId_key"
  ON "ReturnRecord"("id", "sourceShopifyLineItemId");
CREATE UNIQUE INDEX "ReturnItemEvidence_sourceShopifyReturnLineItemGid_key"
  ON "ReturnItemEvidence"("sourceShopifyReturnLineItemGid");
CREATE UNIQUE INDEX "ReturnItemEvidence_id_returnRecordId_key"
  ON "ReturnItemEvidence"("id", "returnRecordId");
CREATE INDEX "ReturnItemEvidence_returnRecordId_idx" ON "ReturnItemEvidence"("returnRecordId");
CREATE UNIQUE INDEX "ReturnDecisionSubmission_returnRecordId_submissionKey_key"
  ON "ReturnDecisionSubmission"("returnRecordId", "submissionKey");
CREATE UNIQUE INDEX "ReturnDecisionSubmission_id_returnRecordId_key"
  ON "ReturnDecisionSubmission"("id", "returnRecordId");
CREATE INDEX "ReturnDecisionSubmission_actorUserId_idx" ON "ReturnDecisionSubmission"("actorUserId");
CREATE UNIQUE INDEX "ReturnDecisionLine_id_returnItemEvidenceId_returnRecordId_key"
  ON "ReturnDecisionLine"("id", "returnItemEvidenceId", "returnRecordId");
CREATE INDEX "ReturnDecisionLine_submissionId_returnRecordId_idx"
  ON "ReturnDecisionLine"("submissionId", "returnRecordId");
CREATE INDEX "ReturnDecisionLine_returnItemEvidenceId_returnRecordId_idx"
  ON "ReturnDecisionLine"("returnItemEvidenceId", "returnRecordId");

ALTER TABLE "ReturnItemEvidence" ADD CONSTRAINT "ReturnItemEvidence_returnRecordId_sourceShopifyLineItemId_fkey"
  FOREIGN KEY ("returnRecordId", "sourceShopifyLineItemId") REFERENCES "ReturnRecord"("id", "sourceShopifyLineItemId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnDecisionSubmission" ADD CONSTRAINT "ReturnDecisionSubmission_returnRecordId_fkey"
  FOREIGN KEY ("returnRecordId") REFERENCES "ReturnRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnDecisionSubmission" ADD CONSTRAINT "ReturnDecisionSubmission_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnDecisionSubmission" ADD CONSTRAINT "ReturnDecisionSubmission_actorVendorId_fkey"
  FOREIGN KEY ("actorVendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnDecisionLine" ADD CONSTRAINT "ReturnDecisionLine_submissionId_returnRecordId_fkey"
  FOREIGN KEY ("submissionId", "returnRecordId") REFERENCES "ReturnDecisionSubmission"("id", "returnRecordId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnDecisionLine" ADD CONSTRAINT "ReturnDecisionLine_returnItemEvidenceId_returnRecordId_fkey"
  FOREIGN KEY ("returnItemEvidenceId", "returnRecordId") REFERENCES "ReturnItemEvidence"("id", "returnRecordId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnDecisionLine" ADD CONSTRAINT "ReturnDecisionLine_vendorRejectionDecisionLineId_returnIte_fkey"
  FOREIGN KEY ("vendorRejectionDecisionLineId", "returnItemEvidenceId", "returnRecordId")
  REFERENCES "ReturnDecisionLine"("id", "returnItemEvidenceId", "returnRecordId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "reject_return_decision_rewrite"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Confirmed Return decision evidence is immutable';
END;
$$;
CREATE TRIGGER "ReturnDecisionSubmission_no_rewrite"
  BEFORE UPDATE OR DELETE ON "ReturnDecisionSubmission"
  FOR EACH ROW EXECUTE FUNCTION "reject_return_decision_rewrite"();
CREATE TRIGGER "ReturnDecisionLine_no_rewrite"
  BEFORE UPDATE OR DELETE ON "ReturnDecisionLine"
  FOR EACH ROW EXECUTE FUNCTION "reject_return_decision_rewrite"();

CREATE FUNCTION "guard_return_item_evidence_rewrite"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "ReturnDecisionLine" WHERE "returnItemEvidenceId" = OLD."id") THEN
      RAISE EXCEPTION 'Decided Return item evidence cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."returnRecordId" IS DISTINCT FROM OLD."returnRecordId"
    OR NEW."sourceShopifyReturnLineItemGid" IS DISTINCT FROM OLD."sourceShopifyReturnLineItemGid"
    OR NEW."sourceShopifyLineItemId" IS DISTINCT FROM OLD."sourceShopifyLineItemId" THEN
    RAISE EXCEPTION 'Return item identity is immutable';
  END IF;
  IF EXISTS (SELECT 1 FROM "ReturnDecisionLine" WHERE "returnItemEvidenceId" = OLD."id")
    AND NEW."requestedQuantity" IS DISTINCT FROM OLD."requestedQuantity" THEN
    RAISE EXCEPTION 'Decided Return item quantity is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ReturnItemEvidence_identity_guard"
  BEFORE UPDATE OR DELETE ON "ReturnItemEvidence"
  FOR EACH ROW EXECUTE FUNCTION "guard_return_item_evidence_rewrite"();

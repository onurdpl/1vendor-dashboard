-- Additive, inactive per-Settlement payment ownership and Admin banking declaration.
-- No historical conversion, destination/reference backfill, or operational activation.
ALTER TABLE "VendorBillingProfile"
 ADD COLUMN "bankBeneficiaryName" TEXT,
 ADD COLUMN "bankRecordedByUserId" TEXT,
 ADD COLUMN "bankRecordedAt" TIMESTAMP(3),
 ADD COLUMN "bankVersion" INTEGER NOT NULL DEFAULT 0 CHECK ("bankVersion">=0);
CREATE TABLE "SettlementPaymentAllocation" (
 "id" TEXT PRIMARY KEY,
 "payoutBatchId" TEXT NOT NULL UNIQUE REFERENCES "PayoutBatch"("id") ON DELETE RESTRICT,
 "settlementApprovalId" TEXT NOT NULL REFERENCES "SettlementApproval"("id") ON DELETE RESTRICT,
 "vendorId" TEXT NOT NULL,"currency" TEXT NOT NULL,
 "financialContract" TEXT NOT NULL CHECK("financialContract" IN ('HISTORICAL','SETTLEMENT_SOURCES_V1')),
 "approvedAmountMinor" INTEGER NOT NULL CHECK("approvedAmountMinor">=0),
 "paymentAmountMinor" INTEGER NOT NULL CHECK("paymentAmountMinor">=0),
 "status" TEXT NOT NULL CHECK("status" IN ('ACTIVE','RELEASED','COMPLETED')),
 "membershipJson" JSONB NOT NULL,
 "destinationIban" TEXT,"destinationBeneficiary" TEXT,"destinationProfileId" TEXT,
 "destinationVersion" INTEGER,"destinationRecordedBy" TEXT,"destinationRecordedAt" TIMESTAMP(3),
 "destinationCapturedBy" TEXT,"destinationCapturedAt" TIMESTAMP(3),
 "paymentReference" TEXT UNIQUE,
 "cancellationReason" TEXT,"cancelledBy" TEXT,"confirmedEftNotSent" BOOLEAN NOT NULL DEFAULT false,
 CHECK ("paymentReference" IS NULL OR length(btrim("paymentReference"))>0),
 CHECK ("status"<>'COMPLETED' OR ("destinationIban" IS NOT NULL AND "destinationBeneficiary" IS NOT NULL AND "paymentReference" IS NOT NULL)),
 CHECK (("destinationCapturedAt" IS NULL AND "destinationIban" IS NULL AND "destinationBeneficiary" IS NULL AND "destinationProfileId" IS NULL AND "destinationVersion" IS NULL AND "destinationRecordedBy" IS NULL AND "destinationRecordedAt" IS NULL AND "destinationCapturedBy" IS NULL) OR
 ("destinationCapturedAt" IS NOT NULL AND "destinationIban" IS NOT NULL AND "destinationBeneficiary" IS NOT NULL AND
 "destinationProfileId" IS NOT NULL AND "destinationVersion" IS NOT NULL AND "destinationVersion">0 AND "destinationRecordedBy" IS NOT NULL AND "destinationRecordedAt" IS NOT NULL AND "destinationCapturedBy" IS NOT NULL)),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "releasedAt" TIMESTAMP(3),"completedAt" TIMESTAMP(3),
 CHECK(("status"='ACTIVE' AND "releasedAt" IS NULL AND "completedAt" IS NULL) OR
 ("status"='RELEASED' AND "releasedAt" IS NOT NULL AND "completedAt" IS NULL) OR
 ("status"='COMPLETED' AND "completedAt" IS NOT NULL AND "releasedAt" IS NULL)),
 CHECK("financialContract"<>'SETTLEMENT_SOURCES_V1' OR "paymentAmountMinor"="approvedAmountMinor")
);
CREATE UNIQUE INDEX "SettlementPaymentAllocation_one_live_settlement" ON "SettlementPaymentAllocation"("settlementApprovalId") WHERE "status" IN ('ACTIVE','COMPLETED');
CREATE INDEX "SettlementPaymentAllocation_vendorId_status_idx" ON "SettlementPaymentAllocation"("vendorId","status");

-- Immutable selected financial authority and captured instructions. Status is the
-- payment ownership lifecycle, not a financial reversal. Reference uniqueness is
-- an owner-approved application rule for new compatible records only.
CREATE FUNCTION guard_settlement_payment_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NOT EXISTS(SELECT 1 FROM "PayoutBatch" b JOIN "SettlementApproval" s ON s."id"=NEW."settlementApprovalId"
    WHERE b."id"=NEW."payoutBatchId" AND b."vendorId"=NEW."vendorId" AND s."vendorId"=NEW."vendorId"
      AND b."currency"=NEW."currency" AND s."currency"=NEW."currency" AND s."status"='APPROVED'
      AND b."status"='DRAFT' AND b."netAmount"*100=NEW."paymentAmountMinor" AND s."netPayableMinor"=NEW."approvedAmountMinor") THEN
   RAISE EXCEPTION 'SETTLEMENT_PAYMENT_INSERT_AUTHORITY_INVALID';
  END IF;
  RETURN NEW;
 END IF;
 IF ROW(NEW."payoutBatchId",NEW."settlementApprovalId",NEW."vendorId",NEW."currency",NEW."financialContract",NEW."approvedAmountMinor",NEW."paymentAmountMinor",NEW."membershipJson") IS DISTINCT FROM
    ROW(OLD."payoutBatchId",OLD."settlementApprovalId",OLD."vendorId",OLD."currency",OLD."financialContract",OLD."approvedAmountMinor",OLD."paymentAmountMinor",OLD."membershipJson") THEN
  RAISE EXCEPTION 'SETTLEMENT_PAYMENT_FROZEN_AUTHORITY_CHANGED';
 END IF;
 IF OLD."destinationCapturedAt" IS NOT NULL AND ROW(NEW."destinationIban",NEW."destinationBeneficiary",NEW."destinationProfileId",NEW."destinationVersion",NEW."destinationRecordedBy",NEW."destinationRecordedAt",NEW."destinationCapturedBy",NEW."destinationCapturedAt") IS DISTINCT FROM
 ROW(OLD."destinationIban",OLD."destinationBeneficiary",OLD."destinationProfileId",OLD."destinationVersion",OLD."destinationRecordedBy",OLD."destinationRecordedAt",OLD."destinationCapturedBy",OLD."destinationCapturedAt") THEN
  RAISE EXCEPTION 'SETTLEMENT_PAYMENT_FROZEN_DESTINATION_CHANGED';
 END IF;
 IF OLD."status" IN ('RELEASED','COMPLETED') AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'SETTLEMENT_PAYMENT_TERMINAL'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "SettlementPaymentAllocation_immutable" BEFORE INSERT OR UPDATE ON "SettlementPaymentAllocation" FOR EACH ROW EXECUTE FUNCTION guard_settlement_payment_allocation();

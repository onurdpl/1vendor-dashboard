-- Additive, inactive contract; no existing financial rows are converted.
CREATE TABLE "SettlementMonetaryCalculation" (
 "settlementApprovalId" TEXT PRIMARY KEY REFERENCES "SettlementApproval"("id") ON DELETE RESTRICT,
 "contractVersion" TEXT NOT NULL CHECK ("contractVersion" = 'SETTLEMENT_SOURCES_V1'),
 "effectiveCutoff" TIMESTAMP(3) NOT NULL,
 "cutoffOrigin" TEXT NOT NULL CHECK ("cutoffOrigin" IN ('MANUAL_EXPLICIT','MANUAL_CAPTURED','SCHEDULED')),
 "status" TEXT NOT NULL CHECK ("status" IN ('PROVISIONAL','FINALIZED','RELEASED')),
 "baseNetMinor" INTEGER NOT NULL CHECK ("baseNetMinor" >= 0),
 "negativeAppliedMinor" INTEGER NOT NULL CHECK ("negativeAppliedMinor" >= 0 AND "negativeAppliedMinor" <= "baseNetMinor"),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "finalizedAt" TIMESTAMP(3), "releasedAt" TIMESTAMP(3),
 CHECK (("status"='PROVISIONAL' AND "finalizedAt" IS NULL AND "releasedAt" IS NULL) OR
        ("status"='FINALIZED' AND "finalizedAt" IS NOT NULL AND "releasedAt" IS NULL) OR
        ("status"='RELEASED' AND "finalizedAt" IS NULL AND "releasedAt" IS NOT NULL))
);
CREATE TABLE "SettlementMonetaryApplication" (
 "id" TEXT PRIMARY KEY,
 "settlementApprovalId" TEXT NOT NULL REFERENCES "SettlementMonetaryCalculation"("settlementApprovalId") ON DELETE RESTRICT,
 "sourceType" TEXT NOT NULL CHECK ("sourceType" IN ('REFUND_ADJUSTMENT','VENDOR_DEBT','CORRECTION_CREDIT','CORRECTION_DEDUCTION')),
 "sourceKey" TEXT NOT NULL, "vendorId" TEXT NOT NULL REFERENCES "Vendor"("id") ON DELETE RESTRICT,
 "currency" TEXT NOT NULL, "originalAmountMinor" INTEGER NOT NULL CHECK ("originalAmountMinor">0),
 "amountMinor" INTEGER NOT NULL CHECK ("amountMinor">0 AND "amountMinor"<="originalAmountMinor"),
 "signedEffectMinor" INTEGER NOT NULL,
 "establishedAt" TIMESTAMP(3) NOT NULL, "orderingKey" TEXT NOT NULL,
 "status" TEXT NOT NULL CHECK ("status" IN ('PROVISIONAL','FINALIZED','RELEASED')),
 "sourceSnapshotJson" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "finalizedAt" TIMESTAMP(3), "releasedAt" TIMESTAMP(3),
 "refundAdjustmentId" TEXT REFERENCES "SettlementRefundAdjustment"("id") ON DELETE RESTRICT,
 "debtEventId" TEXT REFERENCES "VendorBalanceEvent"("id") ON DELETE RESTRICT,
 "correctionCreditId" TEXT REFERENCES "FinancialCorrectionCredit"("id") ON DELETE RESTRICT,
 "correctionDeductionId" TEXT REFERENCES "FinancialCorrectionDeduction"("id") ON DELETE RESTRICT,
 CHECK (("sourceType"='CORRECTION_CREDIT' AND "signedEffectMinor"="amountMinor") OR ("sourceType"<>'CORRECTION_CREDIT' AND "signedEffectMinor"=-"amountMinor")),
 CHECK (num_nonnulls("refundAdjustmentId","debtEventId","correctionCreditId","correctionDeductionId")=1),
 CHECK (("sourceType"='REFUND_ADJUSTMENT' AND "refundAdjustmentId" IS NOT NULL) OR
 ("sourceType"='VENDOR_DEBT' AND "debtEventId" IS NOT NULL) OR
 ("sourceType"='CORRECTION_CREDIT' AND "correctionCreditId" IS NOT NULL) OR
 ("sourceType"='CORRECTION_DEDUCTION' AND "correctionDeductionId" IS NOT NULL)),
 CHECK (("status"='PROVISIONAL' AND "finalizedAt" IS NULL AND "releasedAt" IS NULL) OR
 ("status"='FINALIZED' AND "finalizedAt" IS NOT NULL AND "releasedAt" IS NULL) OR
 ("status"='RELEASED' AND "finalizedAt" IS NULL AND "releasedAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "SettlementMonetaryApplication_settlementApprovalId_sourceKey_key" ON "SettlementMonetaryApplication"("settlementApprovalId","sourceKey");
CREATE INDEX "SettlementMonetaryApplication_vendorId_currency_sourceKey_status_idx" ON "SettlementMonetaryApplication"("vendorId","currency","sourceKey","status");

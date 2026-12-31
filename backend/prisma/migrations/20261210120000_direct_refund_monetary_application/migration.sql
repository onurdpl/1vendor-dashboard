-- A direct refund remains the original ledger authority. Only applications own slices.
ALTER TABLE "SettlementMonetaryApplication"
  ADD COLUMN "directRefundLedgerId" TEXT,
  ADD CONSTRAINT "SettlementMonetaryApplication_directRefundLedgerId_fkey"
    FOREIGN KEY ("directRefundLedgerId") REFERENCES "FinanceLedgerEntry"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  DROP CONSTRAINT "SettlementMonetaryApplication_sourceType_check",
  DROP CONSTRAINT "SettlementMonetaryApplication_check2",
  DROP CONSTRAINT "SettlementMonetaryApplication_check3",
  ADD CONSTRAINT "SettlementMonetaryApplication_sourceType_check"
    CHECK ("sourceType" IN ('REFUND_ADJUSTMENT','VENDOR_DEBT','CORRECTION_CREDIT','CORRECTION_DEDUCTION','DIRECT_REFUND')),
  ADD CONSTRAINT "SettlementMonetaryApplication_check2"
    CHECK (num_nonnulls("refundAdjustmentId","debtEventId","correctionCreditId","correctionDeductionId","directRefundLedgerId")=1),
  ADD CONSTRAINT "SettlementMonetaryApplication_check3"
    CHECK (("sourceType"='REFUND_ADJUSTMENT' AND "refundAdjustmentId" IS NOT NULL) OR
           ("sourceType"='VENDOR_DEBT' AND "debtEventId" IS NOT NULL) OR
           ("sourceType"='CORRECTION_CREDIT' AND "correctionCreditId" IS NOT NULL) OR
           ("sourceType"='CORRECTION_DEDUCTION' AND "correctionDeductionId" IS NOT NULL) OR
           ("sourceType"='DIRECT_REFUND' AND "directRefundLedgerId" IS NOT NULL));

CREATE INDEX "SettlementMonetaryApplication_directRefundLedgerId_status_idx"
  ON "SettlementMonetaryApplication"("directRefundLedgerId","status");

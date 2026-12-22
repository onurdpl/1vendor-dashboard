-- Preserve old direction/exclusive-effect guards; add only verified target-origin route.
CREATE OR REPLACE FUNCTION public."checkFinancialCorrectionDeductionDirection"()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE authority_route TEXT; authority_direction TEXT; authority_vendor TEXT;
DECLARE authority_currency TEXT; authority_delta INTEGER;
BEGIN
  SELECT "applicationRoute", "economicDirection", "vendorId", "currency", "vendorPayableDifferenceMinor"
    INTO authority_route, authority_direction, authority_vendor, authority_currency, authority_delta
    FROM "FinancialCorrectionAuthority" WHERE "id" = NEW."authorityId";
  IF authority_route NOT IN ('BEFORE_SETTLEMENT_VENDOR_DEDUCTION', 'APPROVED_SETTLEMENT_VENDOR_DEDUCTION', 'DRAFT_PAYOUT_VENDOR_DEDUCTION', 'REVIEW_PAYOUT_VENDOR_DEDUCTION', 'SETTLEMENT_CARRY_FORWARD_VENDOR_DEDUCTION_V1') OR
     authority_direction IS DISTINCT FROM 'VENDOR_DEDUCTION' OR
     authority_vendor IS DISTINCT FROM NEW."vendorId" OR
     authority_currency IS DISTINCT FROM NEW."currency" OR
     authority_delta IS DISTINCT FROM NEW."amountMinor" THEN
    RAISE EXCEPTION 'Financial correction deduction requires matching deduction authority';
  END IF;
  IF authority_route = 'SETTLEMENT_CARRY_FORWARD_VENDOR_DEDUCTION_V1' AND NOT EXISTS (
    SELECT 1 FROM "FinancialCorrectionAuthority" a
      JOIN "SettlementApproval" s ON s."id"=a."historicalApprovedSettlementId"
      JOIN "SettlementMonetaryCalculation" c ON c."settlementApprovalId"=s."id"
    WHERE a."id"=NEW."authorityId" AND c."contractVersion"='SETTLEMENT_SOURCES_V1'
      AND c."status"='FINALIZED' AND s."status"='APPROVED'
      AND s."vendorId"=NEW."vendorId" AND s."currency"=NEW."currency"
  ) THEN RAISE EXCEPTION 'Target correction requires finalized target origin'; END IF;
  IF EXISTS (SELECT 1 FROM "VendorBalanceEvent" WHERE "financialCorrectionAuthorityId" = NEW."authorityId") OR
     EXISTS (SELECT 1 FROM "FinancialCorrectionCredit" WHERE "authorityId" = NEW."authorityId") THEN
    RAISE EXCEPTION 'Financial correction cannot have multiple economic effects';
  END IF;
  RETURN NEW;
END;
$function$;

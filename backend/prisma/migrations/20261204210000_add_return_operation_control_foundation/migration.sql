-- CreateEnum
CREATE TYPE "ShopifyReturnCancellationAttemptState" AS ENUM ('PREPARED', 'SUBMITTING', 'CONFIRMED_CANCELLED', 'RECONCILIATION_REQUIRED', 'CONFIRMED_NOT_CANCELLED');

-- CreateEnum
CREATE TYPE "ShopifyReturnCancellationRequestOutcome" AS ENUM ('NOT_SUBMITTED', 'RESPONSE_CANCELLED', 'RESPONSE_REJECTED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "ShopifyReturnOperationControl" (
    "id" TEXT NOT NULL,
    "shopDomain" TEXT NOT NULL,
    "sourceShopifyReturnGid" TEXT NOT NULL,
    "lastObservedShopifyStatus" TEXT,
    "lastObservedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopifyReturnOperationControl_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopifyReturnCancellationAttempt" (
    "id" TEXT NOT NULL,
    "operationControlId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "state" "ShopifyReturnCancellationAttemptState" NOT NULL,
    "requestOutcome" "ShopifyReturnCancellationRequestOutcome" NOT NULL DEFAULT 'NOT_SUBMITTED',
    "preparedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittingAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "responseReceivedAt" TIMESTAMP(3),
    "responseStatus" TEXT,
    "lastObservedShopifyStatus" TEXT,
    "lastObservedAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopifyReturnCancellationAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnPhysicalArrivalEvidence" (
    "id" TEXT NOT NULL,
    "returnRecordId" TEXT NOT NULL,
    "operationControlId" TEXT NOT NULL,
    "sourceShopifyReturnGid" TEXT NOT NULL,
    "cancellationAttemptId" TEXT,
    "recordedByUserId" TEXT NOT NULL,
    "arrivedAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReturnPhysicalArrivalEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyReturnOperationControl_shopDomain_sourceShopifyRetur_key" ON "ShopifyReturnOperationControl"("shopDomain", "sourceShopifyReturnGid");

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyReturnOperationControl_id_sourceShopifyReturnGid_key" ON "ShopifyReturnOperationControl"("id", "sourceShopifyReturnGid");

-- CreateIndex
CREATE INDEX "ShopifyReturnCancellationAttempt_operationControlId_created_idx" ON "ShopifyReturnCancellationAttempt"("operationControlId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyReturnCancellationAttempt_operationControlId_generat_key" ON "ShopifyReturnCancellationAttempt"("operationControlId", "generation");

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyReturnCancellationAttempt_id_operationControlId_key" ON "ShopifyReturnCancellationAttempt"("id", "operationControlId");

-- CreateIndex
CREATE INDEX "ReturnPhysicalArrivalEvidence_returnRecordId_recordedAt_idx" ON "ReturnPhysicalArrivalEvidence"("returnRecordId", "recordedAt");

-- CreateIndex
CREATE INDEX "ReturnPhysicalArrivalEvidence_operationControlId_recordedAt_idx" ON "ReturnPhysicalArrivalEvidence"("operationControlId", "recordedAt");

-- CreateIndex
CREATE INDEX "ReturnPhysicalArrivalEvidence_recordedByUserId_idx" ON "ReturnPhysicalArrivalEvidence"("recordedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnRecord_id_sourceShopifyReturnGid_key" ON "ReturnRecord"("id", "sourceShopifyReturnGid");

-- AddForeignKey
ALTER TABLE "ShopifyReturnCancellationAttempt" ADD CONSTRAINT "ShopifyReturnCancellationAttempt_operationControlId_fkey" FOREIGN KEY ("operationControlId") REFERENCES "ShopifyReturnOperationControl"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnPhysicalArrivalEvidence" ADD CONSTRAINT "ReturnPhysicalArrivalEvidence_returnRecordId_sourceShopify_fkey" FOREIGN KEY ("returnRecordId", "sourceShopifyReturnGid") REFERENCES "ReturnRecord"("id", "sourceShopifyReturnGid") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReturnPhysicalArrivalEvidence" ADD CONSTRAINT "ReturnPhysicalArrivalEvidence_operationControlId_sourceSho_fkey" FOREIGN KEY ("operationControlId", "sourceShopifyReturnGid") REFERENCES "ShopifyReturnOperationControl"("id", "sourceShopifyReturnGid") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReturnPhysicalArrivalEvidence" ADD CONSTRAINT "ReturnPhysicalArrivalEvidence_cancellationAttemptId_operat_fkey" FOREIGN KEY ("cancellationAttemptId", "operationControlId") REFERENCES "ShopifyReturnCancellationAttempt"("id", "operationControlId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReturnPhysicalArrivalEvidence" ADD CONSTRAINT "ReturnPhysicalArrivalEvidence_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One normalized Shopify Return identity in its explicit shop scope.
ALTER TABLE "ShopifyReturnOperationControl" ADD CONSTRAINT "ShopifyReturnOperationControl_identity_check"
  CHECK (
    "shopDomain" = lower(btrim("shopDomain")) AND length("shopDomain") > 0 AND
    "sourceShopifyReturnGid" ~ '^gid://shopify/Return/[^[:space:]/]+$'
  );
ALTER TABLE "ShopifyReturnCancellationAttempt" ADD CONSTRAINT "ShopifyReturnCancellationAttempt_generation_check"
  CHECK ("generation" > 0);

-- A resolved attempt remains as history; only one unresolved claim may exist.
CREATE UNIQUE INDEX "ShopifyReturnCancellationAttempt_one_unresolved_per_control_key"
  ON "ShopifyReturnCancellationAttempt"("operationControlId")
  WHERE "state" IN ('PREPARED', 'SUBMITTING', 'RECONCILIATION_REQUIRED');

CREATE FUNCTION "guard_return_operation_control_identity"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."shopDomain" IS DISTINCT FROM OLD."shopDomain"
    OR NEW."sourceShopifyReturnGid" IS DISTINCT FROM OLD."sourceShopifyReturnGid" THEN
    RAISE EXCEPTION 'Shopify Return operation control identity is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ShopifyReturnOperationControl_identity_guard"
  BEFORE UPDATE ON "ShopifyReturnOperationControl"
  FOR EACH ROW EXECUTE FUNCTION "guard_return_operation_control_identity"();

CREATE FUNCTION "reject_return_operation_evidence_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Return operation evidence cannot be deleted';
END;
$$;
CREATE TRIGGER "ShopifyReturnCancellationAttempt_no_delete"
  BEFORE DELETE ON "ShopifyReturnCancellationAttempt"
  FOR EACH ROW EXECUTE FUNCTION "reject_return_operation_evidence_delete"();
CREATE TRIGGER "ReturnPhysicalArrivalEvidence_no_delete"
  BEFORE DELETE ON "ReturnPhysicalArrivalEvidence"
  FOR EACH ROW EXECUTE FUNCTION "reject_return_operation_evidence_delete"();

CREATE FUNCTION "guard_return_physical_arrival_rewrite"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Recorded Return physical arrival evidence is immutable';
END;
$$;
CREATE TRIGGER "ReturnPhysicalArrivalEvidence_no_rewrite"
  BEFORE UPDATE ON "ReturnPhysicalArrivalEvidence"
  FOR EACH ROW EXECUTE FUNCTION "guard_return_physical_arrival_rewrite"();

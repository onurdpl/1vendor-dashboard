BEGIN;

DROP INDEX "ShipmentExecution_allocationId_provider_key";
CREATE UNIQUE INDEX "ShipmentExecution_allocationId_vendorId_provider_key"
  ON "ShipmentExecution"("allocationId", "vendorId", "provider");

COMMIT;

ALTER TABLE "VendorShippingConfig"
  ALTER COLUMN "preferredProvider" DROP DEFAULT,
  ALTER COLUMN "preferredProvider" DROP NOT NULL;

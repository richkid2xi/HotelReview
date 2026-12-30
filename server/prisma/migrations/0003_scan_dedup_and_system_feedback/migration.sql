-- Add persistent device hash to SpotScan for scan deduplication.
ALTER TABLE "SpotScan" ADD COLUMN IF NOT EXISTS "deviceHash" TEXT;
CREATE INDEX IF NOT EXISTS "SpotScan_spotId_deviceHash_createdAt_idx" ON "SpotScan"("spotId", "deviceHash", "createdAt");

-- System feedback table (was previously created outside migrations).
CREATE TABLE IF NOT EXISTS "SystemFeedback" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "hotelId" UUID,
    "spotId" UUID,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SystemFeedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SystemFeedback_hotelId_createdAt_idx" ON "SystemFeedback"("hotelId", "createdAt");
CREATE INDEX IF NOT EXISTS "SystemFeedback_createdAt_idx" ON "SystemFeedback"("createdAt");

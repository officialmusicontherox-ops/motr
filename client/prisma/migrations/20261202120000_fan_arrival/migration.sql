-- How a brand-new listener first reached MOTR, when it was an artist's link.
ALTER TABLE "Fan" ADD COLUMN "arrivedVia" TEXT;
ALTER TABLE "Fan" ADD COLUMN "arrivedTrackId" TEXT;
ALTER TABLE "Fan" ADD COLUMN "arrivedBattleId" TEXT;
ALTER TABLE "Fan" ADD COLUMN "arrivedAt" TIMESTAMP(3);
CREATE INDEX "Fan_arrivedTrackId_arrivedAt_idx" ON "Fan"("arrivedTrackId", "arrivedAt");

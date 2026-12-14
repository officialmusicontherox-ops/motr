CREATE TABLE "ListenerReport" (
    "id" TEXT NOT NULL,
    "fanId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "trackId" TEXT,
    "battleId" TEXT,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ListenerReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ListenerReport_fanId_trackId_key" ON "ListenerReport"("fanId", "trackId");
CREATE UNIQUE INDEX "ListenerReport_fanId_battleId_key" ON "ListenerReport"("fanId", "battleId");
CREATE INDEX "ListenerReport_source_resolvedAt_idx" ON "ListenerReport"("source", "resolvedAt");

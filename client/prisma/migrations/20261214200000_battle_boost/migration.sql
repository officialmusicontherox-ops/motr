-- Battle Boost: an extra battle for one song.
ALTER TABLE "Battle" ADD COLUMN "boostTrackId" TEXT;
ALTER TABLE "Battle" ADD COLUMN "genreB" TEXT;

CREATE TABLE "BattleBoost" (
    "id" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "artistId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sessionId" TEXT,
    "cents" INTEGER NOT NULL DEFAULT 0,
    "battleId" TEXT,
    "matchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BattleBoost_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BattleBoost_sessionId_key" ON "BattleBoost"("sessionId");
CREATE UNIQUE INDEX "BattleBoost_battleId_key" ON "BattleBoost"("battleId");
CREATE INDEX "BattleBoost_matchedAt_idx" ON "BattleBoost"("matchedAt");
CREATE INDEX "BattleBoost_artistId_idx" ON "BattleBoost"("artistId");

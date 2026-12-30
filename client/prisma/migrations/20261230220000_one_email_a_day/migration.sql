-- One email per address per day. A row is taken before anything is sent, and
-- the key is what makes a second one that day impossible.
CREATE TABLE "EmailDay" (
    "email" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "subject" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmailDay_pkey" PRIMARY KEY ("day", "email")
);

-- Everybody who already had a battle email on the day this goes live.
INSERT INTO "EmailDay" ("email", "day", "subject")
SELECT DISTINCT LOWER(TRIM(a."email")), to_char(NOW() AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD'), 'battle email before the rule'
FROM "Battle" b
CROSS JOIN LATERAL (VALUES (b."trackAId", GREATEST(b."notifiedAAt", b."remindedAAt", b."resultSentAAt")), (b."trackBId", GREATEST(b."notifiedBAt", b."remindedBAt", b."resultSentBAt"))) AS s(track, at)
JOIN "Track" t ON t."id" = s.track
JOIN "Artist" a ON a."id" = t."artistId"
WHERE s.at >= (date_trunc('day', NOW() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago' AT TIME ZONE 'UTC')
ON CONFLICT DO NOTHING;

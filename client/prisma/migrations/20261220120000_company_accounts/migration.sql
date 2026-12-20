-- PR companies, labels and managers: one welcome and one Sunday roundup per
-- company, not an email per artist per event.
ALTER TABLE "Artist" ADD COLUMN "companyWelcomeAt" TIMESTAMP(3);
ALTER TABLE "Artist" ADD COLUMN "companyDigestWeek" TIMESTAMP(3);

CREATE TABLE "CompanyEmail" (
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyEmail_pkey" PRIMARY KEY ("email")
);

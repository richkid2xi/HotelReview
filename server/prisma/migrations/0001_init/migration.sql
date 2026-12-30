-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'MANAGER', 'STAFF');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('INVITED', 'ACTIVE', 'DEACTIVATED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "FormScope" AS ENUM ('HOTEL', 'ZONE', 'SPOT');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('NEW', 'READ', 'RESOLVED');

-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('LOW_RATING');

-- CreateEnum
CREATE TYPE "Plan" AS ENUM ('STARTER', 'GROWTH', 'PRO');

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIAL', 'ACTIVE', 'PAST_DUE', 'READ_ONLY');

-- CreateTable
CREATE TABLE "Hotel" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT,
    "address" TEXT,
    "contactEmail" TEXT,
    "phone" TEXT,
    "logoUrl" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Accra',
    "lowAlerts" BOOLEAN NOT NULL DEFAULT true,
    "summary" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Hotel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "authUserId" UUID,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "role" "Role" NOT NULL,
    "status" "MemberStatus" NOT NULL DEFAULT 'INVITED',
    "firstLogin" BOOLEAN NOT NULL DEFAULT true,
    "restoreStatus" "MemberStatus",
    "agreementVersion" TEXT,
    "agreementAcceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserZone" (
    "hotelId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "zoneId" UUID NOT NULL,

    CONSTRAINT "UserZone_pkey" PRIMARY KEY ("hotelId","userId","zoneId")
);

-- CreateTable
CREATE TABLE "Zone" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Zone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Spot" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "zoneId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "publicToken" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "scans" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Spot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Template" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "questions" JSONB NOT NULL,
    "createdBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Form" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "scope" "FormScope" NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "zoneId" UUID,
    "spotId" UUID,
    "draftQuestions" JSONB NOT NULL,
    "updatedBy" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Form_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FormVersion" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "formId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "questions" JSONB NOT NULL,
    "publishedBy" UUID,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FormVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Review" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "spotId" UUID NOT NULL,
    "zoneId" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "guestName" TEXT,
    "contact" TEXT,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "status" "ReviewStatus" NOT NULL DEFAULT 'NEW',
    "readAt" TIMESTAMP(3),
    "readById" UUID,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" UUID,
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Answer" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "reviewId" UUID NOT NULL,
    "prompt" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Answer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewNote" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "reviewId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" "NotificationKind" NOT NULL DEFAULT 'LOW_RATING',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "reviewId" UUID,
    "emailSentAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "plan" "Plan" NOT NULL DEFAULT 'GROWTH',
    "cycle" "BillingCycle" NOT NULL DEFAULT 'MONTHLY',
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'TRIAL',
    "trialEndsAt" TIMESTAMP(3),
    "paidUntil" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "paystackCustomerCode" TEXT,
    "paystackEmailToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "subscriptionId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'GHS',
    "status" TEXT NOT NULL,
    "paystackReference" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "details" TEXT,
    "before" TEXT,
    "after" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "User_authUserId_idx" ON "User"("authUserId");

-- CreateIndex
CREATE INDEX "User_hotelId_status_idx" ON "User"("hotelId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "User_hotelId_id_key" ON "User"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "User_hotelId_authUserId_key" ON "User"("hotelId", "authUserId");

-- CreateIndex
CREATE UNIQUE INDEX "User_hotelId_email_key" ON "User"("hotelId", "email");

-- CreateIndex
CREATE INDEX "UserZone_hotelId_zoneId_idx" ON "UserZone"("hotelId", "zoneId");

-- CreateIndex
CREATE UNIQUE INDEX "Zone_hotelId_id_key" ON "Zone"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Zone_hotelId_name_key" ON "Zone"("hotelId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Spot_publicToken_key" ON "Spot"("publicToken");

-- CreateIndex
CREATE INDEX "Spot_hotelId_zoneId_idx" ON "Spot"("hotelId", "zoneId");

-- CreateIndex
CREATE INDEX "Spot_hotelId_active_idx" ON "Spot"("hotelId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "Spot_hotelId_id_key" ON "Spot"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Spot_hotelId_zoneId_name_key" ON "Spot"("hotelId", "zoneId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Template_hotelId_id_key" ON "Template"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Template_hotelId_name_key" ON "Template"("hotelId", "name");

-- CreateIndex
CREATE INDEX "Form_hotelId_scope_idx" ON "Form"("hotelId", "scope");

-- CreateIndex
CREATE UNIQUE INDEX "Form_hotelId_id_key" ON "Form"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Form_hotelId_scopeKey_key" ON "Form"("hotelId", "scopeKey");

-- CreateIndex
CREATE INDEX "FormVersion_hotelId_formId_publishedAt_idx" ON "FormVersion"("hotelId", "formId", "publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FormVersion_hotelId_id_key" ON "FormVersion"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FormVersion_hotelId_formId_version_key" ON "FormVersion"("hotelId", "formId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "Review_reference_key" ON "Review"("reference");

-- CreateIndex
CREATE INDEX "Review_hotelId_createdAt_idx" ON "Review"("hotelId", "createdAt");

-- CreateIndex
CREATE INDEX "Review_hotelId_status_idx" ON "Review"("hotelId", "status");

-- CreateIndex
CREATE INDEX "Review_hotelId_zoneId_idx" ON "Review"("hotelId", "zoneId");

-- CreateIndex
CREATE INDEX "Review_hotelId_spotId_idx" ON "Review"("hotelId", "spotId");

-- CreateIndex
CREATE INDEX "Review_hotelId_rating_idx" ON "Review"("hotelId", "rating");

-- CreateIndex
CREATE UNIQUE INDEX "Review_hotelId_id_key" ON "Review"("hotelId", "id");

-- CreateIndex
CREATE INDEX "Answer_hotelId_reviewId_idx" ON "Answer"("hotelId", "reviewId");

-- CreateIndex
CREATE UNIQUE INDEX "Answer_hotelId_id_key" ON "Answer"("hotelId", "id");

-- CreateIndex
CREATE INDEX "ReviewNote_hotelId_reviewId_createdAt_idx" ON "ReviewNote"("hotelId", "reviewId", "createdAt");

-- CreateIndex
CREATE INDEX "ReviewNote_hotelId_authorId_idx" ON "ReviewNote"("hotelId", "authorId");

-- CreateIndex
CREATE INDEX "Notification_hotelId_userId_createdAt_idx" ON "Notification"("hotelId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_hotelId_readAt_idx" ON "Notification"("hotelId", "readAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_hotelId_id_key" ON "Notification"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_hotelId_key" ON "Subscription"("hotelId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_hotelId_id_key" ON "Subscription"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_paystackReference_key" ON "Invoice"("paystackReference");

-- CreateIndex
CREATE INDEX "Invoice_hotelId_subscriptionId_idx" ON "Invoice"("hotelId", "subscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_hotelId_id_key" ON "Invoice"("hotelId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_hotelId_number_key" ON "Invoice"("hotelId", "number");

-- CreateIndex
CREATE INDEX "AuditLog_hotelId_createdAt_idx" ON "AuditLog"("hotelId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_hotelId_actorId_idx" ON "AuditLog"("hotelId", "actorId");

-- CreateIndex
CREATE INDEX "AuditLog_hotelId_action_idx" ON "AuditLog"("hotelId", "action");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserZone" ADD CONSTRAINT "UserZone_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserZone" ADD CONSTRAINT "UserZone_hotelId_userId_fkey" FOREIGN KEY ("hotelId", "userId") REFERENCES "User"("hotelId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserZone" ADD CONSTRAINT "UserZone_hotelId_zoneId_fkey" FOREIGN KEY ("hotelId", "zoneId") REFERENCES "Zone"("hotelId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Zone" ADD CONSTRAINT "Zone_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Spot" ADD CONSTRAINT "Spot_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Spot" ADD CONSTRAINT "Spot_hotelId_zoneId_fkey" FOREIGN KEY ("hotelId", "zoneId") REFERENCES "Zone"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Template" ADD CONSTRAINT "Template_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Form" ADD CONSTRAINT "Form_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Form" ADD CONSTRAINT "Form_hotelId_zoneId_fkey" FOREIGN KEY ("hotelId", "zoneId") REFERENCES "Zone"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Form" ADD CONSTRAINT "Form_hotelId_spotId_fkey" FOREIGN KEY ("hotelId", "spotId") REFERENCES "Spot"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormVersion" ADD CONSTRAINT "FormVersion_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormVersion" ADD CONSTRAINT "FormVersion_hotelId_formId_fkey" FOREIGN KEY ("hotelId", "formId") REFERENCES "Form"("hotelId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_hotelId_spotId_fkey" FOREIGN KEY ("hotelId", "spotId") REFERENCES "Spot"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_hotelId_zoneId_fkey" FOREIGN KEY ("hotelId", "zoneId") REFERENCES "Zone"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_hotelId_readById_fkey" FOREIGN KEY ("hotelId", "readById") REFERENCES "User"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_hotelId_resolvedById_fkey" FOREIGN KEY ("hotelId", "resolvedById") REFERENCES "User"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Answer" ADD CONSTRAINT "Answer_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Answer" ADD CONSTRAINT "Answer_hotelId_reviewId_fkey" FOREIGN KEY ("hotelId", "reviewId") REFERENCES "Review"("hotelId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewNote" ADD CONSTRAINT "ReviewNote_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewNote" ADD CONSTRAINT "ReviewNote_hotelId_reviewId_fkey" FOREIGN KEY ("hotelId", "reviewId") REFERENCES "Review"("hotelId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewNote" ADD CONSTRAINT "ReviewNote_hotelId_authorId_fkey" FOREIGN KEY ("hotelId", "authorId") REFERENCES "User"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hotelId_userId_fkey" FOREIGN KEY ("hotelId", "userId") REFERENCES "User"("hotelId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_hotelId_reviewId_fkey" FOREIGN KEY ("hotelId", "reviewId") REFERENCES "Review"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_hotelId_subscriptionId_fkey" FOREIGN KEY ("hotelId", "subscriptionId") REFERENCES "Subscription"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_hotelId_actorId_fkey" FOREIGN KEY ("hotelId", "actorId") REFERENCES "User"("hotelId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Row Level Security: enabled on every table, no public policies.
-- The API connects as the table owner and enforces hotel scoping in code.
ALTER TABLE "Hotel" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserZone" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Zone" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Spot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Template" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Form" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FormVersion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Review" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Answer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReviewNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Invoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;

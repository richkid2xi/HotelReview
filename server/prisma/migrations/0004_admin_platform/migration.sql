-- Platform admin features and read-only enforcement fields.

-- Extend enums.
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'ANNOUNCEMENT';
ALTER TYPE "PlatformRole" ADD VALUE IF NOT EXISTS 'SUPPORT';
ALTER TYPE "PlatformRole" ADD VALUE IF NOT EXISTS 'FINANCE';

CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'PENDING', 'RESOLVED', 'CLOSED');

-- Alter existing tables.
ALTER TABLE "Hotel" ADD COLUMN "archivedAt" TIMESTAMP(3);

ALTER TABLE "User" ADD COLUMN "lastLoginAt" TIMESTAMP(3),
ADD COLUMN "otpHash" TEXT,
ADD COLUMN "otpExpiresAt" TIMESTAMP(3),
ADD COLUMN "sessionsRevokedAt" TIMESTAMP(3);

ALTER TABLE "Review" ADD COLUMN "ipHash" TEXT,
ADD COLUMN "flagged" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "flagReason" TEXT,
ADD COLUMN "flaggedAt" TIMESTAMP(3),
ADD COLUMN "flaggedBy" UUID;

ALTER TABLE "Spot" ADD COLUMN "hourlyLimit" INTEGER NOT NULL DEFAULT 20;

ALTER TABLE "PlatformAdmin" ADD COLUMN "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- New tables.
CREATE TABLE "AdminNote" (
    "id" UUID NOT NULL,
    "hotelId" UUID NOT NULL,
    "adminId" UUID,
    "adminEmail" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdminNote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AdminNote_hotelId_createdAt_idx" ON "AdminNote"("hotelId", "createdAt");

CREATE TABLE "SupportTicket" (
    "id" UUID NOT NULL,
    "hotelId" UUID,
    "hotelName" TEXT,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "assigneeId" UUID,
    "assigneeEmail" TEXT,
    "createdByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SupportTicket_status_createdAt_idx" ON "SupportTicket"("status", "createdAt");
CREATE INDEX "SupportTicket_hotelId_idx" ON "SupportTicket"("hotelId");

CREATE TABLE "SupportTicketEvent" (
    "id" UUID NOT NULL,
    "ticketId" UUID NOT NULL,
    "authorId" UUID,
    "authorEmail" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'NOTE',
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupportTicketEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SupportTicketEvent_ticketId_createdAt_idx" ON "SupportTicketEvent"("ticketId", "createdAt");

CREATE TABLE "Announcement" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" TEXT NOT NULL DEFAULT 'ALL',
    "inApp" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT false,
    "filterJson" TEXT,
    "recipientsCount" INTEGER NOT NULL DEFAULT 0,
    "createdByEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PlatformTemplate" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "questions" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "updatedByEmail" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlatformTemplate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformTemplate_name_key" ON "PlatformTemplate"("name");

CREATE TABLE "ViewAsSession" (
    "id" UUID NOT NULL,
    "adminId" UUID NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "hotelId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ViewAsSession_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ViewAsSession_adminId_createdAt_idx" ON "ViewAsSession"("adminId", "createdAt");
CREATE INDEX "ViewAsSession_hotelId_idx" ON "ViewAsSession"("hotelId");

CREATE TABLE "WebhookEvent" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'paystack',
    "event" TEXT NOT NULL,
    "reference" TEXT,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "signatureValid" BOOLEAN NOT NULL DEFAULT true,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WebhookEvent_createdAt_idx" ON "WebhookEvent"("createdAt");
CREATE INDEX "WebhookEvent_ok_createdAt_idx" ON "WebhookEvent"("ok", "createdAt");

CREATE TABLE "ApiErrorLog" (
    "id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "code" TEXT,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApiErrorLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApiErrorLog_createdAt_idx" ON "ApiErrorLog"("createdAt");

-- Locked reviews queries filter by hotelId + createdAt.
CREATE INDEX "Review_hotelId_createdAt_flagged_idx" ON "Review"("hotelId", "createdAt", "flagged");

-- Row Level Security for new tables (no public policies).
ALTER TABLE "AdminNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupportTicket" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupportTicketEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Announcement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ViewAsSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WebhookEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApiErrorLog" ENABLE ROW LEVEL SECURITY;

-- AlterTable
ALTER TABLE "auth"."users" ADD COLUMN     "profile_picture_url" TEXT;

-- AlterTable
ALTER TABLE "social"."friend_requests" ADD COLUMN     "archived_by_from_user" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "archived_by_to_user" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "studios"."studios" ADD COLUMN     "profile_picture_url" TEXT;

-- CreateIndex
CREATE INDEX "ix_friend_requests_from_user_archived" ON "social"."friend_requests"("from_user_id", "archived_by_from_user", "status");

-- CreateIndex
CREATE INDEX "ix_friend_requests_to_user_archived" ON "social"."friend_requests"("to_user_id", "archived_by_to_user", "status");

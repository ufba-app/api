
-- CreateTable
CREATE TABLE "gmail_send_audit" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "client_id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "recipient_count" INTEGER NOT NULL,
    "result" TEXT NOT NULL,

    CONSTRAINT "gmail_send_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gmail_send_audit_user_id_at_idx" ON "gmail_send_audit"("user_id", "at");

-- AddForeignKey
ALTER TABLE "gmail_send_audit" ADD CONSTRAINT "gmail_send_audit_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

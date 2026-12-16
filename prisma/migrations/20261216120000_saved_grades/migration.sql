-- CreateTable
CREATE TABLE "saved_grades" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "letter" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "courses" JSONB NOT NULL,
    "saved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_grades_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_grades_expires_at_idx" ON "saved_grades"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "saved_grades_user_id_letter_key" ON "saved_grades"("user_id", "letter");

-- AddForeignKey
ALTER TABLE "saved_grades" ADD CONSTRAINT "saved_grades_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

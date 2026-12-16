-- CreateTable
CREATE TABLE "sigaa_agenda_snapshots" (
    "user_id" UUID NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "auth_tag" TEXT NOT NULL,
    "read_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sigaa_agenda_snapshots_pkey" PRIMARY KEY ("user_id")
);

-- AddForeignKey
ALTER TABLE "sigaa_agenda_snapshots" ADD CONSTRAINT "sigaa_agenda_snapshots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

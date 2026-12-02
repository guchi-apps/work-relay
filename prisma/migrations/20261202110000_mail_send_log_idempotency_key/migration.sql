-- AlterTable
ALTER TABLE `mail_send_logs` ADD COLUMN `idempotencyKey` VARCHAR(191) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `mail_send_logs_kind_idempotencyKey_key` ON `mail_send_logs`(`kind`, `idempotencyKey`);

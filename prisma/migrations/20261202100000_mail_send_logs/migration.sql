-- CreateTable
CREATE TABLE `mail_send_logs` (
    `id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `subject` VARCHAR(191) NOT NULL,
    `success` BOOLEAN NOT NULL,
    `imageCount` INTEGER NULL,
    `zipBytes` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `mail_send_logs_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

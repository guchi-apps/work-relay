-- CreateTable
CREATE TABLE `apns_devices` (
    `id` VARCHAR(191) NOT NULL,
    `token` VARCHAR(200) NOT NULL,
    `environment` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `apns_devices_token_key`(`token`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;


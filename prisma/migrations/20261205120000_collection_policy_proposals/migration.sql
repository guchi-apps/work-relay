-- 判定基準・登録キーワード・除外キーワードの調整案（#508）
CREATE TABLE `collection_policy_proposals` (
    `id` VARCHAR(191) NOT NULL,
    `business` VARCHAR(32) NOT NULL,
    `activeKey` VARCHAR(32) NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'READY', 'APPLIED', 'DISCARDED', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `instruction` TEXT NOT NULL,
    `queuedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `leaseExpiresAt` DATETIME(3) NULL,
    `workerHost` VARCHAR(191) NULL,
    `failureKind` ENUM('AUTH_REQUIRED', 'RATE_LIMITED', 'INVALID_OUTPUT', 'EXECUTION_FAILED', 'TIMEOUT') NULL,
    `failureMessage` TEXT NULL,
    `basePolicy` TEXT NULL,
    `baseFeeds` JSON NULL,
    `baseExcludeKeywords` JSON NULL,
    `proposedPolicy` TEXT NULL,
    `proposedFeeds` JSON NULL,
    `proposedExcludeKeywords` JSON NULL,
    `explanation` TEXT NULL,
    `resolvedAt` DATETIME(3) NULL,
    `model` VARCHAR(191) NULL,
    `codexAuthMode` VARCHAR(191) NULL,
    `durationMs` INTEGER NULL,
    `inputTokens` INTEGER NULL,
    `outputTokens` INTEGER NULL,
    `cacheReadTokens` INTEGER NULL,
    `cacheWriteTokens` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `collection_policy_proposals_activeKey_key`(`activeKey`),
    INDEX `collection_policy_proposals_status_queuedAt_idx`(`status`, `queuedAt`),
    INDEX `collection_policy_proposals_business_queuedAt_idx`(`business`, `queuedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `collection_policy_proposals` ADD CONSTRAINT `collection_policy_proposals_business_fkey` FOREIGN KEY (`business`) REFERENCES `industry_business`(`key`) ON DELETE RESTRICT ON UPDATE CASCADE;

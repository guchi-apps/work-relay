-- 事業区分をenumからDBのマスタへ移す。
-- 区分の行はここでは投入しない（公開リポジトリに区分の内容を置かないため、#657で本番適用後に書き換えた）。

CREATE TABLE `industry_business` (
    `key` VARCHAR(32) NOT NULL,
    `label` VARCHAR(100) NOT NULL,
    `shortLabel` VARCHAR(50) NOT NULL,
    `hint` VARCHAR(255) NOT NULL DEFAULT '',
    `scope` TEXT NOT NULL,
    `defaultPolicy` TEXT NOT NULL,
    `color` VARCHAR(16) NOT NULL DEFAULT 'teal',
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `feeds` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- enum → VARCHAR（文字列はそのまま保たれる）。
ALTER TABLE `industry_information` MODIFY COLUMN `business` VARCHAR(32) NOT NULL;
ALTER TABLE `collection_search_policy` MODIFY COLUMN `business` VARCHAR(32) NOT NULL;
ALTER TABLE `article_analyses` MODIFY COLUMN `relevance` VARCHAR(32) NOT NULL;

ALTER TABLE `industry_information` ADD CONSTRAINT `industry_information_business_fkey` FOREIGN KEY (`business`) REFERENCES `industry_business`(`key`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `collection_search_policy` ADD CONSTRAINT `collection_search_policy_business_fkey` FOREIGN KEY (`business`) REFERENCES `industry_business`(`key`) ON DELETE RESTRICT ON UPDATE CASCADE;

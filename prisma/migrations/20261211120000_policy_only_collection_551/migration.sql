-- 業界ニュースの収集条件を判定基準へ集約する（#551）。
--
-- 1. 判定基準まわりのAIジョブに種類（kind）を持たせる。既存の行はすべて「AIに調整を依頼」の調整案。
-- 2. 判定基準の行が無い区分は、初期値（defaultPolicy）から作っておく。
-- 区分ごとの固定ルールを判定基準の文章へ追記する処理は、公開リポジトリに区分の内容を置かないため
-- #657で本番適用後に除いた。

ALTER TABLE `collection_policy_proposals`
    ADD COLUMN `kind` ENUM('USER_REQUEST', 'AUTO_REVIEW', 'QUERY_REFRESH') NOT NULL DEFAULT 'USER_REQUEST' AFTER `id`;

INSERT INTO `collection_search_policy` (`business`, `policy`, `updatedAt`)
SELECT b.`key`, b.`defaultPolicy`, CURRENT_TIMESTAMP(3)
FROM `industry_business` b
WHERE NOT EXISTS (SELECT 1 FROM `collection_search_policy` p WHERE p.`business` = b.`key`);

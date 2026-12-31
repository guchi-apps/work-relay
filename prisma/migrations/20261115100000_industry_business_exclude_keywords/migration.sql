-- 事業区分ごとの除外キーワードを追加する（#452）。
-- 初期値の投入は、公開リポジトリに区分の内容を置かないため#657で本番適用後に除いた。
ALTER TABLE `industry_business` ADD COLUMN `excludeKeywords` JSON NULL;

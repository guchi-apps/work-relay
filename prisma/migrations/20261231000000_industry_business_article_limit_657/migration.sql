-- 区分ごとの採用件数の上限をコードから事業マスタへ移す（#657）。
ALTER TABLE `industry_business` ADD COLUMN `articleLimit` INTEGER NULL;

-- 既存のDBでは、これまで上限を持っていた並び順3番目の区分へ引き継ぐ（区分が未登録なら何もしない）。
UPDATE `industry_business` SET `articleLimit` = 3 WHERE `sortOrder` = 3;

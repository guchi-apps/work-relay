-- 業界ニュースの収集条件を判定基準へ集約する（#551）。
--
-- 1. 判定基準まわりのAIジョブに種類（kind）を持たせる。既存の行はすべて「AIに調整を依頼」の調整案。
-- 2. 判定基準の行が無い区分は、初期値（defaultPolicy）から作っておく（下の追記で語が失われないように）。
-- 3. 収集・解析プロンプトに直書きしていた区分別の固定ルールと、除外キーワードを、判定基準の文章の末尾へ移す。
--    初期値（defaultPolicy）にも同じ文章を足す。コード側の`DEFAULT_BUSINESSES`と揃える。
--    除外キーワードの列はここでは空にしない。区分の検索語を初めて作り直したときにアプリが空にする
--    （それまではRSS・AI収集の機械的な除外として効かせる）。

ALTER TABLE `collection_policy_proposals`
    ADD COLUMN `kind` ENUM('USER_REQUEST', 'AUTO_REVIEW', 'QUERY_REFRESH') NOT NULL DEFAULT 'USER_REQUEST' AFTER `id`;

INSERT INTO `collection_search_policy` (`business`, `policy`, `updatedAt`)
SELECT b.`key`, b.`defaultPolicy`, CURRENT_TIMESTAMP(3)
FROM `industry_business` b
WHERE NOT EXISTS (SELECT 1 FROM `collection_search_policy` p WHERE p.`business` = b.`key`);

UPDATE `collection_search_policy` p
JOIN `industry_business` b ON b.`key` = p.`business`
SET p.`policy` = CONCAT_WS(CHAR(10 USING utf8mb4),
      p.`policy`,
      CASE b.`key`
        WHEN 'EXTERIOR' THEN '宅配ボックス・サインポスト・宅配ポスト・機能門柱の商品情報（新商品・仕様・価格など）を中心に紹介し、置き配・ドローン配送などの配送の事例も選ぶ。同じ名前のIT企業「サインポスト株式会社」の記事（決算・株価・システム開発など）は採用しない。「ポスト」は郵便受けとしてのポストだけを対象にし、野球のポストシーズン・役職や人事のポスト・ポストはがき・SNSの投稿（Xのポスト）など別の意味の記事は採用しない。'
        WHEN 'LOCKER' THEN '海外の事例は、新しい要素（新しい機能・形態・使い方・事業モデル）があるものだけを選ぶ。既存サービスの単なる増設・設置拠点の追加・提携拡大は採用しない。該当が無ければ海外は0件でよい。'
        WHEN 'AI' THEN 'Copilot（Microsoft Copilot・Microsoft 365 Copilot・GitHub Copilot等）を中心に扱い、Geminiが主題の記事は採用しない。採用するのは、主要な新機能・大型アップデート・新プランの追加か、業務でどう活用されているかが具体的に分かる活用事例のどちらかで、重要度が高いものだけ。企業の参入・提携・人事・資金調達・買収、細かい料金改定、小規模な修正・軽微なアップデート、噂・予想、単なる解説・入門記事は採用しない。'
        ELSE NULL
      END,
      IF(JSON_LENGTH(COALESCE(b.`excludeKeywords`, '[]')) > 0,
         CONCAT('題名や発表元に次の語を含む記事は採用しない: ', REPLACE(REPLACE(REPLACE(JSON_COMPACT(b.`excludeKeywords`), '","', '、'), '["', ''), '"]', '')),
         NULL)),
    p.`updatedAt` = CURRENT_TIMESTAMP(3);

UPDATE `industry_business` b
SET b.`defaultPolicy` = CONCAT_WS(CHAR(10 USING utf8mb4),
      b.`defaultPolicy`,
      CASE b.`key`
        WHEN 'EXTERIOR' THEN '宅配ボックス・サインポスト・宅配ポスト・機能門柱の商品情報（新商品・仕様・価格など）を中心に紹介し、置き配・ドローン配送などの配送の事例も選ぶ。同じ名前のIT企業「サインポスト株式会社」の記事（決算・株価・システム開発など）は採用しない。「ポスト」は郵便受けとしてのポストだけを対象にし、野球のポストシーズン・役職や人事のポスト・ポストはがき・SNSの投稿（Xのポスト）など別の意味の記事は採用しない。'
        WHEN 'LOCKER' THEN '海外の事例は、新しい要素（新しい機能・形態・使い方・事業モデル）があるものだけを選ぶ。既存サービスの単なる増設・設置拠点の追加・提携拡大は採用しない。該当が無ければ海外は0件でよい。'
        WHEN 'AI' THEN 'Copilot（Microsoft Copilot・Microsoft 365 Copilot・GitHub Copilot等）を中心に扱い、Geminiが主題の記事は採用しない。採用するのは、主要な新機能・大型アップデート・新プランの追加か、業務でどう活用されているかが具体的に分かる活用事例のどちらかで、重要度が高いものだけ。企業の参入・提携・人事・資金調達・買収、細かい料金改定、小規模な修正・軽微なアップデート、噂・予想、単なる解説・入門記事は採用しない。'
        ELSE NULL
      END,
      IF(JSON_LENGTH(COALESCE(b.`excludeKeywords`, '[]')) > 0,
         CONCAT('題名や発表元に次の語を含む記事は採用しない: ', REPLACE(REPLACE(REPLACE(JSON_COMPACT(b.`excludeKeywords`), '","', '、'), '["', ''), '"]', '')),
         NULL));

-- 収集条件を事業区分ごとの重点へ合わせる（#532）。
-- 調整済みの判定基準（collection_search_policy）は上書きしない。収集・解析プロンプト側の固定ルールが優先する。
-- 検索語（feeds）はエクステリアとAI関連を置き換える。除外キーワードは画面で足した語を残して追記する。
UPDATE `industry_business` SET
  `hint` = '戸建て · 宅配ボックス · サインポスト · 宅配ポスト · 機能門柱',
  `scope` = '宅配ボックス、サインポスト、宅配ポスト（郵便ポストを含む）、機能門柱の商品を中心に、置き配・ドローン配送・配送ロボットの事例、防犯（なりすまし受け取り・盗難）、施工性',
  `defaultPolicy` = '宅配ボックス・サインポスト・宅配ポスト・機能門柱の商品情報を中心に、置き配・ドローン配送などの事例も含めて、一次情報を優先する。話題の背景に出るだけの記事、人事・芸能・スポーツなど事業と直接関係しない記事は採用しない。',
  `feeds` = JSON_ARRAY(
    JSON_OBJECT('name', '宅配・住宅設備の公開情報', 'query', '(宅配ボックス OR 宅配ポスト OR 郵便ポスト OR 集合ポスト OR 玄関ポスト OR 機能門柱) (新商品 OR 発売 OR 発表 OR 導入 OR 補助金)', 'lang', 'ja'),
    JSON_OBJECT('name', 'サインポストの商品情報', 'query', 'サインポスト (表札 OR 門柱 OR 宅配 OR 外構 OR エクステリア)', 'lang', 'ja'),
    JSON_OBJECT('name', '置き配・ドローン配送の事例', 'query', '(置き配 OR ドローン配送 OR 配送ロボット) (実証 OR 事例 OR 導入)', 'lang', 'ja')),
  `excludeKeywords` = JSON_ARRAY_APPEND(COALESCE(`excludeKeywords`, JSON_ARRAY()), '$', 'サインポスト株')
WHERE `key` = 'EXTERIOR';

UPDATE `industry_business` SET
  `scope` = 'マルチロッカー、セルフ発送機、PUDO・SMARI・Amazon Hub等の受取／発送／返品、ロッカーの運用・設置・事業性。海外の事例は新しい要素（機能・形態・使い方・事業モデル）があるものだけ',
  `defaultPolicy` = 'マルチロッカーについて、商品企画、市場、導入、制度、安全性に役立つ一次情報を優先する。海外の事例は新しい要素があるものだけを採用し、単なる増設・提携拡大は採用しない。話題の背景に出るだけの記事、人事・芸能・スポーツなど事業と直接関係しない記事は採用しない。'
WHERE `key` = 'LOCKER';

UPDATE `industry_business` SET
  `hint` = 'Copilot · 生成AI · 業務活用',
  `scope` = 'Microsoft Copilot（Microsoft 365 Copilot・GitHub Copilot等）の主要な新機能・大型アップデートと、業務での具体的な活用事例。Geminiは対象外',
  `defaultPolicy` = 'Copilotについて、主要な新機能・大型アップデートと、業務での具体的な活用事例に絞って一次情報を優先する。Geminiの記事、企業の参入・提携・人事・資金調達、細かい料金改定、小規模な更新、話題の背景に出るだけの記事は採用しない。該当が無ければ採用しなくてよい。',
  `feeds` = JSON_ARRAY(
    JSON_OBJECT('name', 'Copilotの公開情報', 'query', '(Copilot OR "Microsoft 365 Copilot" OR "GitHub Copilot") (新機能 OR アップデート OR 活用事例)', 'lang', 'ja'),
    JSON_OBJECT('name', 'Copilotの海外情報', 'query', '("Microsoft Copilot" OR "Microsoft 365 Copilot" OR "GitHub Copilot") (new feature OR launches OR rollout OR use case)', 'lang', 'en')),
  `excludeKeywords` = JSON_ARRAY_APPEND(COALESCE(`excludeKeywords`, JSON_ARRAY()), '$', 'Gemini', '$', 'ジェミニ')
WHERE `key` = 'AI';

-- 区分の対象範囲（scope）に残っていた固定の除外条件を外す（#558）。
-- scopeは画面から変えられないまま収集・解析のプロンプトへ渡るため、利用者が判定基準を変えても効いてしまう。
-- 同じ条件は`20261211120000_policy_only_collection_551`で判定基準の文章へ移してある。
-- コード側の`DEFAULT_BUSINESSES`と揃える。

UPDATE `industry_business`
SET `scope` = REPLACE(`scope`, '。海外の事例は新しい要素（機能・形態・使い方・事業モデル）があるものだけ', '')
WHERE `key` = 'LOCKER';

UPDATE `industry_business`
SET `scope` = REPLACE(`scope`, '。Geminiは対象外', '')
WHERE `key` = 'AI';

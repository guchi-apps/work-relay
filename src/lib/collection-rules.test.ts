import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, it } from "node:test";
import { decideDailyRunStatus, fitsNormalizedUrlColumn, isWithinRssWindow, MAX_NORMALIZED_URL_LENGTH, RSS_WINDOW_DAYS, queryTerms, matchedKeywords } from "./collection-rules.ts";

describe("fitsNormalizedUrlColumn", () => {
  it("列幅ちょうどのURLは収まる", () => {
    assert.equal(fitsNormalizedUrlColumn("h".repeat(MAX_NORMALIZED_URL_LENGTH)), true);
  });

  it("列幅を1文字でも超えるURLは収まらない", () => {
    assert.equal(fitsNormalizedUrlColumn("h".repeat(MAX_NORMALIZED_URL_LENGTH + 1)), false);
  });
});

describe("decideDailyRunStatus", () => {
  const base = { feedCount: 3, feedFailures: 0, selectedCount: 10, articleFailures: 0 };

  it("失敗が無ければSUCCEEDED", () => {
    assert.equal(decideDailyRunStatus(base), "SUCCEEDED");
  });

  it("候補が0件でもフィードが取れていればSUCCEEDED", () => {
    assert.equal(decideDailyRunStatus({ ...base, selectedCount: 0 }), "SUCCEEDED");
  });

  it("フィードの一部が取れなければPARTIAL", () => {
    assert.equal(decideDailyRunStatus({ ...base, feedFailures: 1 }), "PARTIAL");
  });

  it("フィードが全部取れなければFAILED", () => {
    assert.equal(decideDailyRunStatus({ ...base, feedFailures: 3, selectedCount: 0 }), "FAILED");
  });

  it("記事の登録が1件だけ失敗ならPARTIAL", () => {
    assert.equal(decideDailyRunStatus({ ...base, articleFailures: 1 }), "PARTIAL");
  });

  it("登録しようとした記事が全部失敗ならFAILED", () => {
    assert.equal(decideDailyRunStatus({ ...base, articleFailures: 10 }), "FAILED");
  });
});

describe("isWithinRssWindow", () => {
  const now = new Date("2026-11-18T05:00:00+09:00");
  const DAY = 24 * 60 * 60 * 1000;

  it("直近7日以内に公開された記事は取り込む", () => {
    assert.equal(isWithinRssWindow(new Date(now.getTime() - DAY), now), true);
    assert.equal(isWithinRssWindow(new Date(now.getTime() - RSS_WINDOW_DAYS * DAY), now), true);
  });

  it("7日より前に公開された記事は取り込まない（以前の30日補足は廃止）", () => {
    assert.equal(isWithinRssWindow(new Date(now.getTime() - RSS_WINDOW_DAYS * DAY - 1), now), false);
    assert.equal(isWithinRssWindow(new Date(now.getTime() - 20 * DAY), now), false);
  });

  it("実行時点より未来の公開日は取り込まない", () => {
    assert.equal(isWithinRssWindow(new Date(now.getTime() + 60_000), now), false);
  });
});

test("queryTerms: 検索式の語だけを拾い、演算子と除外指定は落とす", () => {
  assert.deepEqual(queryTerms('(プランター OR "Garden Tool") (新商品 OR プランター) -"星占い" -求人'), ["プランター", "Garden Tool", "新商品"]);
  assert.deepEqual(queryTerms(""), []);
});

test("matchedKeywords: 一般語は保存せず、題名にある固有の語だけを返す", () => {
  assert.deepEqual(matchedKeywords("(プランター OR 散水機) (新商品 OR 発表)", "新商品のプランターを発表"), ["プランター"]);
});

test("matchedKeywords: 英数字の語は単語単位で照合する", () => {
  assert.deepEqual(matchedKeywords('(pot OR "Garden Tool" OR new)', "New spotlight on potato"), []);
  assert.deepEqual(matchedKeywords('(pot OR "Garden Tool")', "Pots and garden tools"), ["pot", "Garden Tool"]);
  assert.deepEqual(matchedKeywords("pot", "植木鉢potの新色"), ["pot"]);
});


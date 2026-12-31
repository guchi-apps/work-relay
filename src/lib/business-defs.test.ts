import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { businessKeys, businessLabel, normalizeBusinessKey, parseBusinessParam, zeroCounts } from "./business-defs.ts";
import { TEST_BUSINESSES } from "./test-businesses.ts";

describe("事業区分の定義", () => {
  it("区分が並び順どおりに並ぶ", () => {
    assert.deepEqual(businessKeys(TEST_BUSINESSES), ["GARDEN", "KITCHEN", "TREND"]);
    assert.equal(businessLabel(TEST_BUSINESSES, "TREND"), "技術動向");
  });

  it("未知の値は弾く", () => {
    assert.equal(normalizeBusinessKey(TEST_BUSINESSES, "TREND"), "TREND");
    assert.equal(normalizeBusinessKey(TEST_BUSINESSES, "OTHER"), null);
    assert.equal(normalizeBusinessKey(TEST_BUSINESSES, 1), null);
  });

  it("?business=は小文字キーを受け、未知の値は`all`に丸める", () => {
    assert.equal(parseBusinessParam(TEST_BUSINESSES, "trend"), "trend");
    assert.equal(parseBusinessParam(TEST_BUSINESSES, "unknown"), "all");
    assert.equal(parseBusinessParam(TEST_BUSINESSES, undefined), "all");
  });

  it("集計用の初期値を区分ごとに0で作る", () => {
    assert.deepEqual(zeroCounts(TEST_BUSINESSES), { GARDEN: 0, KITCHEN: 0, TREND: 0 });
  });
});

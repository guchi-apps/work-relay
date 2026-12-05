import assert from "node:assert/strict";
import { test } from "node:test";

import { FEED_COUNT_LIMIT, normalizeFeeds, sameFeeds } from "./business-defs.ts";
import { buildPolicyProposalPrompt, buildPolicyProposalSchema, parsePolicyProposalPayload } from "./collection-policy-proposal-prompt.ts";

const context = {
  label: "AI関連",
  scope: "生成AIの業務利用",
  policy: "公式発表を中心に最大3件採用する。",
  feeds: [{ name: "Gemini", query: "Gemini 新機能", lang: "ja" as const }],
  excludeKeywords: ["ポストシーズン"],
  instruction: "Claudeの話題も拾ってほしい",
  rejectedArticles: [{ title: "噂の記事", reason: "噂" }],
};

test("buildPolicyProposalPrompt: 現在値・指示・不採用記事を含む", () => {
  const prompt = buildPolicyProposalPrompt(context);
  for (const text of ["公式発表を中心に最大3件採用する。", "[日本語] Gemini: Gemini 新機能", "- ポストシーズン", "Claudeの話題も拾ってほしい", "噂の記事（理由: 噂）"]) {
    assert.ok(prompt.includes(text), text);
  }
});

test("buildPolicyProposalSchema: 4項目を必須にし、余計なキーを許さない", () => {
  const schema = buildPolicyProposalSchema() as { required: string[]; additionalProperties: boolean };
  assert.deepEqual(schema.required, ["policy", "feeds", "excludeKeywords", "explanation"]);
  assert.equal(schema.additionalProperties, false);
});

test("parsePolicyProposalPayload: 整えた案を返す", () => {
  const result = parsePolicyProposalPayload({
    policy: "  新しい基準  ",
    feeds: [{ name: "", query: " Claude   announcement ", lang: "en" }, { name: "重複", query: "claude announcement", lang: "en" }, { name: "x", query: "y", lang: "fr" }],
    excludeKeywords: ["噂", "噂", ""],
    explanation: "Claudeを足しました。",
  });
  assert.deepEqual(result, { ok: true, policy: "新しい基準", feeds: [{ name: "Claude announcement", query: "Claude announcement", lang: "en" }], excludeKeywords: ["噂"], explanation: "Claudeを足しました。" });
});

test("parsePolicyProposalPayload: 判定基準・登録キーワードが空なら案として扱わない", () => {
  assert.equal(parsePolicyProposalPayload({ policy: "", feeds: context.feeds, excludeKeywords: [], explanation: "" }).ok, false);
  assert.equal(parsePolicyProposalPayload({ policy: "基準", feeds: [], excludeKeywords: [], explanation: "" }).ok, false);
  assert.equal(parsePolicyProposalPayload(null).ok, false);
});

test("normalizeFeeds: 件数の上限で切る", () => {
  const many = Array.from({ length: FEED_COUNT_LIMIT + 5 }, (_, index) => ({ name: `n${index}`, query: `q${index}`, lang: "ja" }));
  assert.equal(normalizeFeeds(many).length, FEED_COUNT_LIMIT);
});

test("sameFeeds: 順番・名前の違いも別物として扱う", () => {
  const a = [{ name: "A", query: "a", lang: "ja" as const }, { name: "B", query: "b", lang: "en" as const }];
  assert.equal(sameFeeds(a, [...a]), true);
  assert.equal(sameFeeds(a, [a[1], a[0]]), false);
  assert.equal(sameFeeds(a, [{ ...a[0], name: "A2" }, a[1]]), false);
});

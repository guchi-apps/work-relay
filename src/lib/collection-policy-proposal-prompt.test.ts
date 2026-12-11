import assert from "node:assert/strict";
import { test } from "node:test";

import { FEED_COUNT_LIMIT, normalizeFeeds, sameFeeds } from "./business-defs.ts";
import {
  buildPolicyProposalPrompt,
  buildPolicyProposalSchema,
  buildSearchQueryPrompt,
  buildSearchQuerySchema,
  parsePolicyProposalPayload,
  parseSearchQueryPayload,
} from "./collection-policy-proposal-prompt.ts";

const context = {
  label: "AI関連",
  scope: "生成AIの業務利用",
  policy: "公式発表を中心に最大3件採用する。",
  instruction: "Claudeの話題も拾ってほしい",
  rejectedArticles: [{ title: "噂の記事", reason: "噂" }],
};

test("buildPolicyProposalPrompt: 判定基準・指示・不採用記事を含み、検索語・除外キーワードは扱わない", () => {
  const prompt = buildPolicyProposalPrompt(context);
  for (const text of ["公式発表を中心に最大3件採用する。", "Claudeの話題も拾ってほしい", "噂の記事（理由: 噂）"]) {
    assert.ok(prompt.includes(text), text);
  }
  assert.ok(!prompt.includes("除外キーワード"));
  assert.ok(!prompt.includes("登録キーワード"));
});

test("buildPolicyProposalSchema: 判定基準と説明だけを必須にし、余計なキーを許さない", () => {
  const schema = buildPolicyProposalSchema() as { required: string[]; additionalProperties: boolean };
  assert.deepEqual(schema.required, ["policy", "explanation"]);
  assert.equal(schema.additionalProperties, false);
});

test("parsePolicyProposalPayload: 整えた案を返す", () => {
  const result = parsePolicyProposalPayload({ policy: "  新しい基準  ", explanation: "Claudeを足しました。", feeds: [] });
  assert.deepEqual(result, { ok: true, policy: "新しい基準", explanation: "Claudeを足しました。" });
});

test("parsePolicyProposalPayload: 判定基準が空なら案として扱わない", () => {
  assert.equal(parsePolicyProposalPayload({ policy: "", explanation: "" }).ok, false);
  assert.equal(parsePolicyProposalPayload(null).ok, false);
});

test("buildSearchQueryPrompt: 判定基準といまの検索語を渡し、除外の書き方を示す", () => {
  const prompt = buildSearchQueryPrompt({ label: "エクステリア事業", scope: "宅配ボックス", policy: "『ポストシーズン』など野球の話題は採用しない。", feeds: [{ name: "宅配", query: "宅配ボックス 新商品", lang: "ja" }] });
  for (const text of ["『ポストシーズン』など野球の話題は採用しない。", "[日本語] 宅配: 宅配ボックス 新商品", "-\"ポストシーズン\""]) {
    assert.ok(prompt.includes(text), text);
  }
  const schema = buildSearchQuerySchema() as { required: string[]; additionalProperties: boolean };
  assert.deepEqual(schema.required, ["feeds"]);
  assert.equal(schema.additionalProperties, false);
});

test("parseSearchQueryPayload: 検索語を整え、空なら反映しない", () => {
  const result = parseSearchQueryPayload({
    feeds: [{ name: "", query: " Claude   announcement ", lang: "en" }, { name: "重複", query: "claude announcement", lang: "en" }, { name: "x", query: "y", lang: "fr" }],
  });
  assert.deepEqual(result, { ok: true, feeds: [{ name: "Claude announcement", query: "Claude announcement", lang: "en" }] });
  assert.equal(parseSearchQueryPayload({ feeds: [] }).ok, false);
  assert.equal(parseSearchQueryPayload("x").ok, false);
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

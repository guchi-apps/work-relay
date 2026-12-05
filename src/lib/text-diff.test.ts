import assert from "node:assert/strict";
import { test } from "node:test";

import { countListDiff, diffList, diffText, type DiffSegment } from "./text-diff.ts";

const join = (segments: DiffSegment[], skip: DiffSegment["type"]) => segments.filter((segment) => segment.type !== skip).map((segment) => segment.text).join("");

test("diffText: 同じ文章は一致1つだけ", () => {
  assert.deepEqual(diffText("基準", "基準"), [{ type: "equal", text: "基準" }]);
  assert.deepEqual(diffText("", ""), []);
});

test("diffText: 挿入・置き換えを文字単位で拾い、元と新の文章を復元できる", () => {
  const before = "Google・Microsoftの公式発表を確認し、最大3件採用する。";
  const after = "Google・Microsoft・Anthropicの公式発表を確認し、最大4件採用する。";
  const segments = diffText(before, after);
  assert.equal(join(segments, "insert"), before);
  assert.equal(join(segments, "delete"), after);
  assert.ok(segments.some((segment) => segment.type === "insert" && segment.text === "・Anthropic"));
  assert.ok(segments.some((segment) => segment.type === "delete" && segment.text === "3"));
  assert.ok(segments.some((segment) => segment.type === "insert" && segment.text === "4"));
});

test("diffText: 空から・空への変更は全体の追加・削除", () => {
  assert.deepEqual(diffText("", "新しい基準"), [{ type: "insert", text: "新しい基準" }]);
  assert.deepEqual(diffText("古い基準", ""), [{ type: "delete", text: "古い基準" }]);
});

test("diffText: 長い全面書き換えでも元と新の文章を復元できる", () => {
  const before = Array.from({ length: 2000 }, (_, index) => `語${index % 7}`).join("、");
  const after = Array.from({ length: 2000 }, (_, index) => `句${index % 5}`).join("。");
  const segments = diffText(before, after);
  assert.equal(join(segments, "insert"), before);
  assert.equal(join(segments, "delete"), after);
});

test("diffList: 追加・削除・変更なしを分け、追加は後ろに並べる", () => {
  const items = diffList(["a", "b", "c"], ["c", "d", "a"], (item) => item);
  assert.deepEqual(items, [
    { type: "equal", item: "a" },
    { type: "delete", item: "b" },
    { type: "equal", item: "c" },
    { type: "insert", item: "d" },
  ]);
  assert.deepEqual(countListDiff(items), { insert: 1, delete: 1, equal: 2 });
});

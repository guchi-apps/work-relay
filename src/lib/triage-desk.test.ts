import assert from "node:assert/strict";
import { test } from "node:test";
import { deskPosition, parseSelectedParam } from "./triage-desk.ts";

test("一覧が空なら何も開かない", () => {
  assert.deepEqual(deskPosition([], "a"), { selectedId: null, index: -1, prevId: null, nextId: null, afterDecisionId: null });
});

test("指定が無い・一覧に無いときは先頭を開く", () => {
  assert.equal(deskPosition(["a", "b", "c"], null).selectedId, "a");
  assert.equal(deskPosition(["a", "b", "c"], "zzz").selectedId, "a");
});

test("指定された記事と前後の記事を返す", () => {
  assert.deepEqual(deskPosition(["a", "b", "c"], "b"), { selectedId: "b", index: 1, prevId: "a", nextId: "c", afterDecisionId: "c" });
});

test("判定後は次の記事へ、末尾なら前の記事へ進む", () => {
  assert.equal(deskPosition(["a", "b", "c"], "a").afterDecisionId, "b");
  assert.equal(deskPosition(["a", "b", "c"], "c").afterDecisionId, "b");
  assert.equal(deskPosition(["a"], "a").afterDecisionId, null);
});

test("selectedは記事IDとして扱える文字だけ受け付ける", () => {
  assert.equal(parseSelectedParam("cmabc_12-3"), "cmabc_12-3");
  assert.equal(parseSelectedParam("../x"), null);
  assert.equal(parseSelectedParam(["a"]), null);
  assert.equal(parseSelectedParam(undefined), null);
});

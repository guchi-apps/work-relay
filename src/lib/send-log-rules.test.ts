import assert from "node:assert/strict";
import test from "node:test";
import { clampSubject, dayHeading, describeRow, formatBytes, groupByDay, jstDayKey, parseKindFilter, type SendLogRow } from "./send-log-rules.ts";

const row = (iso: string, overrides: Partial<SendLogRow> = {}): SendLogRow => ({ id: iso, kind: "memo", subject: "s", success: true, imageCount: null, zipBytes: null, createdAt: new Date(iso), ...overrides });

test("clampSubject: 改行を空白に寄せ191文字に切る", () => {
  assert.equal(clampSubject(" a\n b  "), "a b");
  assert.equal(clampSubject("あ".repeat(300)).length, 191);
});

test("parseKindFilter: 既知の種別だけ受け付ける", () => {
  assert.equal(parseKindFilter("image"), "image");
  assert.equal(parseKindFilter("x"), null);
  assert.equal(parseKindFilter(undefined), null);
});

test("jstDayKey: UTC15時以降は翌日になる", () => {
  assert.equal(jstDayKey(new Date("2026-12-01T14:59:00Z")), "2026-12-01");
  assert.equal(jstDayKey(new Date("2026-12-01T15:00:00Z")), "2026-12-02");
});

test("groupByDay: 日付ごとにまとめ順序を保つ", () => {
  const groups = groupByDay([row("2026-12-02T03:00:00Z"), row("2026-12-01T20:00:00Z"), row("2026-12-01T01:00:00Z")]);
  assert.deepEqual(groups.map((g) => [g.dayKey, g.rows.length]), [["2026-12-02", 2], ["2026-12-01", 1]]);
});

test("dayHeading: 今日・昨日・それ以前", () => {
  const now = new Date("2026-12-02T03:00:00Z");
  assert.equal(dayHeading("2026-12-02", now), "今日 12/2（水）");
  assert.equal(dayHeading("2026-12-01", now), "昨日 12/1（火）");
  assert.equal(dayHeading("2026-11-28", now), "11/28（土）");
});

test("describeRow/formatBytes: 写真は枚数とサイズを添える", () => {
  assert.equal(formatBytes(1_800_000), "1.7MB");
  assert.deepEqual(describeRow(row("2026-12-01T05:32:00Z", { kind: "image", imageCount: 12, zipBytes: 1_800_000 })), ["14:32", "12枚", "1.7MB"]);
  assert.deepEqual(describeRow(row("2026-12-01T05:32:00Z")), ["14:32"]);
});

test("normalizeIdempotencyKey: 空はnull・前後の空白は除き191字に収める", async () => {
  const { normalizeIdempotencyKey } = await import("./send-log-rules.ts");
  assert.equal(normalizeIdempotencyKey(undefined), null);
  assert.equal(normalizeIdempotencyKey("  "), null);
  assert.equal(normalizeIdempotencyKey(" abc "), "abc");
  assert.equal(normalizeIdempotencyKey("a".repeat(300))?.length, 191);
});

test("shouldReplaceLog: 失敗→成功だけ上書きする", async () => {
  const { shouldReplaceLog } = await import("./send-log-rules.ts");
  assert.equal(shouldReplaceLog(false, true), true);
  assert.equal(shouldReplaceLog(true, true), false);
  assert.equal(shouldReplaceLog(true, false), false);
  assert.equal(shouldReplaceLog(false, false), false);
});

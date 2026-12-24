import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SHORT_SIDE, SHORT_SIDE_STEPS, findLargestFitting } from "./image-mail-auto.ts";

test("短辺の選択肢は600〜1800の100刻み", () => {
  assert.equal(SHORT_SIDE_STEPS[0], 600);
  assert.equal(SHORT_SIDE_STEPS.at(-1), 1800);
  assert.equal(SHORT_SIDE_STEPS.length, 13);
  assert.ok(SHORT_SIDE_STEPS.includes(DEFAULT_SHORT_SIDE));
});

test("収まる最大の短辺を、どの境界でも見つける", async () => {
  for (const limit of SHORT_SIDE_STEPS) {
    let attempts = 0;
    const found = await findLargestFitting(SHORT_SIDE_STEPS, async (side) => {
      attempts += 1;
      return side <= limit ? `jpeg-${side}` : null;
    });
    assert.deepEqual(found, { value: limit, result: `jpeg-${limit}` });
    assert.ok(attempts <= 4);
  }
});

test("最小でも収まらなければnull", async () => {
  assert.equal(await findLargestFitting(SHORT_SIDE_STEPS, async () => null), null);
});

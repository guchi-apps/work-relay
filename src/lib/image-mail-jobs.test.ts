import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IMAGE_MAIL_JOB_MAX_RUNNING,
  IMAGE_MAIL_JOB_MAX_TOTAL_BYTES,
  IMAGE_MAIL_JOB_TTL_MS,
  createJobStore,
  isJobRequestTooLarge,
  type JobSnapshot,
  type PartSendResult,
} from "./image-mail-jobs.ts";

function part(partIndex: number, bytes = 10) {
  return { partIndex, imageCount: 2, idempotencyKey: `key-${partIndex}`, zip: new Uint8Array(bytes) };
}

function setup(sendPart: (partIndex: number) => Promise<PartSendResult>, clock = { t: 0 }) {
  const notified: JobSnapshot[] = [];
  let seq = 0;
  const store = createJobStore({
    sendPart: (input) => sendPart(input.partIndex),
    notify: (snapshot) => void notified.push(snapshot),
    now: () => clock.t,
    newId: () => `job-${(seq += 1)}`,
  });
  return { store, notified, clock };
}

describe("写真送信ジョブ（#495）", () => {
  it("全通を順に送り、完了を通知してZIPを解放する", async () => {
    const order: number[] = [];
    const { store, notified } = setup(async (i) => (order.push(i), { ok: true }));
    const created = store.create({ title: "現場", width: 1200, partTotal: 2, parts: [part(1), part(2)] });
    assert.deepEqual(created, { ok: true, id: "job-1" });
    await store.idle();
    assert.deepEqual(order, [1, 2]);
    const snapshot = store.get("job-1");
    assert.equal(snapshot?.status, "done");
    assert.equal(snapshot?.doneCount, 2);
    assert.equal(notified.length, 1);
    assert.equal(notified[0].status, "done");
  });

  it("失敗した通で止まり、残りは送らず、失敗を通知する", async () => {
    const order: number[] = [];
    const { store, notified } = setup(async (i) => {
      order.push(i);
      return i === 2 ? { ok: false, message: "AIDEが400" } : { ok: true };
    });
    store.create({ title: "現場", width: 1200, partTotal: 3, parts: [part(1), part(2), part(3)] });
    await store.idle();
    assert.deepEqual(order, [1, 2]);
    const snapshot = store.get("job-1");
    assert.equal(snapshot?.status, "failed");
    assert.equal(snapshot?.doneCount, 1);
    assert.match(snapshot?.message ?? "", /2\/3通目/);
    assert.deepEqual(snapshot?.parts.map((p) => p.status), ["done", "failed", "waiting"]);
    assert.equal(notified[0].status, "failed");
  });

  it("送信が例外を投げても失敗として扱う", async () => {
    const { store } = setup(async () => {
      throw new Error("boom");
    });
    store.create({ title: "t", width: 1200, partTotal: 1, parts: [part(1)] });
    await store.idle();
    assert.equal(store.get("job-1")?.status, "failed");
  });

  it("合計が上限を超えると断る", () => {
    const { store } = setup(async () => ({ ok: true }));
    const result = store.create({ title: "t", width: 1200, partTotal: 1, parts: [part(1, IMAGE_MAIL_JOB_MAX_TOTAL_BYTES + 1)] });
    assert.deepEqual(result, { ok: false, reason: "too_large" });
  });

  it("送信中のジョブが上限に達していると断る", () => {
    const { store } = setup(() => new Promise(() => {}));
    for (let i = 0; i < IMAGE_MAIL_JOB_MAX_RUNNING; i += 1) {
      assert.equal(store.create({ title: "t", width: 1200, partTotal: 1, parts: [part(1)] }).ok, true);
    }
    assert.deepEqual(store.create({ title: "t", width: 1200, partTotal: 1, parts: [part(1)] }), { ok: false, reason: "busy" });
  });

  it("完了後TTLを過ぎるとnullを返す", async () => {
    const { store, clock } = setup(async () => ({ ok: true }));
    store.create({ title: "t", width: 1200, partTotal: 1, parts: [part(1)] });
    await store.idle();
    assert.notEqual(store.get("job-1"), null);
    clock.t += IMAGE_MAIL_JOB_TTL_MS + 1;
    assert.equal(store.get("job-1"), null);
  });

  it("通番を欠いた一部の通だけでも送れる（失敗した通からの再送）", async () => {
    const order: number[] = [];
    const { store } = setup(async (i) => (order.push(i), { ok: true }));
    store.create({ title: "t", width: 1200, partTotal: 3, parts: [part(2), part(3)] });
    await store.idle();
    assert.deepEqual(order, [2, 3]);
  });

  it("本文の大きさを事前に判定する", () => {
    assert.equal(isJobRequestTooLarge("100"), false);
    assert.equal(isJobRequestTooLarge(String(100 * 1024 * 1024)), true);
    assert.equal(isJobRequestTooLarge(null), false);
  });

  it("drainは実行中のジョブが送り切るのを待ち、以後の受付を断る（#500）", async () => {
    let release: () => void = () => {};
    const { store, notified } = setup(() => new Promise((resolve) => (release = () => resolve({ ok: true }))));
    store.create({ title: "t", width: 1200, partTotal: 1, parts: [part(1)] });
    const draining = store.drain(60_000);
    assert.deepEqual(store.create({ title: "t", width: 1200, partTotal: 1, parts: [part(1)] }), { ok: false, reason: "busy" });
    release();
    assert.equal(await draining, 0);
    assert.equal(store.get("job-1")?.status, "done");
    assert.equal(notified.length, 1);
  });

  it("drainは待ち時間を過ぎたら残りの数を返す（#500）", async () => {
    const { store } = setup(() => new Promise(() => {}));
    store.create({ title: "t", width: 1200, partTotal: 1, parts: [part(1)] });
    assert.equal(await store.drain(10), 1);
  });
});

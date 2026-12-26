import assert from "node:assert/strict";
import { test } from "node:test";
import { captureNativePhotos, decodeBase64, describeDeleteResult, hasDeletableRef, hasNativeCamera, parsePendingDeletion } from "./native-photos.ts";

test("base64をバイト列に戻す", () => {
  assert.deepEqual([...decodeBase64("/9j/4A==")], [0xff, 0xd8, 0xff, 0xe0]);
});

test("削除できたら控えを捨て、特定できなかった枚数を知らせる", () => {
  const result = describeDeleteResult({ state: "deleted", deleted: 2, skipped: 1, limited: false });
  assert.equal(result.done, true);
  assert.match(result.message, /2枚を削除しました/);
  assert.match(result.message, /1枚は特定できなかった/);
});

test("取りやめ・許可なし・限定アクセスはやり直せるように控えを残す", () => {
  assert.equal(describeDeleteResult({ state: "cancelled", deleted: 0, skipped: 0, limited: false }).done, false);
  assert.equal(describeDeleteResult({ state: "denied", deleted: 0, skipped: 2, limited: false }).done, false);
  assert.equal(describeDeleteResult({ state: "none", deleted: 0, skipped: 2, limited: true }).done, false);
  assert.equal(describeDeleteResult({ state: "none", deleted: 0, skipped: 2, limited: false }).done, true);
});

test("控えは形が崩れていれば使わない", () => {
  const value = { jobId: "job-1", title: "散歩", refs: [{ kind: "asset", id: "a" }], status: "sent" };
  assert.deepEqual(parsePendingDeletion(JSON.stringify(value)), value);
  assert.equal(parsePendingDeletion(null), null);
  assert.equal(parsePendingDeletion("{"), null);
  assert.equal(parsePendingDeletion(JSON.stringify({ ...value, refs: [] })), null);
  assert.equal(parsePendingDeletion(JSON.stringify({ ...value, status: "done" })), null);
});

test("手がかりが無い写真だけなら削除の対象にしない", () => {
  assert.equal(hasDeletableRef([]), false);
  assert.equal(hasDeletableRef([{ kind: "unknown" }, { kind: "unknown" }]), false);
  assert.equal(hasDeletableRef([{ kind: "unknown" }, { kind: "asset", id: "a" }]), true);
});

test("標準カメラの連続撮影は、目印のあるビルドだけで使い、撮った順に受け取る", async () => {
  const scope = globalThis as { webkit?: unknown; workrelayCameraBurst?: boolean };
  const data: Record<string, string> = { a: "AQ==", c: "Aw==" };
  const postMessage = async (message: { action: string; token?: string }) =>
    message.action === "capture"
      ? { state: "finished", photos: ["a", "b", "c"].map((token) => ({ token, name: `${token}.jpg` })) }
      : { data: data[message.token ?? ""] };
  try {
    assert.equal(hasNativeCamera(), false);
    scope.webkit = { messageHandlers: { workrelayPhotos: { postMessage } } };
    assert.equal(hasNativeCamera(), false);
    scope.workrelayCameraBurst = true;
    assert.equal(hasNativeCamera(), true);
    const { state, files, failed } = await captureNativePhotos();
    assert.equal(state, "finished");
    assert.deepEqual(files.map((file) => file.name), ["a.jpg", "c.jpg"]);
    assert.equal(failed, 1);
  } finally {
    delete scope.webkit;
    delete scope.workrelayCameraBurst;
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { cameraFileName, canUseInlineCamera } from "./camera-rules.ts";

const browser = "Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1";
const app = "Mozilla/5.0 (iPhone) Mobile/15E148 WorkRelayIOS/2.14.0";

test("ブラウザは画面内カメラを使い、getUserMediaが無ければ使わない", () => {
  assert.equal(canUseInlineCamera({ userAgent: browser, hasGetUserMedia: true, iosInlineCamera: false }), true);
  assert.equal(canUseInlineCamera({ userAgent: browser, hasGetUserMedia: false, iosInlineCamera: false }), false);
});

test("iOSアプリは目印があるビルドだけ画面内カメラを使う", () => {
  assert.equal(canUseInlineCamera({ userAgent: app, hasGetUserMedia: true, iosInlineCamera: false }), false);
  assert.equal(canUseInlineCamera({ userAgent: app, hasGetUserMedia: true, iosInlineCamera: true }), true);
});

test("ファイル名は撮影日時と通し番号", () => {
  assert.equal(cameraFileName(new Date(2030, 0, 2, 3, 4, 5), 2), "photo-20300102-030405-2.jpg");
});

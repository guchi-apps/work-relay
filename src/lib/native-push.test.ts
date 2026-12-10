import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { confirmNativePush } from "./native-push.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const on = { state: "on", token: "ab".repeat(32), environment: "production" } as const;

test("サーバーへ登録できたときだけonにする", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 200 });
  assert.equal(await confirmNativePush(on), "on");
});

test("登録がHTTPエラーならunregistered", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 500 });
  assert.equal(await confirmNativePush(on), "unregistered");
});

test("登録が通信できなくてもunregistered", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("offline");
  };
  assert.equal(await confirmNativePush(on), "unregistered");
});

test("アプリ側がオンでなければ登録しない", async () => {
  globalThis.fetch = async () => {
    throw new Error("呼ばれないはず");
  };
  assert.equal(await confirmNativePush({ state: "off" }), "off");
  assert.equal(await confirmNativePush({ state: "denied" }), "denied");
});

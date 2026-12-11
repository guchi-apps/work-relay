import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { confirmNativePush, disableNativePush } from "./native-push.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  delete (globalThis as { window?: unknown }).window;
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

test("端末トークンが無ければ、登録せずにunregistered", async () => {
  globalThis.fetch = async () => {
    throw new Error("呼ばれないはず");
  };
  assert.equal(await confirmNativePush({ state: "on" }), "unregistered");
});

/** アプリ側の橋渡しを差し込み、呼ばれた操作を記録する */
function fakeBridge(status: object): string[] {
  const actions: string[] = [];
  const workrelayPush = {
    postMessage: async ({ action }: { action: string }) => {
      actions.push(action);
      return action === "disable" ? { state: "off" } : status;
    },
  };
  Object.assign(globalThis, { window: { webkit: { messageHandlers: { workrelayPush } } } });
  return actions;
}

test("サーバーへの登録解除が失敗しても、アプリ側はオフにする", async () => {
  for (const failing of [
    async () => new Response("{}", { status: 500 }),
    async () => {
      throw new TypeError("offline");
    },
  ]) {
    const actions = fakeBridge(on);
    globalThis.fetch = failing;
    assert.deepEqual(await disableNativePush(), { state: "off" });
    assert.deepEqual(actions, ["status", "disable"]);
  }
});

test("端末トークンが無ければ、登録解除を呼ばずにオフにする", async () => {
  const actions = fakeBridge({ state: "on" });
  globalThis.fetch = async () => {
    throw new Error("呼ばれないはず");
  };
  assert.deepEqual(await disableNativePush(), { state: "off" });
  assert.deepEqual(actions, ["status", "disable"]);
});

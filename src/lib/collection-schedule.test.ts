import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { MAX_ATTEMPTS_PER_DAY, RETRY_INTERVAL_MS, createDailyTrigger, latestScheduledAt, postAndWait } from "../../scripts/collection-schedule.mjs";

const at = (jst: string) => new Date(`${jst}+09:00`);

describe("latestScheduledAt", () => {
  it("6時ちょうど以降は当日の6時", () => {
    assert.deepEqual(latestScheduledAt(at("2026-03-10T06:00:00")), at("2026-03-10T06:00:00"));
    assert.deepEqual(latestScheduledAt(at("2026-03-10T23:59:59")), at("2026-03-10T06:00:00"));
  });

  it("6時より前は前日の6時", () => {
    assert.deepEqual(latestScheduledAt(at("2026-03-10T05:59:59")), at("2026-03-09T06:00:00"));
  });
});

describe("createDailyTrigger", () => {
  it("1日1回だけ起動し、翌朝6時にまた起動する", async () => {
    let calls = 0;
    const trigger = createDailyTrigger({ send: async () => { calls++; }, log: () => {} });
    await trigger(at("2026-03-10T06:00:00"));
    await trigger(at("2026-03-10T12:00:00"));
    await trigger(at("2026-03-11T05:59:00"));
    assert.equal(calls, 1);
    await trigger(at("2026-03-11T06:00:00"));
    assert.equal(calls, 2);
  });

  it("失敗したら間隔を空けて試し直し、上限で打ち切る", async () => {
    let calls = 0;
    const trigger = createDailyTrigger({ send: async () => { calls++; throw new Error("down"); }, log: () => {} });
    const start = at("2026-03-10T06:00:00").getTime();
    await trigger(new Date(start));
    await trigger(new Date(start + 60_000));
    assert.equal(calls, 1);
    for (let i = 1; i <= MAX_ATTEMPTS_PER_DAY + 2; i++) await trigger(new Date(start + i * RETRY_INTERVAL_MS));
    assert.equal(calls, MAX_ATTEMPTS_PER_DAY);
  });

  it("実行中は重ねて起動しない", async () => {
    let calls = 0;
    let finish = () => {};
    const trigger = createDailyTrigger({ send: () => { calls++; return new Promise<void>((resolve) => { finish = resolve; }); }, log: () => {} });
    const first = trigger(at("2026-03-10T06:00:00"));
    await trigger(at("2026-03-10T06:01:00"));
    finish();
    await first;
    assert.equal(calls, 1);
  });
});

describe("postAndWait", () => {
  async function withServer(listener: RequestListener, run: (url: string) => Promise<void>) {
    const server = createServer(listener);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }

  it("POSTとヘッダーを送り、状態コードと本文を返す", async () => {
    await withServer(
      (req, res) => { res.statusCode = 500; res.end(`${req.method} ${req.headers.authorization}`); },
      async (url) => {
        assert.deepEqual(await postAndWait(url, { headers: { authorization: "Bearer s" }, timeoutMs: 5000 }), { status: 500, body: "POST Bearer s" });
      },
    );
  });

  it("上限までに応答が無ければ失敗する", async () => {
    await withServer(
      () => {},
      async (url) => {
        await assert.rejects(postAndWait(url, { headers: {}, timeoutMs: 200 }), /応答がありませんでした/);
      },
    );
  });
});

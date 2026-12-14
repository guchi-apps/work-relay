/**
 * 日次収集を「日本時間の朝6時」に起こすための時刻の計算と、起動の管理（#583）。
 *
 * 起こすのはVPSに常駐するポーラー（`codex-analysis-worker.mjs`）。GitHub Actionsの`schedule`は
 * 数時間〜半日遅れることがあり、時刻を指定しても朝に動かないため、予備にだけ使う。
 * アプリ本体（`/api/collection/daily`）も「今日の分が済んでいるか」の判定に同じ境界を使う。
 */

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { text } from "node:stream/consumers";

export const DAILY_COLLECTION_HOUR_JST = 6;

/** 日次収集の応答を待つ上限。RSSを順に取りに行き、記事を1件ずつ登録するので5分を超えうる（#587）。 */
export const DAILY_COLLECTION_TIMEOUT_MS = 30 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const JST_OFFSET_HOURS = 9;

/** 失敗したときに、次に試すまでの間隔。 */
export const RETRY_INTERVAL_MS = 10 * 60 * 1000;
/** 1日ぶんの試行の上限。失敗し続けても収集ジョブ（Web検索）を積み直し続けない。 */
export const MAX_ATTEMPTS_PER_DAY = 6;

/** `now`以前で直近の「朝6時（JST）」。 */
export function latestScheduledAt(now) {
  const offsetMs = (JST_OFFSET_HOURS - DAILY_COLLECTION_HOUR_JST) * HOUR_MS;
  return new Date(Math.floor((now.getTime() + offsetMs) / DAY_MS) * DAY_MS - offsetMs);
}

/**
 * 定期的に呼ぶと、朝6時（JST）を過ぎた最初の回に`send()`を1度だけ実行する関数を返す。
 *
 * 状態はメモリにしか持たないため、再起動の直後にも`send()`を呼ぶ。二重の収集を防ぐのは
 * サーバー側（`onlyIfDue`）の役目で、6時に止まっていた場合の取り戻しも兼ねる。
 */
export function createDailyTrigger({ send, log }) {
  let scheduled = 0;
  let attempts = 0;
  let nextAttemptAt = 0;
  let done = false;
  let inFlight = false;

  return async function trigger(now = new Date()) {
    if (inFlight) return;
    const boundary = latestScheduledAt(now).getTime();
    if (boundary !== scheduled) {
      scheduled = boundary;
      attempts = 0;
      nextAttemptAt = 0;
      done = false;
    }
    if (done || attempts >= MAX_ATTEMPTS_PER_DAY || now.getTime() < nextAttemptAt) return;

    inFlight = true;
    attempts += 1;
    try {
      await send();
      done = true;
    } catch (error) {
      nextAttemptAt = now.getTime() + RETRY_INTERVAL_MS;
      log(`日次収集を起動できませんでした（${attempts}/${MAX_ATTEMPTS_PER_DAY}回目）: ${String(error?.message ?? error).slice(0, 300)}`);
    } finally {
      inFlight = false;
    }
  };
}

/**
 * 本文の無いPOSTを送り、応答が終わるまで最長`timeoutMs`待つ（#587）。
 *
 * `fetch`を使わないのは、応答ヘッダーが300秒以内に届かないと`signal`の指定に関係なく打ち切るため。
 * 打ち切られた側は失敗とみなして再試行するが、アプリ側の収集は動き続けるので二重に走る。
 */
export function postAndWait(url, { headers, timeoutMs }) {
  const send = new URL(url).protocol === "https:" ? httpsRequest : httpRequest;
  const signal = AbortSignal.timeout(timeoutMs);
  return new Promise((resolve, reject) => {
    const fail = (error) => reject(signal.aborted ? new Error(`${Math.round(timeoutMs / 1000)}秒以内に応答がありませんでした`) : error);
    // `agent: false`は、既定のエージェントが持つソケットの時間切れ・使い回しを避けるため。
    const request = send(url, { method: "POST", headers, agent: false, signal }, (response) => {
      text(response).then((body) => resolve({ status: response.statusCode ?? 0, body }), fail);
    });
    request.on("error", fail);
    request.end();
  });
}

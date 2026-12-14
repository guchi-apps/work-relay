#!/usr/bin/env node
/**
 * 記事AI解析の常駐ポーラー（#79・#86）。**アプリと同じVPS上でPM2が常駐させる**
 * （`deploy/ecosystem.config.js`の`research-desk-analysis-worker`）。
 *
 * Research Deskの `POST /api/internal/analysis/claim` からジョブを取り、LLMの共通の入口
 * （`llm/client.mjs`）へ流し、結果を `.../report` へ返すだけの実行役。いまの提供元は
 * ChatGPTアカウントでログイン済みの Codex CLI。**このスクリプトは提供元を知らない**（#486）。
 * **解析の観点・出力スキーマ・失敗の分類はすべてResearch Desk側が持つ**ので、プロンプトを
 * 変えてもこのスクリプトを配り直す必要はない。
 *
 * あわせて、日次収集（`POST /api/collection/daily`）を毎朝6時（JST）に起こす（#583）。
 *
 * 設定は環境変数か、リポジトリ直下の`.env`（アプリ本体と同じファイル）から読む。
 * **PM2は`.env`を読まない**ので、共有シークレットをPM2のダンプ（`~/.pm2/dump.pm2`）へ
 * 持ち出さずに済むよう、このスクリプト自身が`.env`を読む。環境変数のほうが優先。
 *
 *   RESEARCH_DESK_URL              既定 http://127.0.0.1:<PORT>（同じホストのアプリを叩く）
 *   ANALYSIS_WORKER_SECRET         Research Desk側の同名の環境変数と同じ値
 *   ANALYSIS_WORKER_HOST           既定はホスト名
 *   ANALYSIS_POLL_INTERVAL_SECONDS 既定 60
 *   ANALYSIS_MAX_JOBS              1回のclaimで取る件数。既定 1
 *   ANALYSIS_JOB_TIMEOUT_SECONDS   1件あたりの実行上限。既定 600
 *   COLLECTION_CRON_SECRET         日次収集を起こすときのシークレット。未設定なら起こさない
 *
 * 提供元ごとの環境変数（`CODEX_BIN`・`CODEX_MODEL`など）は`llm/`の各実装を参照。
 *
 * ログには記事本文・原典URL・プロンプト・シークレットを一切出さない（ジョブIDと状態だけ）。
 */

import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DAILY_COLLECTION_TIMEOUT_MS, createDailyTrigger, postAndWait } from "./collection-schedule.mjs";
import { createLlmClient } from "./llm/client.mjs";

/** このスクリプトから見たリポジトリ（VPSでは配布先ディレクトリ）の直下。 */
const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * アプリ本体と同じ`.env`から設定を読む（すでに環境にある値は上書きしない）。
 *
 * `node --env-file`を使わないのは、VPSのNodeのバージョンに依存させないため。
 * 値の引用符だけを外す簡素な実装で、`export`や複数行の値は扱わない（この用途には要らない）。
 */
function loadEnvFile(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return; // 無ければ環境変数だけで動く（開発時・systemd運用時）
  }
  for (const line of text.split("\n")) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    if (process.env[key] !== undefined) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadEnvFile(join(APP_DIR, ".env"));

// 実行役はアプリと同じホストに居る（#86）。既定の接続先をlocalhostにして、解析の要求が
// インターネットとApacheのリバースプロキシを経由しないようにする。
const DEFAULT_BASE_URL = `http://127.0.0.1:${process.env.PORT || 3115}`;
const BASE_URL = (process.env.RESEARCH_DESK_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
const SECRET = process.env.ANALYSIS_WORKER_SECRET ?? "";
const COLLECTION_SECRET = process.env.COLLECTION_CRON_SECRET ?? "";
const HOST = process.env.ANALYSIS_WORKER_HOST ?? hostname();
const POLL_INTERVAL_MS = Number(process.env.ANALYSIS_POLL_INTERVAL_SECONDS ?? 60) * 1000;
const MAX_JOBS = Number(process.env.ANALYSIS_MAX_JOBS ?? 1);
const JOB_TIMEOUT_MS = Number(process.env.ANALYSIS_JOB_TIMEOUT_SECONDS ?? 600) * 1000;

function log(message) {
  process.stdout.write(`[${new Date().toISOString()}] ${message}\n`);
}

// `.env`を読んだあとで作る。
const llm = createLlmClient({ env: process.env, log });

/**
 * 足りない設定の一覧。**足りなくてもプロセスは終わらせない**（#86）。
 *
 * PM2が常駐させるため、起動直後に`exit(1)`すると再起動ループになる。共有シークレットが
 * 本番の`.env`へ入るのはデプロイ時なので、入るまでは待つだけにして、入った後の再起動で
 * そのまま動き出せるようにする。
 */
function missingConfig() {
  return SECRET ? [] : ["ANALYSIS_WORKER_SECRET"];
}

/** 設定が足りないときの待ち時間。ログを埋めないよう、通常のポーリングより長く空ける。 */
const IDLE_INTERVAL_MS = Math.max(POLL_INTERVAL_MS, 600_000);

async function api(path, body) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) {
    // 本文にはシークレットも記事本文も含まれないが、長さは切ってログを汚さないようにする。
    throw new Error(`${path} が ${response.status} を返しました: ${text.slice(0, 200)}`);
  }
  return text ? JSON.parse(text) : {};
}

/**
 * このジョブの実行上限（ミリ秒）。サーバーがジョブに`timeoutSeconds`を付けたとき（Web検索で
 * 集める収集ジョブ。記事1件の解析より長くかかる）はそれに従い、無ければ既定値を使う。
 * サーバー側で保持期限（リース）より短い値にしてあるので、ここでは検証しない。
 */
function jobTimeoutMs(job) {
  return Number.isFinite(job.timeoutSeconds) && job.timeoutSeconds > 0 ? job.timeoutSeconds * 1000 : JOB_TIMEOUT_MS;
}

// 報告の`codexAuthMode`・`codexVersion`は提供元の認証方式・実行役の版（DBの列名に合わせた名前）。
async function handleJob(job, codexAuthMode) {
  const startedAt = Date.now();
  const run = await llm.generateJson({ jobId: job.jobId, prompt: job.prompt, outputSchema: job.outputSchema, timeoutMs: jobTimeoutMs(job) });
  const durationMs = Date.now() - startedAt;
  const base = { jobId: job.jobId, host: HOST, codexAuthMode, durationMs };

  switch (run.status) {
    case "failed":
      log(`job ${job.jobId}: 失敗（終了コード ${run.exitCode ?? "なし"}${run.timedOut ? " / 時間切れ" : ""}）`);
      await api("/api/internal/analysis/report", { ...base, status: "failed", exitCode: run.exitCode, stderrTail: run.errorText, timedOut: run.timedOut });
      return;
    case "invalid_output":
      log(`job ${job.jobId}: 出力を読み取れませんでした`);
      await api("/api/internal/analysis/report", { ...base, status: "failed", exitCode: 0, stderrTail: run.errorText });
      return;
    case "completed": {
      const reported = await api("/api/internal/analysis/report", { ...base, status: "completed", result: run.data, model: run.model, usage: run.usage, note: run.note });
      log(`job ${job.jobId}: 完了（${reported.status ?? "?"}・${Math.round(durationMs / 1000)}秒）`);
      return;
    }
    default:
      throw new Error(`未知の実行結果です: ${run.status}`);
  }
}

async function tick(codexVersion) {
  const codexAuthMode = await llm.readAuthMode();
  const { jobs } = await api("/api/internal/analysis/claim", { host: HOST, maxJobs: MAX_JOBS, codexAuthMode, codexVersion });
  if (!Array.isArray(jobs) || jobs.length === 0) return;
  log(`${jobs.length}件のジョブを取得しました（認証方式 ${codexAuthMode}）`);
  for (const job of jobs) {
    await handleJob(job, codexAuthMode);
  }
}

/** 今日の分がまだなら日次収集を実行させる。済んでいるかの判定はアプリ側が持つ（`onlyIfDue`）。 */
async function requestDailyCollection() {
  const response = await postAndWait(`${BASE_URL}/api/collection/daily?onlyIfDue=1`, {
    headers: { authorization: `Bearer ${COLLECTION_SECRET}` },
    timeoutMs: DAILY_COLLECTION_TIMEOUT_MS,
  });
  if (response.status < 200 || response.status >= 300) throw new Error(`/api/collection/daily が ${response.status} を返しました`);
  const result = JSON.parse(response.body);
  log(`日次収集: ${result.skipped ? "今日の分は実行済みです" : "実行しました"}（status=${result.status ?? "?"}）`);
}

/**
 * 朝6時の起動を見張る。ジョブの実行は数分かかるので、ポーリングのループとは別に回して
 * 起動が後ろへずれないようにする。返り値は見張りを止める関数。
 */
function watchDailyCollection() {
  if (!COLLECTION_SECRET) {
    log("COLLECTION_CRON_SECRET が無いため、日次収集は起動しません。");
    return () => {};
  }
  const trigger = createDailyTrigger({ send: requestDailyCollection, log });
  void trigger();
  const timer = setInterval(() => void trigger(), 60_000);
  return () => clearInterval(timer);
}

async function main() {
  const codexVersion = await llm.readVersion();
  log(`ポーラーを開始します（host=${HOST} / 接続先=${BASE_URL} / ${llm.providerId}=${codexVersion ?? "不明"} / 間隔${POLL_INTERVAL_MS / 1000}秒）`);

  let running = true;
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => { running = false; log(`${signal}を受け取りました。現在のジョブを終えてから停止します。`); });
  }

  const stopWatching = watchDailyCollection();

  while (running) {
    const missing = missingConfig();
    if (missing.length > 0) {
      log(`設定が足りないため待機します（${missing.join(", ")}）。値が入ったら再起動してください。`);
    } else {
      try {
        await tick(codexVersion);
      } catch (error) {
        // 1回の失敗で常駐を止めない（Research Deskの再起動・一時的な通信断で落ちないようにする）。
        log(`ポーリングに失敗しました: ${String(error.message).slice(0, 300)}`);
      }
    }
    if (!running) break;
    await new Promise((resolve) => setTimeout(resolve, missing.length > 0 ? IDLE_INTERVAL_MS : POLL_INTERVAL_MS));
  }
  stopWatching();
  log("停止しました。");
}

main();

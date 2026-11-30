/**
 * Codex CLI（ChatGPTアカウント認証）の実装。呼び出し側は`client.mjs`を通して使う。
 *
 * ChatGPTの契約枠を使うため、`OPENAI_API_KEY`は子プロセスの環境から必ず取り除く
 * （残っているとCodexがAPIキー認証へ切り替わり、従量課金で回り続けてしまう）。
 *
 *   CODEX_BIN    既定 codex
 *   CODEX_MODEL  省略可。指定するとcodexへ -m で渡す。ChatGPTアカウントのCodexがそのモデルを
 *                受け付けなかったときは、-m を外して既定のモデルでやり直し、以後このプロセスでは
 *                -m を付けない（#436）
 */

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeModelRejection, isModelRejected } from "../codex-model-diagnosis.mjs";
import { PROVIDERS } from "./catalog.mjs";

/** モデル拒否後の再試行に最低限必要な残り時間（ミリ秒）。これを下回るなら再試行せず失敗にする。 */
const MIN_RETRY_MS = 5_000;

/** 失敗の文に残す長さ。失敗の分類に足りるぶんだけ。 */
const STDERR_TAIL = 600;

/**
 * `turn.completed`のusageを、保存形式（入力はキャッシュ分を除く。Anthropicの`input_tokens`と同じ意味）へ足し込む。
 * Codexの`input_tokens`はキャッシュ読出を含むため、`cached_input_tokens`を引く。形が違えばnull（記録しない）。
 */
function addUsage(total, raw) {
  const num = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  const input = num(raw?.input_tokens);
  const output = num(raw?.output_tokens);
  if (input === null || output === null) return total;
  const cacheRead = num(raw.cached_input_tokens) ?? 0;
  const cacheWrite = num(raw.cache_write_input_tokens) ?? 0;
  const next = { inputTokens: Math.max(0, input - cacheRead - cacheWrite), outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite };
  if (!total) return next;
  return Object.fromEntries(Object.keys(next).map((key) => [key, total[key] + next[key]]));
}

/**
 * `error`・`turn.failed`イベントから失敗の文を取り出す。形は2通りある（#440）:
 * `{"type":"error","message":"..."}`と、`{"type":"error","error":{"message":"...","code":"..."}}`
 * （モデル拒否など。`turn.failed`も`error`の下に持つ）。コードは再試行判定
 * （`isModelRejected`）が読めるよう`{"code":"..."}`の形で文末へ足す。
 */
function eventErrorText(event) {
  if (event?.type !== "error" && event?.type !== "turn.failed") return null;
  const nested = event.error && typeof event.error === "object" ? event.error : null;
  const raw = event.type === "error" ? (typeof event.message === "string" && event.message !== "" ? event.message : nested?.message) : nested?.message;
  const message = typeof raw === "string" ? raw : "";
  const code = typeof nested?.code === "string" && nested.code !== "" ? JSON.stringify({ code: nested.code }) : "";
  return [message, code].filter(Boolean).join(" ") || null;
}

/**
 * 失敗の文。イベントのエラー文があれば先頭を、続けて標準エラーの末尾を並べる。
 * サーバーは末尾`STDERR_TAIL`文字だけを保存するため、合計がその長さに収まるよう両方を切る。
 */
function failureText(eventError, stderr) {
  if (!eventError) return stderr;
  const head = eventError.slice(0, Math.floor(STDERR_TAIL / 2));
  const rest = STDERR_TAIL - head.length - 3;
  return rest > 0 && stderr ? `${head} / ${stderr.slice(-rest)}` : head;
}

/**
 * @param {import("./client.mjs").LlmContext} context
 * @returns {import("./client.mjs").LlmProvider}
 */
export function createCodexProvider({ env, log }) {
  const bin = env.CODEX_BIN ?? "codex";
  const configuredModel = env[PROVIDERS.codex.modelEnv] ?? "";
  let version = null;

  /**
   * 指定モデルがChatGPTアカウントのCodexに拒否されたか（#436）。
   *
   * 本番は概算金額の単価表に合わせて`CODEX_MODEL`を送っている（#418）が、VPSのCodex CLIや
   * アカウント側がそのモデルに対応していないと、`-m`を付けた実行が毎回400で落ち、解析も収集も
   * すべて止まる。拒否されたら`-m`を外して既定のモデルでやり直し、以後はこのプロセスの間
   * `-m`を付けない（デプロイ等で再起動すれば、もう一度指定どおりに試す）。
   */
  let modelRejected = false;

  async function readVersion() {
    version = await new Promise((resolve) => {
      const child = spawn(bin, ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
      let out = "";
      child.stdout.on("data", (chunk) => { out += chunk; });
      child.on("error", () => resolve(null));
      child.on("close", () => resolve(out.trim() || null));
    });
    return version;
  }

  /**
   * Codexの認証方式を`~/.codex/auth.json`から読む。
   *
   * `codex login status`の文言に頼らず、`auth_mode`をそのまま返す（`chatgpt`以外だと
   * Research Desk側が`auth_required`として扱い、APIキー認証で回り続けるのを止める）。
   */
  async function readAuthMode() {
    const codexHome = env.CODEX_HOME ?? join(env.HOME ?? "", ".codex");
    try {
      const parsed = JSON.parse(await readFile(join(codexHome, "auth.json"), "utf8"));
      if (typeof parsed.OPENAI_API_KEY === "string" && parsed.OPENAI_API_KEY !== "") return "api_key";
      return typeof parsed.auth_mode === "string" ? parsed.auth_mode : "unknown";
    } catch {
      return "not_logged_in";
    }
  }

  /**
   * `codex exec`を1回実行する。
   *
   * `--output-schema`で最終応答の形を縛り、`-o`でその応答だけをファイルへ書かせる
   * （標準出力を解析すると、進捗表示が混ざったときに壊れるため）。
   */
  async function runCodex(request, workDir, model, timeoutMs) {
    const schemaPath = join(workDir, "schema.json");
    const outputPath = join(workDir, "result.json");
    await writeFile(schemaPath, JSON.stringify(request.outputSchema), "utf8");

    const args = [
      "exec",
      "--sandbox", "read-only",
      "--skip-git-repo-check",
      "--ephemeral",
      "--color", "never",
      // 標準出力をJSONLにして、`turn.completed`のトークン数だけを読む（最終応答は`-o`のファイルから読む）。
      "--json",
      // 関連情報の追加調査（一次情報の裏取り）にWeb検索を使う。`codex exec`は`--search`を
      // 受け付けないため、設定の上書きで有効にする。
      "-c", "tools.web_search=true",
      "--output-schema", schemaPath,
      "-o", outputPath,
      "-C", workDir,
    ];
    if (model) args.push("-m", model);
    // プロンプトは引数ではなく標準入力から渡す。記事本文がプロセス一覧（ps）に出ないようにするため。
    args.push("-");

    // ChatGPTの契約枠だけを使う。APIキーが環境に残っていてもCodexへ渡さない。
    const childEnv = { ...env };
    delete childEnv.OPENAI_API_KEY;

    return new Promise((resolve) => {
      const child = spawn(bin, args, { env: childEnv, cwd: workDir, stdio: ["pipe", "pipe", "pipe"] });
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);

      // 標準出力は最終応答と同じ内容を含むため保持しない（ログにも残さない）。
      // 行ごとに見て、`turn.completed`のusageだけを拾う（複数ターンなら合算）。
      let usage = null;
      // 失敗時のエラー文（`error`・`turn.failed`イベント）。標準エラーは末尾しか送らないため、
      // 先頭にある「unexpected status 403」のような肝心の部分が切れる（#432）。こちらは先頭を残す。
      let eventError = null;
      let pending = "";
      const readLine = (line) => {
        if (!line.includes("turn.completed") && !line.includes("error") && !line.includes("turn.failed")) return;
        try {
          const event = JSON.parse(line);
          if (event.type === "turn.completed") usage = addUsage(usage, event.usage);
          const message = eventErrorText(event);
          if (message) eventError = message;
        } catch { /* 進捗行などJSONでない行は無視する */ }
      };
      child.stdout.on("data", (chunk) => {
        pending += chunk;
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        lines.forEach(readLine);
      });
      child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-STDERR_TAIL); });
      child.on("error", (error) => { clearTimeout(timer); resolve({ exitCode: null, stderr: String(error.message).slice(-STDERR_TAIL), timedOut, usage: null }); });
      child.on("close", (code) => { clearTimeout(timer); readLine(pending); resolve({ exitCode: code, stderr: failureText(eventError, stderr), timedOut, outputPath, usage }); });

      child.stdin.end(request.prompt);
    });
  }

  async function generateJson(request) {
    const startedAt = Date.now();
    const workDir = await mkdtemp(join(tmpdir(), "research-desk-analysis-"));
    try {
      let model = modelRejected ? "" : configuredModel;
      // 上限は依頼全体で1回だけ数える（#440）。再試行に同じ上限をもう一度与えると、最初の実行の
      // 所要時間ぶんだけサーバー側のリース（15分）を超え、別のポーラーに同じジョブを横取りされる。
      const deadline = startedAt + request.timeoutMs;
      let run = await runCodex(request, workDir, model, deadline - Date.now());
      // 既定のモデルでやり直したときの説明。完了報告に添えて、画面でも原因が読めるようにする。
      let note = null;
      if (model && run.exitCode !== 0 && !run.timedOut && isModelRejected(run.stderr)) {
        modelRejected = true;
        const remainingMs = deadline - Date.now();
        const rejection = { stderr: run.stderr, model, codexVersion: version };
        if (remainingMs >= MIN_RETRY_MS) {
          log(`job ${request.jobId}: ${describeModelRejection({ ...rejection, retried: true })}（以後このプロセスでは -m を付けません）`);
          note = describeModelRejection({ ...rejection, retried: true, done: true });
          model = "";
          run = await runCodex(request, workDir, model, remainingMs);
        } else {
          log(`job ${request.jobId}: ${describeModelRejection({ ...rejection, retried: false })}残り時間が足りないためやり直さず失敗として報告します（以後このプロセスでは -m を付けません）`);
        }
      }

      if (run.exitCode !== 0 || run.timedOut) {
        return { status: "failed", exitCode: run.exitCode, errorText: run.stderr, timedOut: run.timedOut };
      }

      try {
        const data = JSON.parse(await readFile(run.outputPath, "utf8"));
        return { status: "completed", data, model: model || null, usage: run.usage, note };
      } catch (error) {
        return { status: "invalid_output", errorText: `最終応答をJSONとして読めませんでした: ${String(error.message).slice(0, 200)}` };
      }
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  return { readVersion, readAuthMode, generateJson };
}

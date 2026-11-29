/**
 * LLMを呼ぶ共通の入口（#486）。呼び出し側（常駐ポーラー）は提供元を知らず、ここだけを使う。
 *
 * 提供元の実装（アダプター）は次の形を返す。
 *
 * - `readVersion()`: 実行役の版。取れなければnull
 * - `readAuthMode()`: いまの認証方式（`catalog.mjs`の`authMode`と一致すれば想定どおり）
 * - `generateJson(request)`: プロンプトを渡し、出力スキーマに沿ったJSONを受け取る
 */

import { createCodexProvider } from "./codex-provider.mjs";
import { ACTIVE_PROVIDER_ID } from "./catalog.mjs";

/**
 * @typedef {{ jobId: string, prompt: string, outputSchema: unknown, timeoutMs: number }} LlmRequest
 * @typedef {{ inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number }} LlmUsage
 *   入力はキャッシュ読出・書込を除いた分。
 * @typedef {(
 *   { status: "completed", data: unknown, model: string | null, usage: LlmUsage | null, note: string | null } |
 *   { status: "failed", exitCode: number | null, errorText: string, timedOut: boolean } |
 *   { status: "invalid_output", errorText: string }
 * )} LlmResult
 * @typedef {{
 *   readVersion: () => Promise<string | null>,
 *   readAuthMode: () => Promise<string>,
 *   generateJson: (request: LlmRequest) => Promise<LlmResult>,
 * }} LlmProvider
 * @typedef {{ env: Record<string, string | undefined>, log: (message: string) => void }} LlmContext
 */

/**
 * 提供元IDごとの実装。`catalog.mjs`の`PROVIDERS`と同じキーを揃える（テストで確かめる）。
 * @type {Record<import("./catalog.mjs").ProviderId, (context: LlmContext) => LlmProvider>}
 */
export const ADAPTERS = {
  codex: createCodexProvider,
};

/**
 * @param {LlmContext & { providerId?: string }} options
 * @returns {LlmProvider & { providerId: string }}
 */
export function createLlmClient({ providerId = ACTIVE_PROVIDER_ID, env, log }) {
  if (!Object.hasOwn(ADAPTERS, providerId)) {
    throw new Error(`未知のLLM提供元です: ${providerId}`);
  }
  const create = ADAPTERS[/** @type {import("./catalog.mjs").ProviderId} */ (providerId)];
  return { providerId, ...create({ env, log }) };
}

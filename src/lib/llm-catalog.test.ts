// 提供元・モデルの一覧（#486）と、それを使う側の食い違いを検出する。
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { ACTIVE_PROVIDER_ID, MODELS, PROVIDERS, authModeLabel } from "../../scripts/llm/catalog.mjs";
import { ADAPTERS, createLlmClient } from "../../scripts/llm/client.mjs";

const ROOT = join(import.meta.dirname, "../..");
const DEPLOY = readFileSync(join(ROOT, ".github/workflows/deploy.yml"), "utf8");

/** ポーラーから相対importでたどれるファイル（リポジトリ直下からの相対パス）。 */
function workerFiles(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const [, spec] of readFileSync(join(ROOT, entry), "utf8").matchAll(/^import [^\n]*? from "(\.[^"]+)";$/gm)) {
    workerFiles(relative(ROOT, join(ROOT, dirname(entry), spec)), seen);
  }
  return seen;
}

describe("LLMの提供元・モデルの一覧", () => {
  it("IDはキーと一致し、モデルは登録済みの提供元を指す", () => {
    for (const [key, provider] of Object.entries(PROVIDERS)) assert.equal(provider.id, key);
    for (const model of Object.values(MODELS)) assert.ok(Object.hasOwn(PROVIDERS, model.provider));
    assert.ok(Object.hasOwn(PROVIDERS, ACTIVE_PROVIDER_ID));
  });

  it("提供元ごとの実装が過不足なく揃っている", () => {
    assert.deepEqual(Object.keys(ADAPTERS).sort(), Object.keys(PROVIDERS).sort());
  });

  it("未知の提供元は既定へ落とさず失敗させる", () => {
    assert.throws(() => createLlmClient({ providerId: "unknown", env: {}, log: () => {} }), /未知のLLM提供元/);
  });

  it("想定外の認証方式は表示名へ置き換えず、そのまま出す", () => {
    assert.equal(authModeLabel("chatgpt"), "ChatGPTアカウント");
    assert.equal(authModeLabel("api_key"), "api_key");
    assert.equal(authModeLabel(null), "不明");
  });

  it("本番へ指定するモデルは一覧にある", () => {
    const model = /"CODEX_MODEL=([^"]+)"/.exec(DEPLOY)?.[1];
    assert.ok(model && Object.hasOwn(MODELS, model), `一覧に無いモデルです: ${model}`);
  });

  it("ポーラーがimportするファイルは、すべて本番の配布物に入る", () => {
    const archive = DEPLOY.slice(DEPLOY.indexOf("tar -czf deploy.tar.gz"), DEPLOY.indexOf("- name: Upload artifact"));
    const entries = archive.split("\n").map((line) => line.replace(/\\$/, "").trim());
    const files = [...workerFiles("scripts/codex-analysis-worker.mjs")];
    assert.ok(files.includes("scripts/llm/codex-provider.mjs"));
    for (const file of files) {
      assert.ok(entries.some((entry) => file === entry || file.startsWith(`${entry}/`)), `配布物に入っていません: ${file}`);
    }
  });
});

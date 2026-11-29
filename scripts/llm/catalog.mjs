/**
 * LLMの提供元とモデルの一覧（#486）。**ここが唯一の定義**で、常駐ポーラー（Node.js）と
 * アプリ本体（Next.js）の両方がimportする。ポーラーはTypeScriptを読まないため`.mjs`に置く。
 * ファイル・環境変数・DBに触れない純粋な定義だけを置くこと（画面のコンポーネントからも読む）。
 *
 * 足す手順は`docs/llm-providers.md`。
 *
 * 単価はここに持たない。このアプリは費用を計算せず、概算金額はStatusHubの単価表が
 * モデルIDから出す（#415・#418）。
 */

export const PROVIDERS = /** @type {const} */ ({
  codex: {
    id: "codex",
    /** 実行役の表示名。 */
    label: "Codex CLI",
    shortLabel: "Codex",
    /** 利用者から見た契約先のサービス名。 */
    serviceName: "ChatGPT",
    /** 想定どおりの認証方式。これ以外で動いていたら止めて人へ知らせる（従量課金を避ける）。 */
    authMode: "chatgpt",
    authModeLabel: "ChatGPTアカウント",
    /** ログインし直すコマンドと、状態を確かめるコマンド（画面の案内に出す）。 */
    loginCommand: "codex login",
    loginStatusCommand: "codex login status",
    /** モデルを指定する環境変数。未設定なら提供元の既定のモデルを使う。 */
    modelEnv: "CODEX_MODEL",
    /** 使ったモデルが分からない実行（model=null）を使用量の集計でまとめるID。 */
    unknownModelId: "codex",
  },
});

/** @typedef {keyof typeof PROVIDERS} ProviderId */

/**
 * 使うモデルの一覧。キーが提供元へ渡すモデルIDで、StatusHubの単価表と同じIDにする。
 * 一覧に無いIDを環境変数で指定しても実行はできる（概算金額が出ないことがある）。
 */
export const MODELS = /** @type {const} */ ({
  "gpt-6-luna": { provider: "codex", label: "GPT-6 Luna" },
});

/** @typedef {keyof typeof MODELS} ModelId */

/**
 * いま使う提供元。ポーラーの実行と、サーバー側の認証判定・失敗の分類・画面の文言が揃ってこれを見る。
 * @type {ProviderId}
 */
export const ACTIVE_PROVIDER_ID = "codex";

export const ACTIVE_PROVIDER = PROVIDERS[ACTIVE_PROVIDER_ID];

/**
 * 報告された認証方式の表示名。想定外の値は隠さずそのまま出す。
 * @param {string | null | undefined} authMode
 */
export function authModeLabel(authMode) {
  return authMode === ACTIVE_PROVIDER.authMode ? ACTIVE_PROVIDER.authModeLabel : (authMode ?? "不明");
}

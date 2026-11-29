# LLMの提供元・モデル（#486）

このアプリがLLMを呼ぶのは常駐ポーラー（`scripts/codex-analysis-worker.mjs`）だけで、
Next.jsのサーバーは外部AIへ接続しない。いまの提供元はCodex CLI（ChatGPTアカウント認証）の1つ。

## 構成

| 場所 | 役割 |
|---|---|
| `scripts/llm/catalog.mjs` | **提供元・モデルの一覧（唯一の定義）**と、使う提供元`ACTIVE_PROVIDER_ID` |
| `scripts/llm/client.mjs` | 共通の入口`createLlmClient()`と、提供元ごとの実装の対応表`ADAPTERS` |
| `scripts/llm/codex-provider.mjs` | Codex CLIの実装（引数・認証の読み取り・使用量の換算・モデル拒否時の再試行） |
| `src/lib/analysis-job-rules.ts`の`FAILURE_PROFILES` | 提供元ごとの失敗の見分け方と、画面に出す直し方の文 |

呼び出し側（ポーラー・画面）は提供元を名指ししない。画面の名称・認証方式は`catalog.mjs`から引く。

単価は持たない。このアプリは費用を計算せず、`GET /api/internal/ai-usage`がモデルIDと
トークン数を返し、StatusHubの単価表が概算金額を出す（#415・#418）。

## モデルを足す

1. `catalog.mjs`の`MODELS`へ、提供元へ渡すモデルIDをキーにして足す
2. StatusHubの単価表（`status-hub`の`models.ts`）に同じIDがあるか確かめる。無いと単価不明になる
3. 本番で使うなら`.github/workflows/deploy.yml`の`CODEX_MODEL=…`を変える（一覧に無いIDはテストで落ちる）

## 提供元を足す

1. `catalog.mjs`の`PROVIDERS`へ1件足す
2. `scripts/llm/<提供元>-provider.mjs`を作り、`client.mjs`の`ADAPTERS`へ登録する
   - `readVersion()`・`readAuthMode()`・`generateJson()`を持つ（型は`client.mjs`のJSDoc）
   - `generateJson()`は`completed`・`failed`・`invalid_output`のどれかを返す。`timeoutMs`は再試行を含めた全体の上限
   - 使用量の入力トークンは、キャッシュ読出・書込を除いた分にする
   - **成功時の`model`は必ず実際のモデルIDにする。** DBは提供元を持たず、`model`がnullの行は
     集計でCodexのもの（`codex`）として扱う
3. `analysis-job-rules.ts`の`FAILURE_PROFILES`を書く（書かないと型エラー）
4. 使い始めるときは`ACTIVE_PROVIDER_ID`を変える。モデルを指定する環境変数は`modelEnv`に書き、
   本番へ入れる環境変数は`CLAUDE.md`の「環境変数を1つ足すときに触る場所」に従う

`ADAPTERS`の過不足は`src/lib/llm-catalog.test.ts`が検出する。

## まだできないこと

- **同時に使える提供元は1つ。** ジョブごとに提供元を選ぶには、ジョブ・報告・DBに提供元の列が要る
- 報告の`codexAuthMode`・`codexVersion`（DBの列名も同じ）は「提供元の認証方式・実行役の版」の意味で使う。
  改名にはマイグレーションが要るため#486では変えていない
- 解析状況の「認証方式」は`ACTIVE_PROVIDER_ID`と比べるので、切り替えた直後は古いポーラーの報告が認証待ちになる
- プロセス名・スクリプト名（`codex-analysis-worker`）は本番のPM2の設定に合わせたまま

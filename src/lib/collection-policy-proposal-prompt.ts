/**
 * 判定基準の調整案（#508）と、判定基準からRSSの検索語を作り直すジョブ（#551）のプロンプト・出力スキーマ・結果検証。
 *
 * 「AIに調整を依頼」で積んだジョブ・判定基準を登録し直したときに積む検索語の作り直しを、記事解析・
 * 収集と同じ常駐ポーラーが実行する。ポーラーは`jobId`・`prompt`・`outputSchema`しか見ないので、
 * ここで作った文面とスキーマをclaimの応答へ載せる。`pnpm test`の対象にするため、Prisma・DBには触れない。
 *
 * **利用者が触るのは判定基準だけ**（#551）。調整案は判定基準だけを返し、RSSの検索語は判定基準が
 * 変わるたびにこのファイルの`buildSearchQueryPrompt()`で作り直す（画面には出さない）。
 */

// `@/`のエイリアスは`node --test`の実行時には解決されないため、相対パス＋拡張子で書く。
import { FEED_COUNT_LIMIT, normalizeFeeds, type BusinessFeed } from "./business-defs.ts";

/** 調整案の作成は記事を集めないので、収集（13分）より短くてよい。リース（15分）より短く保つ。 */
export const POLICY_PROPOSAL_TIMEOUT_SECONDS = 300;
export const POLICY_TEXT_LIMIT = 4000;
const EXPLANATION_LIMIT = 1000;

type RejectedArticle = { title: string; reason: string | null };

export type PolicyProposalContext = {
  label: string;
  scope: string;
  policy: string;
  instruction: string;
  rejectedArticles: RejectedArticle[];
};

const LANG_LABEL: Record<BusinessFeed["lang"], string> = { ja: "日本語", en: "英語" };

function rejectedSection(articles: RejectedArticle[]): string[] {
  return articles.length
    ? ["## 利用者が不採用にした最近の記事（参考）", "", ...articles.map((article) => `- ${article.title}${article.reason ? `（理由: ${article.reason}）` : ""}`), ""]
    : [];
}

export function buildPolicyProposalPrompt(context: PolicyProposalContext): string {
  return [
    "あなたは業界ニュースの自動収集の設定を整えるアシスタントです。利用者の指示に沿って、下記の事業区分の「判定基準」の調整案を作ってください。",
    "判定基準は、AIがWeb検索で記事を集めるときと、集めた記事を採用するか判定するときの両方に使う唯一の条件です（検索語はこの判定基準から別途自動で作ります）。",
    "記事を探す必要はありません。Web検索は使わず、手元の情報だけで案を作ってください。指定されたJSON Schemaに合うJSONだけを最終応答として返し、説明文・前置き・コードフェンスは付けないでください。",
    "",
    `## 事業区分: ${context.label}`,
    "",
    `対象範囲: ${context.scope}`,
    "",
    "## いまの判定基準",
    "",
    context.policy,
    "",
    ...rejectedSection(context.rejectedArticles),
    "## 利用者からの指示",
    "",
    context.instruction,
    "",
    "## 案の作り方",
    "",
    "- policy: 調整後の判定基準の全文。指示に関係しない部分は、いまの文面をできるだけそのまま残してください（差分として利用者に見せるため、言い回しだけの書き換えはしない）。",
    "- 特定の語を含む記事を外したいときは、その語と外す理由を判定基準の文章に書きます（例:「『ポストシーズン』など野球の話題は採用しない」）。",
    "- explanation: 何をなぜ変えたかを、利用者向けに日本語で2〜3文で。変える必要が無いと判断したときは、いまの文面のまま返し、その旨を書いてください。",
    "",
  ].join("\n");
}

export function buildPolicyProposalSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["policy", "explanation"],
    properties: {
      policy: { type: "string" },
      explanation: { type: "string" },
    },
  };
}

export type PolicyProposalPayload = { policy: string; explanation: string };
export type PolicyProposalParseResult = ({ ok: true } & PolicyProposalPayload) | { ok: false; error: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function parsePolicyProposalPayload(value: unknown): PolicyProposalParseResult {
  const record = asRecord(value);
  if (!record) return { ok: false, error: "JSONオブジェクトではありません" };
  const policy = typeof record.policy === "string" ? record.policy.trim().slice(0, POLICY_TEXT_LIMIT) : "";
  if (policy === "") return { ok: false, error: "判定基準（policy）が空です" };
  const explanation = typeof record.explanation === "string" ? record.explanation.trim().slice(0, EXPLANATION_LIMIT) : "";
  return { ok: true, policy, explanation };
}

// --- 判定基準からRSSの検索語を作る（#551） ---------------------------------------------------

export type SearchQueryContext = {
  label: string;
  scope: string;
  policy: string;
  /** いまの検索語。判定基準と関係なく変わり続けないよう、使えるものは残させる。 */
  feeds: BusinessFeed[];
};

export function buildSearchQueryPrompt(context: SearchQueryContext): string {
  return [
    "あなたは業界ニュースの自動収集の設定を整えるアシスタントです。下記の事業区分の「判定基準」に合う記事を拾うための、GoogleニュースのRSS検索語を作ってください。",
    "Web検索は使わず、手元の情報だけで作ってください。指定されたJSON Schemaに合うJSONだけを最終応答として返し、説明文・前置き・コードフェンスは付けないでください。",
    "",
    `## 事業区分: ${context.label}`,
    "",
    `対象範囲: ${context.scope}`,
    "",
    "## 判定基準（これに合う記事だけを拾いたい）",
    "",
    context.policy,
    "",
    "## いまの検索語",
    "",
    ...(context.feeds.length ? context.feeds.map((feed) => `- [${LANG_LABEL[feed.lang]}] ${feed.name}: ${feed.query}`) : ["- （なし）"]),
    "",
    "## 作り方",
    "",
    `- feeds: 検索語の全件（1件以上${FEED_COUNT_LIMIT}件以下）。query はGoogleニュースの検索式（OR・括弧・引用符が使える）、lang は記事の言語（ja／en）、name は短い名前です。`,
    "- 収集は検索結果の新しい順に区分あたり十数件だけを取るため、判定基準で採用しない記事が多く混ざる検索語は避けます。判定基準が採用しないとしている話題・別の意味の語は、検索式に `-\"語\"` を付けて外して構いません（例: `-\"ポストシーズン\"`）。",
    "- 判定基準に照らしていまの検索語で足りているものは、name・query・lang をいまと一字一句同じにして残してください（判定基準と関係なく検索語が毎回変わらないようにするため）。",
    "- 判定基準が海外の事例も対象にしているときは、英語（en）の検索語も入れます。",
    "",
  ].join("\n");
}

export function buildSearchQuerySchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["feeds"],
    properties: {
      feeds: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["name", "query", "lang"],
          properties: { name: { type: "string" }, query: { type: "string" }, lang: { type: "string", enum: ["ja", "en"] } },
        },
      },
    },
  };
}

export type SearchQueryParseResult = { ok: true; feeds: BusinessFeed[] } | { ok: false; error: string };

export function parseSearchQueryPayload(value: unknown): SearchQueryParseResult {
  const record = asRecord(value);
  if (!record) return { ok: false, error: "JSONオブジェクトではありません" };
  const feeds = normalizeFeeds(record.feeds);
  // 検索語が0件だとRSS収集が止まる。AIが返し損ねた可能性が高いので反映しない（いまの検索語を使い続ける）。
  if (feeds.length === 0) return { ok: false, error: "検索語（feeds）が空です" };
  return { ok: true, feeds };
}

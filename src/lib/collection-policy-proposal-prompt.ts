/**
 * 判定基準・登録キーワード・除外キーワードの調整案（#508）のプロンプト・出力スキーマ・結果検証。
 *
 * 「AIに調整を依頼」で積んだジョブを、記事解析・収集と同じ常駐ポーラーが実行する。ポーラーは
 * `jobId`・`prompt`・`outputSchema`しか見ないので、ここで作った文面とスキーマをclaimの応答へ載せる。
 * `pnpm test`の対象にするため、Prisma・DBには触れない。
 */

// `@/`のエイリアスは`node --test`の実行時には解決されないため、相対パス＋拡張子で書く。
import { FEED_COUNT_LIMIT, normalizeExcludeKeywords, normalizeFeeds, type BusinessFeed } from "./business-defs.ts";

/** 調整案の作成は記事を集めないので、収集（13分）より短くてよい。リース（15分）より短く保つ。 */
export const POLICY_PROPOSAL_TIMEOUT_SECONDS = 300;
export const POLICY_TEXT_LIMIT = 4000;
const EXPLANATION_LIMIT = 1000;

export type PolicyProposalContext = {
  label: string;
  scope: string;
  policy: string;
  feeds: BusinessFeed[];
  excludeKeywords: string[];
  instruction: string;
  rejectedArticles: { title: string; reason: string | null }[];
};

const LANG_LABEL: Record<BusinessFeed["lang"], string> = { ja: "日本語", en: "英語" };

export function buildPolicyProposalPrompt(context: PolicyProposalContext): string {
  return [
    "あなたは業界ニュースの自動収集の設定を整えるアシスタントです。利用者の指示に沿って、下記の事業区分の「検索・判定基準」「登録キーワード」「除外キーワード」の調整案を作ってください。",
    "記事を探す必要はありません。Web検索は使わず、手元の情報だけで案を作ってください。指定されたJSON Schemaに合うJSONだけを最終応答として返し、説明文・前置き・コードフェンスは付けないでください。",
    "",
    `## 事業区分: ${context.label}`,
    "",
    `対象範囲: ${context.scope}`,
    "",
    "## いまの検索・判定基準",
    "",
    context.policy,
    "",
    "## いまの登録キーワード（GoogleニュースのRSS検索語。1行1件）",
    "",
    ...(context.feeds.length ? context.feeds.map((feed) => `- [${LANG_LABEL[feed.lang]}] ${feed.name}: ${feed.query}`) : ["- （なし）"]),
    "",
    "## いまの除外キーワード（タイトル・発表元に含む記事は収集しない）",
    "",
    ...(context.excludeKeywords.length ? context.excludeKeywords.map((word) => `- ${word}`) : ["- （なし）"]),
    "",
    ...(context.rejectedArticles.length
      ? ["## 利用者が不採用にした最近の記事（参考）", "", ...context.rejectedArticles.map((article) => `- ${article.title}${article.reason ? `（理由: ${article.reason}）` : ""}`), ""]
      : []),
    "## 利用者からの指示",
    "",
    context.instruction,
    "",
    "## 案の作り方",
    "",
    "- policy: 調整後の検索・判定基準の全文。指示に関係しない部分は、いまの文面をできるだけそのまま残してください（差分として利用者に見せるため、言い回しだけの書き換えはしない）。",
    `- feeds: 調整後の登録キーワードの全件（最大${FEED_COUNT_LIMIT}件）。変えないものも含めて全部返します。query はGoogleニュースの検索式（OR・括弧・引用符が使える）、lang は記事の言語（ja／en）、name は画面に出す短い名前です。変えない登録キーワードは name・query・lang をいまと一字一句同じにしてください。`,
    "- excludeKeywords: 調整後の除外キーワードの全件。変えないものも含めて全部返します。",
    "- explanation: 何をなぜ変えたかを、利用者向けに日本語で2〜3文で。変える必要が無いと判断した項目は、いまのまま返し、その旨を書いてください。",
    "",
  ].join("\n");
}

export function buildPolicyProposalSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["policy", "feeds", "excludeKeywords", "explanation"],
    properties: {
      policy: { type: "string" },
      feeds: {
        type: "array",
        items: {
          type: "object", additionalProperties: false,
          required: ["name", "query", "lang"],
          properties: { name: { type: "string" }, query: { type: "string" }, lang: { type: "string", enum: ["ja", "en"] } },
        },
      },
      excludeKeywords: { type: "array", items: { type: "string" } },
      explanation: { type: "string" },
    },
  };
}

export type PolicyProposalPayload = { policy: string; feeds: BusinessFeed[]; excludeKeywords: string[]; explanation: string };
export type PolicyProposalParseResult = ({ ok: true } & PolicyProposalPayload) | { ok: false; error: string };

export function parsePolicyProposalPayload(value: unknown): PolicyProposalParseResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, error: "JSONオブジェクトではありません" };
  const record = value as Record<string, unknown>;
  const policy = typeof record.policy === "string" ? record.policy.trim().slice(0, POLICY_TEXT_LIMIT) : "";
  if (policy === "") return { ok: false, error: "判定基準（policy）が空です" };
  const feeds = normalizeFeeds(record.feeds);
  // 登録キーワードが0件だとRSS収集が止まる。AIが返し損ねた可能性が高いので案として扱わない。
  if (feeds.length === 0) return { ok: false, error: "登録キーワード（feeds）が空です" };
  const explanation = typeof record.explanation === "string" ? record.explanation.trim().slice(0, EXPLANATION_LIMIT) : "";
  return { ok: true, policy, feeds, excludeKeywords: normalizeExcludeKeywords(record.excludeKeywords), explanation };
}

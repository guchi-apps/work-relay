// 日次収集のうち、DBに触らない判定。`collection.ts`はPrismaをimportするためテストから読めないので、
// テストしたいロジックはここへ置く（`analysis-job-rules.ts`と同じ切り分け）。

/** `industry_information.normalizedUrl`の列幅（`prisma/schema.prisma`の`VarChar(512)`）。 */
export const MAX_NORMALIZED_URL_LENGTH = 512;

/**
 * `industry_information`の`title`・`sourceName`・`publisher`・`targetCompany`・`targetProduct`・`region`の
 * 列幅。`@db`指定の無い`String`はマイグレーションで`VARCHAR(191)`になる。超えるとINSERTがP2000で落ちる。
 */
export const MAX_SHORT_TEXT_LENGTH = 191;

/** 同じ記事を指すURLを揃える（トラッキング用クエリ・フラグメント・末尾スラッシュを除く）。 */
export function normalizeUrl(value: string): string {
  try {
    const url = new URL(value); url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(key)) url.searchParams.delete(key);
    return url.toString().replace(/\/$/, "");
  } catch { return value.trim().replace(/\/$/, ""); }
}

/** 正規化後のURLが`normalizedUrl`列に収まるか。超えるとINSERTがP2000で落ちる。 */
export function fitsNormalizedUrlColumn(normalizedUrl: string): boolean {
  return normalizedUrl.length <= MAX_NORMALIZED_URL_LENGTH;
}

export type DailyRunStatus = "SUCCEEDED" | "PARTIAL" | "FAILED";

/**
 * 日次収集の実行結果の状態。フィードが全部取れなかった、または登録しようとした候補が全部失敗した
 * ときだけ`FAILED`にし、一部でも失敗があれば`PARTIAL`、何も失敗していなければ`SUCCEEDED`にする。
 */
export function decideDailyRunStatus(input: { feedCount: number; feedFailures: number; selectedCount: number; articleFailures: number }): DailyRunStatus {
  const { feedCount, feedFailures, selectedCount, articleFailures } = input;
  if (feedFailures >= feedCount) return "FAILED";
  if (selectedCount > 0 && articleFailures >= selectedCount) return "FAILED";
  return feedFailures + articleFailures > 0 ? "PARTIAL" : "SUCCEEDED";
}

/**
 * RSS収集で取り込む記事の公開日の範囲（日）（#476）。以前は公開から30日以内まで「補足」として
 * 取り込んでいたため、毎朝の新着に2〜4週間前のニュースが混ざり、「今日何が届いたか」が分からなく
 * なっていた。AI検索収集（`COLLECTION_SEARCH_WINDOW_DAYS`）と同じ7日に揃え、古い記事で件数を埋めない。
 */
export const RSS_WINDOW_DAYS = 7;

/** RSSの記事を取り込む公開日の下限（この時刻以降に公開された記事だけを取り込む）。 */
export function rssWindowStart(now: Date): Date {
  return new Date(now.getTime() - RSS_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

/** 公開日がRSSの取り込み範囲（直近`RSS_WINDOW_DAYS`日〜実行時点）に入っているか。 */
export function isWithinRssWindow(publishedAt: Date, now: Date): boolean {
  return publishedAt >= rssWindowStart(now) && publishedAt <= now;
}

/** 検索式（`(A OR "B C") (D OR E) -"F"`）に含まれる語。除外指定（`-`付き）と演算子は拾わない。 */
export function queryTerms(query: string): string[] {
  const terms: string[] = [];
  for (const match of query.matchAll(/(-?)(?:"([^"]*)"|([^\s()"]+))/g)) {
    const [, minus, quoted, bare] = match;
    const term = (quoted ?? bare).trim();
    if (minus || (quoted === undefined && (term === "OR" || term === "AND" || term.startsWith("-"))) || term === "") continue;
    if (!terms.includes(term)) terms.push(term);
  }
  return terms;
}

/** 検索式には入るが、記事を分類する語にはならない一般語（小文字で持つ）。 */
const GENERIC_QUERY_TERMS = new Set([
  "新商品", "新製品", "新サービス", "発売", "発表", "公開", "開始", "導入", "採用", "提携", "設置", "事例", "活用",
  "補助金", "制度", "行政", "市場", "統計", "調査", "レビュー", "課題", "トラブル",
  "new", "launch", "announce", "announcement", "release", "update", "product",
]);

/**
 * 記事の`keywords`にする語。検索式の語のうち題名に含まれるものから、一般語を除く。
 * 英数字だけの語は単語単位で照合する（短い語が別の単語の一部に一致しないように）。
 */
export function matchedKeywords(query: string, title: string): string[] {
  const text = title.toLowerCase();
  return queryTerms(query).filter((term) => {
    const word = term.toLowerCase();
    if (GENERIC_QUERY_TERMS.has(word)) return false;
    if (!/^[a-z0-9 .+&'-]+$/.test(word)) return text.includes(word);
    const escaped = word.replace(/[.+]/g, "\\$&");
    return new RegExp(`(?<![a-z0-9])${escaped}s?(?![a-z0-9])`).test(text);
  });
}

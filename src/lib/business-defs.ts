/**
 * 事業区分の定義。
 *
 * 区分の一覧は`industry_business`テーブルだけが持つ。**区分のキー・名前・検索語などをコードへ書かない**
 * （公開リポジトリのため。#657）。ここに置くのは**DBに依存しない型・純粋な関数**だけで、`node --test`は
 * PrismaをimportするモジュールをDB無しで読めないため、DBからの読み出しは`businesses.ts`に分ける。
 * テストは架空の区分（`test-businesses.ts`）を使う。
 */

export type BusinessKey = string;
export type BusinessColor = "teal" | "orange" | "violet";
export type BusinessFeed = { name: string; query: string; lang: "ja" | "en" };

export type BusinessDef = {
  key: BusinessKey;
  /** 画面に出す名前（例: 園芸事業）。 */
  label: string;
  /** 「園芸 3件」のような短い表記に使う名前。 */
  shortLabel: string;
  /** 区分の下に出す補足（キーワードの並び）。 */
  hint: string;
  /** AIに渡す「この区分で何を見るか」。 */
  scope: string;
  /** 検索・判定基準の初期値。 */
  defaultPolicy: string;
  color: BusinessColor;
  sortOrder: number;
  /** RSS収集の検索語。判定基準からAIが作り直す（#551）。画面には出さない。 */
  feeds: BusinessFeed[];
  /**
   * 旧・除外キーワード（タイトル・発表元に含まれる記事は登録しない）。#551で判定基準の文章へ移し、
   * 区分の検索語を初めて作り直したときに空にする。それまでの移行期間だけ機械的な除外として効く。
   */
  excludeKeywords: string[];
  /** AI検索収集でこの区分に採用する件数の上限。nullなら全区分共通の件数。 */
  articleLimit: number | null;
};

function normalizeForMatch(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/** 除外語の入力を整える。前後の空白・空文字・重複・長すぎる語を落とす。 */
export function normalizeExcludeKeywords(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const word = item.trim().slice(0, 50);
    const key = normalizeForMatch(word);
    if (word === "" || seen.has(key)) continue;
    seen.add(key);
    result.push(word);
  }
  return result.slice(0, 100);
}

/** RSS検索語1件の長さ・件数の上限（#508。#551からは判定基準からAIが作るため、その出力の上限）。 */
export const FEED_QUERY_LIMIT = 500;
export const FEED_NAME_LIMIT = 100;
export const FEED_COUNT_LIMIT = 10;

/** 同じ検索語かどうかの判定に使う鍵。名前は表示用なので含めない。 */
export function feedKey(feed: Pick<BusinessFeed, "query" | "lang">): string {
  return `${feed.lang}\n${normalizeForMatch(feed.query.trim().replace(/\s+/g, " "))}`;
}

/** 登録キーワードの入力を整える。形の合わないもの・空・重複・上限超えを落とし、名前が無ければ検索語から付ける。 */
export function normalizeFeeds(value: unknown): BusinessFeed[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: BusinessFeed[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { name, query, lang } = item as Record<string, unknown>;
    if (typeof query !== "string" || (lang !== "ja" && lang !== "en")) continue;
    const text = query.trim().replace(/\s+/g, " ").slice(0, FEED_QUERY_LIMIT);
    if (text === "") continue;
    const feed: BusinessFeed = { name: (typeof name === "string" && name.trim() !== "" ? name.trim() : text).slice(0, FEED_NAME_LIMIT), query: text, lang };
    const key = feedKey(feed);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(feed);
  }
  return result.slice(0, FEED_COUNT_LIMIT);
}

/** 登録キーワードが（順番・名前も含めて）同じか。調整案の前提が変わっていないかの確認に使う。 */
export function sameFeeds(a: readonly BusinessFeed[], b: readonly BusinessFeed[]): boolean {
  return a.length === b.length && a.every((feed, index) => feed.name === b[index].name && feed.query === b[index].query && feed.lang === b[index].lang);
}

/** 除外キーワードが（順番も含めて）同じか。 */
export function sameWords(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((word, index) => word === b[index]);
}

/** 除外語に当たる記事か。全角半角・大文字小文字を区別せず、部分一致で判定する。 */
export function matchExcludeKeyword(excludeKeywords: readonly string[], ...texts: (string | null | undefined)[]): string | null {
  const haystack = normalizeForMatch(texts.filter((text): text is string => !!text).join("\n"));
  return excludeKeywords.find((word) => word.trim() !== "" && haystack.includes(normalizeForMatch(word.trim()))) ?? null;
}

export function businessKeys(defs: readonly BusinessDef[]): BusinessKey[] {
  return [...defs].sort((a, b) => a.sortOrder - b.sortOrder).map((def) => def.key);
}

export function sortBusinesses(defs: readonly BusinessDef[]): BusinessDef[] {
  return [...defs].sort((a, b) => a.sortOrder - b.sortOrder);
}

export function findBusiness(defs: readonly BusinessDef[], key: string): BusinessDef | undefined {
  return defs.find((def) => def.key === key);
}

/** 区分値を検証する。未知の値は`null`。 */
export function normalizeBusinessKey(defs: readonly BusinessDef[], value: unknown): BusinessKey | null {
  if (typeof value !== "string") return null;
  return defs.some((def) => def.key === value) ? value : null;
}

export function businessLabel(defs: readonly BusinessDef[], key: string): string {
  return findBusiness(defs, key)?.label ?? key;
}

export function businessShortLabel(defs: readonly BusinessDef[], key: string): string {
  return findBusiness(defs, key)?.shortLabel ?? key;
}

/** URLクエリ`?business=garden`用の小文字キー。 */
export function businessParam(key: string): string {
  return key.toLowerCase();
}

/** 区分ごとに0で初期化した集計用のオブジェクト。 */
export function zeroCounts(defs: readonly BusinessDef[]): Record<BusinessKey, number> {
  return Object.fromEntries(defs.map((def) => [def.key, 0]));
}

/** `?business=`の値を検証する。`all`か区分の小文字キー。それ以外は`all`。 */
export function parseBusinessParam(defs: readonly BusinessDef[], value: string | string[] | undefined): string {
  if (typeof value !== "string") return "all";
  const key = normalizeBusinessKey(defs, value.toUpperCase());
  return key ? businessParam(key) : "all";
}

/** 小文字のクエリ値を区分キーに戻す（キーは大文字で持つ規約）。 */
export function businessFromParam(param: string): BusinessKey {
  return param.toUpperCase();
}

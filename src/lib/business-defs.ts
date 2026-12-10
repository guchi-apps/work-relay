/**
 * 事業区分（エクステリア／ロッカー／AI関連）の定義。
 *
 * 区分の定義は`industry_business`テーブルが正で、ここには**DBに依存しない型・純粋な関数**と、
 * マイグレーションが投入する初期値（`DEFAULT_BUSINESSES`）だけを置く。`node --test`はPrismaを
 * importするモジュールを読めないため、プロンプト組み立てやテストはこのファイルだけに依存させ、
 * DBからの読み出しは`businesses.ts`に分ける。
 */

export type BusinessKey = string;
export type BusinessColor = "teal" | "orange" | "violet";
export type BusinessFeed = { name: string; query: string; lang: "ja" | "en" };

export type BusinessDef = {
  key: BusinessKey;
  /** 画面に出す名前（例: エクステリア事業）。 */
  label: string;
  /** 「宅配 3件」のような短い表記に使う名前。 */
  shortLabel: string;
  /** 区分の下に出す補足（キーワードの並び）。 */
  hint: string;
  /** AIに渡す「この区分で何を見るか」。 */
  scope: string;
  /** 検索・判定基準の初期値。 */
  defaultPolicy: string;
  color: BusinessColor;
  sortOrder: number;
  feeds: BusinessFeed[];
  /** 収集から外す語（タイトル・発表元に含まれる記事は登録しない）。 */
  excludeKeywords: string[];
};

/**
 * エクステリア事業の除外語の初期値（#452）。「ポスト」は郵便ポスト以外の意味が多いため、
 * 意味の種類ごとに並べている。マイグレーション`industry_business_exclude_keywords`・`industry_business_focus_532`の投入値と同じ内容。
 */
export const EXTERIOR_EXCLUDE_KEYWORDS = [
  // 野球・スポーツ
  "ポストシーズン",
  // 役職・人事
  "ポストを巡る", "後任ポスト", "要職ポスト",
  // はがき
  "ポストはがき", "ポスト葉書",
  // SNS（Xの投稿）
  "Xのポスト", "ポストした",
  // 時代区分
  "ポストコロナ",
  // 同名のIT企業（サインポスト株式会社・株価）
  "サインポスト株",
];

/** マイグレーションが投入する値と同じ内容（最新は`industry_business_focus_532`）。変えるときは両方を揃える。 */
export const DEFAULT_BUSINESSES: BusinessDef[] = [
  {
    key: "EXTERIOR",
    label: "エクステリア事業",
    shortLabel: "エクステリア",
    hint: "戸建て · 宅配ボックス · サインポスト · 宅配ポスト · 機能門柱",
    scope: "宅配ボックス、サインポスト、宅配ポスト（郵便ポストを含む）、機能門柱の商品を中心に、置き配・ドローン配送・配送ロボットの事例、防犯（なりすまし受け取り・盗難）、施工性",
    defaultPolicy: "宅配ボックス・サインポスト・宅配ポスト・機能門柱の商品情報を中心に、置き配・ドローン配送などの事例も含めて、一次情報を優先する。話題の背景に出るだけの記事、人事・芸能・スポーツなど事業と直接関係しない記事は採用しない。",
    color: "teal",
    sortOrder: 1,
    feeds: [
      { name: "宅配・住宅設備の公開情報", query: "(宅配ボックス OR 宅配ポスト OR 郵便ポスト OR 集合ポスト OR 玄関ポスト OR 機能門柱) (新商品 OR 発売 OR 発表 OR 導入 OR 補助金)", lang: "ja" },
      { name: "サインポストの商品情報", query: "サインポスト (表札 OR 門柱 OR 宅配 OR 外構 OR エクステリア)", lang: "ja" },
      { name: "置き配・ドローン配送の事例", query: "(置き配 OR ドローン配送 OR 配送ロボット) (実証 OR 事例 OR 導入)", lang: "ja" },
    ],
    excludeKeywords: EXTERIOR_EXCLUDE_KEYWORDS,
  },
  {
    key: "LOCKER",
    label: "ロッカー事業",
    shortLabel: "ロッカー",
    hint: "マルチロッカー · セルフ発送 · 競合・類似サービス",
    scope: "マルチロッカー、セルフ発送機、PUDO・SMARI・Amazon Hub等の受取／発送／返品、ロッカーの運用・設置・事業性。海外の事例は新しい要素（機能・形態・使い方・事業モデル）があるものだけ",
    defaultPolicy: "マルチロッカーについて、商品企画、市場、導入、制度、安全性に役立つ一次情報を優先する。海外の事例は新しい要素があるものだけを採用し、単なる増設・提携拡大は採用しない。話題の背景に出るだけの記事、人事・芸能・スポーツなど事業と直接関係しない記事は採用しない。",
    color: "orange",
    sortOrder: 2,
    feeds: [
      { name: "ロッカー・発送サービスの公開情報", query: "(PUDO OR SMARI OR Amazon Hub OR マルチエキューブ OR SPACER OR セルフ発送) (導入 OR 発表 OR 物流 OR 返品)", lang: "ja" },
      { name: "海外ロッカー事例", query: "(parcel locker OR locker drop-off OR self-service shipping kiosk)", lang: "en" },
    ],
    excludeKeywords: [],
  },
  {
    key: "AI",
    label: "AI関連",
    shortLabel: "AI",
    hint: "Copilot · 生成AI · 業務活用",
    scope: "Microsoft Copilot（Microsoft 365 Copilot・GitHub Copilot等）の主要な新機能・大型アップデートと、業務での具体的な活用事例。Geminiは対象外",
    defaultPolicy: "Copilotについて、主要な新機能・大型アップデートと、業務での具体的な活用事例に絞って一次情報を優先する。Geminiの記事、企業の参入・提携・人事・資金調達、細かい料金改定、小規模な更新、話題の背景に出るだけの記事は採用しない。該当が無ければ採用しなくてよい。",
    color: "violet",
    sortOrder: 3,
    feeds: [
      { name: "Copilotの公開情報", query: "(Copilot OR \"Microsoft 365 Copilot\" OR \"GitHub Copilot\") (新機能 OR アップデート OR 活用事例)", lang: "ja" },
      { name: "Copilotの海外情報", query: "(\"Microsoft Copilot\" OR \"Microsoft 365 Copilot\" OR \"GitHub Copilot\") (new feature OR launches OR rollout OR use case)", lang: "en" },
    ],
    excludeKeywords: ["Gemini", "ジェミニ"],
  },
];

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

/** 登録キーワード（RSS検索語）1件の長さ・件数の上限（#508。AIの調整案で増減できるようにしたため）。 */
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

/** 区分値を検証する。未知の値（旧`DELIVERY`を含む）は`null`。 */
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

/** URLクエリ`?business=exterior`用の小文字キー。 */
export function businessParam(key: string): string {
  return key.toLowerCase();
}

/** 区分ごとに0で初期化した集計用のオブジェクト。 */
export function zeroCounts(defs: readonly BusinessDef[]): Record<BusinessKey, number> {
  return Object.fromEntries(defs.map((def) => [def.key, 0]));
}

/** `?business=`の値を検証する。`all`か区分の小文字キー。それ以外（旧`delivery`を含む）は`all`。 */
export function parseBusinessParam(defs: readonly BusinessDef[], value: string | string[] | undefined): string {
  if (typeof value !== "string") return "all";
  const key = normalizeBusinessKey(defs, value.toUpperCase());
  return key ? businessParam(key) : "all";
}

/** 小文字のクエリ値を区分キーに戻す（キーは大文字で持つ規約）。 */
export function businessFromParam(param: string): BusinessKey {
  return param.toUpperCase();
}

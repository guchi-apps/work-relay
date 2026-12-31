import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LEASE_SECONDS } from "./analysis-job-rules.ts";
import {
  buildCollectionSearchPrompt,
  buildCollectionSearchSchema,
  COLLECTION_SEARCH_ARTICLE_LIMIT,
  COLLECTION_SEARCH_ARTICLE_LIMIT_PER_BUSINESS,
  articleLimitFor,
  COLLECTION_SEARCH_TIMEOUT_SECONDS,
  COLLECTED_INFORMATION_TYPES,
  parseCollectionSearchPayload,
} from "./collection-search-prompt.ts";
import { matchExcludeKeyword } from "./business-defs.ts";
import { TEST_BUSINESSES } from "./test-businesses.ts";

// JSTで2026-09-21 12:00
const NOW = new Date("2026-09-21T03:00:00Z");

function article(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    business: "GARDEN",
    informationType: "NEW_PRODUCT",
    title: "プランターの新商品を発表",
    url: "https://example.com/news/1",
    sourceName: "サンプル通信",
    publisher: "サンプル社",
    isPrimarySource: true,
    publishedAt: "2026-09-19T00:00:00+09:00",
    occurredAt: null,
    summary: "家庭向けのプランターを発売する。",
    implications: "自社の競合製品として比較する。",
    importance: "HIGH",
    targetCompany: "サンプル社",
    targetProduct: "新型プランター",
    keywords: ["プランター"],
    tags: ["新商品"],
    periodScope: "IN_SCOPE",
    extractedMetrics: [{ name: "想定価格", value: "48,000円" }],
    ...overrides,
  };
}

describe("buildCollectionSearchPrompt", () => {
  it("外国語の記事でも要約を日本語で書かせる（#394）", () => {
    assert.ok(buildCollectionSearchPrompt(NOW, undefined, TEST_BUSINESSES).includes("必ず日本語で書きます"));
  });

  it("区分の数を展開して書く（#536）", () => {
    const prompt = buildCollectionSearchPrompt(NOW, undefined, TEST_BUSINESSES);
    assert.ok(prompt.includes(`下記の${TEST_BUSINESSES.length}区分に関する`));
    assert.ok(!prompt.includes("${"), "展開されないプレースホルダが残っていない");
  });

  it("今日の日付・対象期間・件数の上限・事業の観点を含める", () => {
    const prompt = buildCollectionSearchPrompt(NOW, undefined, TEST_BUSINESSES);
    assert.ok(prompt.includes("2026-09-21"), "今日");
    assert.ok(prompt.includes("2026-09-14"), "7日前");
    assert.ok(prompt.includes(`事業ごとに${COLLECTION_SEARCH_ARTICLE_LIMIT_PER_BUSINESS}件まで`));
    assert.ok(prompt.includes(`合計${COLLECTION_SEARCH_ARTICLE_LIMIT}件まで`));
    assert.ok(prompt.includes("プランター"));
    assert.ok(prompt.includes("フライパン"));
    assert.ok(prompt.includes("古い記事で件数を埋めない"));
    assert.ok(prompt.includes("査読論文・行政調査"));
    assert.ok(prompt.includes("公開SNS"));
  });

  it("区分に件数の上限があれば、共通の件数より少ない上限を書く（#424）", () => {
    const prompt = buildCollectionSearchPrompt(NOW, undefined, TEST_BUSINESSES);
    assert.ok(prompt.includes(`技術動向は${articleLimitFor(TEST_BUSINESSES, "TREND")}件までにします`));
    assert.ok(articleLimitFor(TEST_BUSINESSES, "TREND") < COLLECTION_SEARCH_ARTICLE_LIMIT_PER_BUSINESS);
    assert.equal(articleLimitFor(TEST_BUSINESSES, "GARDEN"), COLLECTION_SEARCH_ARTICLE_LIMIT_PER_BUSINESS);
    assert.ok(!prompt.includes("園芸事業は5件"), "上限の指定が無い区分は書かない");
  });

  it("区分別の条件はプロンプトに直書きせず、判定基準として渡す（#551）", () => {
    const policy = TEST_BUSINESSES[0].defaultPolicy;
    assert.ok(!buildCollectionSearchPrompt(NOW, undefined, TEST_BUSINESSES).includes("娯楽の話題は採用しない"));
    const withPolicy = buildCollectionSearchPrompt(NOW, { GARDEN: { policy, instruction: null, rejectedArticles: [], existingArticles: [] } }, TEST_BUSINESSES);
    assert.ok(withPolicy.includes("娯楽の話題は採用しない"));
    assert.ok(withPolicy.includes("区分ごとの判定基準（利用者が決めた条件"));
  });

  it("URLを推測で作らせない", () => {
    assert.ok(buildCollectionSearchPrompt(NOW, undefined, TEST_BUSINESSES).includes("URLを推測で作らない"));
  });

  it("不採用記事と調整指示を事業ごとの基準として渡す", () => {
    const prompt = buildCollectionSearchPrompt(NOW, {
      GARDEN: { policy: "園芸は人事記事を採用しない", instruction: "社長人事を避ける", rejectedArticles: [{ title: "新社長に就任", reason: null }], existingArticles: [{ title: "既存の園芸記事", summary: "既存要約", url: "https://example.com/garden" }] },
      KITCHEN: { policy: "調理器具は芸能記事を採用しない", instruction: "俳優の話題を避ける", rejectedArticles: [{ title: "俳優が鍋を利用", reason: null }], existingArticles: [] },
    }, TEST_BUSINESSES);
    assert.ok(prompt.includes("園芸は人事記事を採用しない"));
    assert.ok(prompt.includes("社長人事を避ける"));
    assert.ok(prompt.includes("新社長に就任"));
    assert.ok(prompt.includes("調理器具は芸能記事を採用しない"));
    assert.ok(prompt.includes("俳優の話題を避ける"));
    assert.ok(prompt.includes("俳優が鍋を利用"));
    assert.ok(prompt.includes("既存の園芸記事"));
  });

  it("不採用記事に理由が添えられていれば、その理由も渡す（#194）", () => {
    const prompt = buildCollectionSearchPrompt(NOW, {
      GARDEN: { policy: "園芸の基準", instruction: null, rejectedArticles: [{ title: "新社長に就任", reason: "園芸と無関係な人事記事のため" }], existingArticles: [] },
      KITCHEN: { policy: "調理器具の基準", instruction: null, rejectedArticles: [{ title: "俳優が鍋を利用", reason: null }], existingArticles: [] },
    }, TEST_BUSINESSES);
    assert.ok(prompt.includes("新社長に就任（理由: 園芸と無関係な人事記事のため）"));
    assert.ok(prompt.includes("俳優が鍋を利用"));
    assert.ok(!prompt.includes("俳優が鍋を利用（理由:"));
  });
});

describe("buildCollectionSearchSchema", () => {
  it("記事の全項目をrequiredにし、余計なキーを許さない（構造化出力の制約）", () => {
    const schema = buildCollectionSearchSchema(TEST_BUSINESSES) as { required: string[]; additionalProperties: boolean; properties: { articles: { maxItems: number; items: { required: string[]; properties: Record<string, unknown> } } } };
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, ["articles", "nextPolicies", "searchReport"]);
    const items = schema.properties.articles.items;
    assert.equal(schema.properties.articles.maxItems, COLLECTION_SEARCH_ARTICLE_LIMIT);
    assert.deepEqual([...items.required].sort(), Object.keys(items.properties).sort());
  });

  it("区分のenumはマスタの区分（全区分）と一致し、nextPoliciesも区分で縛る", () => {
    const schema = buildCollectionSearchSchema(TEST_BUSINESSES) as { properties: { articles: { items: { properties: { business: { enum: string[] } } } }; nextPolicies: { items: { properties: { business: { enum: string[] } } } } } };
    assert.deepEqual(schema.properties.articles.items.properties.business.enum, ["GARDEN", "KITCHEN", "TREND"]);
    assert.deepEqual(schema.properties.nextPolicies.items.properties.business.enum, ["GARDEN", "KITCHEN", "TREND"]);
  });

  it("情報種別は週報登録APIと同じ12種類", () => {
    assert.equal(COLLECTED_INFORMATION_TYPES.length, 15);
  });

  // キー名を決めないオブジェクトを1つでも置くと、OpenAIの構造化出力がモデルを呼ぶ前に
  // 400（invalid_json_schema）で弾く（#90）。オブジェクトは必ずpropertiesを持たせる。
  it("キー名を決めないオブジェクトを含めない（構造化出力が受け付けないため）", () => {
    const openObjects: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (Array.isArray(node)) return node.forEach((item, index) => walk(item, `${path}[${index}]`));
      if (typeof node !== "object" || node === null) return;
      const schema = node as Record<string, unknown>;
      const isObjectType = schema.type === "object" || (Array.isArray(schema.type) && schema.type.includes("object"));
      if (isObjectType && (schema.properties === undefined || schema.additionalProperties !== false)) openObjects.push(path);
      for (const [key, child] of Object.entries(schema)) walk(child, `${path}.${key}`);
    };
    walk(buildCollectionSearchSchema(TEST_BUSINESSES), "$");
    assert.deepEqual(openObjects, []);
  });
});

describe("実行上限", () => {
  it("ポーラーの保持期限（リース）より短い", () => {
    assert.ok(COLLECTION_SEARCH_TIMEOUT_SECONDS < LEASE_SECONDS);
  });
});

describe("parseCollectionSearchPayload", () => {
  it("正しい応答を受け入れ、数値の配列を項目名→値へ畳む", () => {
    const result = parseCollectionSearchPayload({ articles: [article()] }, TEST_BUSINESSES);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.found, 1);
    assert.equal(result.dropped, 0);
    assert.deepEqual(result.articles[0].extractedMetrics, { 想定価格: "48,000円" });
    assert.equal(result.articles[0].publishedAt, "2026-09-18T15:00:00.000Z");
  });

  it("記事が0件でも成功にする（該当が無い日がありうる）", () => {
    const result = parseCollectionSearchPayload({ articles: [] }, TEST_BUSINESSES);
    assert.deepEqual(result, { ok: true, articles: [], found: 0, dropped: 0, nextPolicies: {}, searchReport: { checkedRegions: [], checkedSources: [], checkedThemes: [] } });
  });

  it("オブジェクトでない・articlesが配列でない応答は失敗", () => {
    assert.equal(parseCollectionSearchPayload(null, TEST_BUSINESSES).ok, false);
    assert.equal(parseCollectionSearchPayload([], TEST_BUSINESSES).ok, false);
    assert.equal(parseCollectionSearchPayload({ articles: "x" }, TEST_BUSINESSES).ok, false);
  });

  it("必須項目の欠け・http(s)以外・長すぎるURLの記事だけを落とし、残りは取り込む", () => {
    const result = parseCollectionSearchPayload({
      articles: [
        article(),
        article({ title: "" }),
        article({ url: "javascript:alert(1)" }),
        article({ url: `https://example.com/${"a".repeat(600)}` }),
        article({ sourceName: null }),
        article({ business: "OTHER" }),
        "文字列",
      ],
    }, TEST_BUSINESSES);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.articles.length, 1);
    assert.equal(result.found, 7);
    assert.equal(result.dropped, 6);
  });

  it("返ってきた記事がすべて読めないときは失敗にする（0件の成功と区別するため）", () => {
    const result = parseCollectionSearchPayload({ articles: [article({ url: "not a url" }), article({ title: null })] }, TEST_BUSINESSES);
    assert.equal(result.ok, false);
  });

  it("事業ごと・全体の上限を超えた分を、返ってきた順に落とす", () => {
    const garden = Array.from({ length: 7 }, (_, index) => article({ url: `https://example.com/d${index}` }));
    const kitchen = Array.from({ length: 7 }, (_, index) => article({ business: "KITCHEN", url: `https://example.com/l${index}` }));
    const result = parseCollectionSearchPayload({ articles: [...garden, ...kitchen] }, TEST_BUSINESSES);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.articles.filter((item) => item.business === "GARDEN").length, COLLECTION_SEARCH_ARTICLE_LIMIT_PER_BUSINESS);
    assert.equal(result.articles.filter((item) => item.business === "KITCHEN").length, COLLECTION_SEARCH_ARTICLE_LIMIT_PER_BUSINESS);
    assert.equal(result.articles.length, COLLECTION_SEARCH_ARTICLE_LIMIT_PER_BUSINESS * 2);
    assert.equal(result.articles[0].url, "https://example.com/d0");
    assert.equal(result.dropped, 4);
  });

  it("区分に指定した件数は区分別の上限（3件）で落とす（#424）", () => {
    const ai = Array.from({ length: 5 }, (_, index) => article({ business: "TREND", url: `https://example.com/a${index}` }));
    const result = parseCollectionSearchPayload({ articles: ai }, TEST_BUSINESSES);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.articles.length, articleLimitFor(TEST_BUSINESSES, "TREND"));
    assert.equal(result.dropped, 5 - articleLimitFor(TEST_BUSINESSES, "TREND"));
  });

  it("不正な日付はnullにして記事は残し、列挙外の値は既定値へ倒す", () => {
    const result = parseCollectionSearchPayload({ articles: [article({ publishedAt: "昨日", occurredAt: "2026-13-45", informationType: "???", importance: "URGENT", periodScope: "?" })] }, TEST_BUSINESSES);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const [item] = result.articles;
    assert.equal(item.publishedAt, null);
    assert.equal(item.occurredAt, null);
    assert.equal(item.informationType, "OTHER");
    assert.equal(item.importance, "REFERENCE");
    assert.equal(item.periodScope, "IN_SCOPE");
  });

  it("数値は旧来のオブジェクトの形でも受け、上限を超えたら捨てる", () => {
    const legacy = parseCollectionSearchPayload({ articles: [article({ extractedMetrics: { 台数: 120, 入れ子: { a: 1 } } })] }, TEST_BUSINESSES);
    assert.ok(legacy.ok);
    if (legacy.ok) assert.deepEqual(legacy.articles[0].extractedMetrics, { 台数: "120" });

    const tooMany = Array.from({ length: 31 }, (_, index) => ({ name: `項目${index}`, value: "1" }));
    const capped = parseCollectionSearchPayload({ articles: [article({ extractedMetrics: tooMany })] }, TEST_BUSINESSES);
    assert.ok(capped.ok);
    if (capped.ok) assert.equal(capped.articles[0].extractedMetrics, null);

    const empty = parseCollectionSearchPayload({ articles: [article({ extractedMetrics: [] })] }, TEST_BUSINESSES);
    assert.ok(empty.ok);
    if (empty.ok) assert.equal(empty.articles[0].extractedMetrics, null);
  });

  it("キーワード・タグは文字列だけを、件数と長さを切って残す", () => {
    const result = parseCollectionSearchPayload({ articles: [article({ keywords: ["園芸", 1, "", "x".repeat(300)], tags: "文字列" })] }, TEST_BUSINESSES);
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.deepEqual(result.articles[0].keywords, ["園芸", "x".repeat(100)]);
    assert.deepEqual(result.articles[0].tags, []);
  });

  it("nextPoliciesは区分ごとに読み、未知の区分・空の基準は捨てる", () => {
    const result = parseCollectionSearchPayload({
      articles: [],
      nextPolicies: [
        { business: "TREND", policy: "AIの基準", explanation: " 不採用の傾向を足しました " },
        { business: "KITCHEN", policy: "調理器具の基準" },
        { business: "GARDEN", policy: "  " },
        { business: "UNKNOWN", policy: "x" },
        "壊れた要素",
      ],
    }, TEST_BUSINESSES);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.nextPolicies, { TREND: { policy: "AIの基準", explanation: "不採用の傾向を足しました" }, KITCHEN: { policy: "調理器具の基準", explanation: null } });
  });

  it("上限を指定した区分の記事も区分ごとの上限つきで受ける", () => {
    const ai = Array.from({ length: 7 }, (_, index) => article({ business: "TREND", url: `https://example.com/a${index}` }));
    const result = parseCollectionSearchPayload({ articles: ai }, TEST_BUSINESSES);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.articles.length, articleLimitFor(TEST_BUSINESSES, "TREND"));
  });
});

describe("旧・除外キーワード（#452。#551で判定基準へ移し、検索語の初回の作り直しまでの移行期間だけ効く）", () => {
  const garden = { ...TEST_BUSINESSES[0], excludeKeywords: ["星占い", "絵はがき"] };
  const businesses = [garden, ...TEST_BUSINESSES.slice(1)];

  it("除外語に当たる記事は取り込まず、全件が当たっても失敗にしない", () => {
    const result = parseCollectionSearchPayload({ articles: [article({ title: "今週の星占いの結果" })] }, businesses);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.articles.length, 0);
  });

  it("除外語に当たらない記事は残り、全角半角の違いは区別しない", () => {
    const result = parseCollectionSearchPayload({ articles: [article({ title: "絵はがきの値上げ" }), article({ url: "https://example.com/news/2" })] }, businesses);
    assert.equal(result.ok && result.articles.length, 1);
    assert.equal(matchExcludeKeyword(["Ｘの投稿"], "xの投稿で話題"), "Ｘの投稿");
  });
});

/** テスト専用の架空の区分。実際の区分は`industry_business`テーブルだけが持つ（#657）。 */
import type { BusinessDef } from "./business-defs.ts";

export const TEST_BUSINESSES: BusinessDef[] = [
  {
    key: "GARDEN",
    label: "園芸事業",
    shortLabel: "園芸",
    hint: "プランター · 散水機",
    scope: "プランター、散水機の新商品と活用事例",
    defaultPolicy: "プランターと散水機の一次情報を優先する。\n娯楽の話題は採用しない。",
    color: "teal",
    sortOrder: 1,
    feeds: [{ name: "園芸用品の公開情報", query: "(プランター OR 散水機) (新商品 OR 発表)", lang: "ja" }],
    excludeKeywords: [],
    articleLimit: null,
  },
  {
    key: "KITCHEN",
    label: "調理器具事業",
    shortLabel: "調理器具",
    hint: "鍋 · フライパン",
    scope: "鍋、フライパンの新商品と活用事例",
    defaultPolicy: "鍋とフライパンの一次情報を優先する。",
    color: "orange",
    sortOrder: 2,
    feeds: [
      { name: "調理器具の公開情報", query: "(鍋 OR フライパン) (新商品 OR 発表)", lang: "ja" },
      { name: "海外の調理器具", query: "(cookware OR \"frying pan\")", lang: "en" },
    ],
    excludeKeywords: [],
    articleLimit: null,
  },
  {
    key: "TREND",
    label: "技術動向",
    shortLabel: "技術",
    hint: "新技術 · 業務活用",
    scope: "業務で使う新技術の主要なアップデートと活用事例",
    defaultPolicy: "主要なアップデートだけを採用する。",
    color: "violet",
    sortOrder: 3,
    feeds: [{ name: "技術の公開情報", query: "新技術 活用事例", lang: "ja" }],
    excludeKeywords: [],
    articleLimit: 3,
  },
];

#!/usr/bin/env node
// CI（スクリーンショット撮影・動作確認）向けのダミーデータ投入。共有ワークフローが
// `db:seed:ci` という名前でこのスクリプトを呼ぶ契約になっている（名前が違うと無言で
// スキップされる。guchi-apps/docs の guides/new-app-checklist.md）。
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";

const prisma = new PrismaClient();

const DUMMY_CLIPS = [
  {
    title: "サンプルクリップ: リサーチメモの書き方",
    url: "https://example.com/articles/research-memo",
    content: "リサーチメモを構造化して残すコツについてのメモ。",
    source: "example.com",
  },
  {
    title: "サンプルクリップ: AI要約ツールの比較",
    url: "https://example.com/articles/ai-summary-tools",
    content: "Claude／ChatGPTでの要約結果を比較したメモ。",
    source: "example.com",
  },
];

// 日付は固定値ではなく「実行した週」を基準に組み立てる。業界ニュース画面は今週（`?week=0`）を
// 既定で開くため、固定日にすると時間が経つほど既定の画面が空になる。週の区切りは画面側と同じ
// JST（UTC+9）の日曜0時に揃える（`src/lib/industry-information.ts`の`getWeekRange()`、#43）。
const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

function currentWeekStart(now = new Date()) {
  const jstNow = new Date(now.getTime() + JST_OFFSET_MS);
  const daysFromSunday = jstNow.getUTCDay();
  const sundayJst = Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate() - daysFromSunday);
  return new Date(sundayJst - JST_OFFSET_MS);
}

const WEEK_START = currentWeekStart();
// 補足（`PAST_30_DAYS_SUPPLEMENT`）は公開日が対象週より前になる記事。収集ランに紐付けることで
// 本体と同じ週に出る（#37）。ランを外すと収集日の週へ落ちる互換分岐のほうを通る。
const DUMMY_COLLECTION_RUN = {
  startedAt: new Date(),
  finishedAt: new Date(),
  targetFrom: WEEK_START,
  targetTo: new Date(WEEK_START.getTime() + 7 * DAY_MS),
  supplementalFrom: new Date(WEEK_START.getTime() - 23 * DAY_MS),
  status: "SUCCEEDED",
  fetchedCount: 2,
  selectedCount: 2,
  insertedCount: 2,
};

// 区分は架空のもの。実際の区分はコードに置かない（#657）。
const DUMMY_BUSINESSES = [
  {
    key: "GARDEN",
    label: "園芸事業",
    shortLabel: "園芸",
    hint: "プランター · 散水機",
    scope: "プランター、散水機の新商品と活用事例",
    defaultPolicy: "プランターと散水機の一次情報を優先する。",
    color: "teal",
    sortOrder: 1,
    feeds: [{ name: "園芸用品の公開情報", query: "(プランター OR 散水機) (新商品 OR 発表)", lang: "ja" }],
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
    feeds: [{ name: "調理器具の公開情報", query: "(鍋 OR フライパン) (新商品 OR 発表)", lang: "ja" }],
  },
];

const DUMMY_INDUSTRY_INFORMATION = [
  {
    business: "GARDEN",
    informationType: "NEW_PRODUCT",
    title: "自動で水やりするプランターの新商品発表（サンプル）",
    originalUrl: "https://example.com/garden/new-product",
    sourceName: "example.com",
    publisher: "サンプル園芸株式会社",
    isPrimarySource: true,
    publishedAt: WEEK_START,
    content: "自動で水やりするプランターに関する一次情報のサンプル。",
    summary: "給水の手間と容量を改善した新商品。",
    extractedMetrics: { capacity: "12L", weightKg: 3 },
    implications: "給水タンク一体型の企画で、手入れの短さを評価軸にする。",
    importance: "HIGH",
    targetCompany: "サンプル園芸株式会社",
    targetProduct: "自動給水プランター",
    keywords: ["プランター", "新商品"],
    tags: ["園芸事業", "企画"],
    periodScope: "IN_SCOPE",
  },
  {
    business: "KITCHEN",
    informationType: "INTRODUCTION_CASE",
    title: "料理教室向けフライパンの導入事例（サンプル）",
    originalUrl: "https://example.com/kitchen/introduction-case",
    sourceName: "example.com",
    publisher: "サンプル調理器具株式会社",
    isPrimarySource: false,
    publishedAt: new Date(WEEK_START.getTime() - 20 * DAY_MS),
    occurredAt: new Date(WEEK_START.getTime() - 23 * DAY_MS),
    content: "料理教室に軽量フライパンを導入した事例のサンプル。",
    summary: "受講者の扱いやすさを改善した。",
    extractedMetrics: { installedStores: 25 },
    implications: "重さと手入れのしやすさを比較する。",
    importance: "MEDIUM",
    targetCompany: "サンプル調理器具株式会社",
    targetProduct: "軽量フライパン",
    keywords: ["フライパン", "導入事例"],
    tags: ["調理器具事業", "競合調査"],
    periodScope: "PAST_30_DAYS_SUPPLEMENT",
  },
];

function normalizeUrl(url) {
  const normalized = new URL(url);
  normalized.hash = "";
  normalized.pathname = normalized.pathname.replace(/\/$/, "") || "/";
  return normalized.toString();
}

function withUrlIdentity(item) {
  const normalizedUrl = normalizeUrl(item.originalUrl);
  return {
    ...item,
    normalizedUrl,
    urlHash: createHash("sha256").update(normalizedUrl).digest("hex"),
  };
}

async function main() {
  for (const clip of DUMMY_CLIPS) {
    await prisma.clip.create({ data: clip });
  }
  for (const business of DUMMY_BUSINESSES) {
    await prisma.industryBusiness.upsert({ where: { key: business.key }, create: business, update: {} });
  }
  const run = await prisma.collectionRun.create({ data: DUMMY_COLLECTION_RUN });
  for (const information of DUMMY_INDUSTRY_INFORMATION) {
    await prisma.industryInformation.create({ data: { ...withUrlIdentity(information), collectionRunId: run.id } });
  }
  console.log(`Seeded ${DUMMY_CLIPS.length} clip(s) and ${DUMMY_INDUSTRY_INFORMATION.length} industry information record(s) for CI.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

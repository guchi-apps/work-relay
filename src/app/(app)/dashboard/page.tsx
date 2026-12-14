import { ChevronLeft, ChevronRight, ExternalLink, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import AnalysisStatusStrip from "@/components/AnalysisStatusStrip";
import DeskRow from "@/components/DeskRow";
import SameTopic from "@/components/SameTopic";
import ArticleAnalysisBlock from "@/components/ArticleAnalysisBlock";
import { ForeignTitleBadge, UntranslatedSummaryNote } from "@/components/ArticleLanguageMarks";
import TriageDesk from "@/components/TriageDesk";
import { articleDetailHref } from "@/lib/article-back-link";
import { getCurrentUser } from "@/lib/auth";
import { businessLabel, businessParam, getBusinesses, parseBusinessParam, sortBusinesses, type BusinessDef } from "@/lib/businesses";
import { getAnalysisOverview } from "@/lib/article-analysis";
import { pickDisplaySummary, summaryPlaceholder } from "@/lib/display-summary";
import { countTriage, formatDateTime, formatWeekLabel, getLastCollectedAt, getTodayCollection, getWeekRange, listTimeline, OLDEST_WEEK_OFFSET, toStringArray, type BusinessParam, type ImportanceParam, type TimelineItem, type TodayCollection } from "@/lib/industry-information";
import { cardBadge, dayHeading, displayDate, followUpLabel, formatDayWithWeekday, groupByCollectedDay, isStaleArticle, parsePeriodParam, periodParam, RECENT_PERIOD_DAYS, TIMELINE_LIMIT, type TimelinePeriod } from "@/lib/timeline";
import { getTriageState, TRIAGE_PARAMS, type TriageParam } from "@/lib/triage";
import { deskPosition, parseSelectedParam } from "@/lib/triage-desk";

// 業界ニュース（#476のタイムラインを、#552で「一覧＋本文」の2ペインへ作り替えた。案B トリアージ・デスク）。
// PC・iPadは左に一覧、右に選んだ記事の本文（要約・示唆・同じ話題の記事・AI解析）と判定バーを並べる。
// スマホ（767px以下）は一覧か本文のどちらか一方を出す。本文（1件ずつの判定カード）を使うのは未判定だけで、
// それ以外の一覧から記事を押すと記事詳細へ直接移る（#576）。
// 基本は採用記事を出し、未判定は残っているときだけボタンから開く（#576。仕分けのタブは廃止）。
// 一覧の並びは取り込んだ日の新しい日が上、同じ日の中は公開日の新しい順（`src/lib/timeline.ts`）。
// 仕分け（採用／不採用）を押した直後に古い内容を返さないよう、毎リクエストでDBを読む。
export const dynamic = "force-dynamic";

const importanceLabels = { HIGH: "高", MEDIUM: "中", REFERENCE: "参考" } as const;
const tabLabels: Record<TriageParam, string> = { pending: "未判定", adopted: "採用", all: "すべて", rejected: "不採用" };
// 「絞り込み」で選べる表示。未判定はここに含めず、専用のボタンから開く。
const VIEW_OPTIONS: readonly TriageParam[] = ["adopted", "all", "rejected"];
const emptyMessages: Record<TriageParam, string> = {
  pending: "未判定の記事はありません。毎朝の収集で新しい記事が届くとここに表示されます。",
  adopted: "この条件で採用した記事はありません。",
  all: "この条件に一致する記事はありません。",
  rejected: "不採用にした記事はありません。",
};

type Query = { triage: TriageParam; business: BusinessParam; importance: ImportanceParam; keyword: string; period: TimelinePeriod; selected: string | null; view: "list" | null };

function buildHref(query: Query, change: Partial<Query>): string {
  const next = { ...query, ...change };
  const params = new URLSearchParams({ triage: next.triage });
  if (next.business !== "all") params.set("business", next.business);
  if (next.period.kind !== "recent") params.set("period", periodParam(next.period));
  if (next.importance !== "all") params.set("importance", next.importance);
  if (next.keyword) params.set("keyword", next.keyword);
  if (next.selected) params.set("selected", next.selected);
  if (next.view) params.set("view", next.view);
  return `/dashboard?${params.toString()}`;
}

function TodayLine({ today }: { today: TodayCollection }) {
  return <p className="desk-today" aria-label="今日の収集">
    <span>今日の収集</span>
    {today.lastRunAt ? <><b>新規 {today.insertedCount}</b>・続報 {today.followUpCount}・統合 {today.mergedCount}・見送り {today.excludedCount}</> : "今日はまだ収集していません"}
  </p>;
}

function bizClass(businesses: BusinessDef[], key: string): string {
  const color = businesses.find((def) => def.key === key)?.color ?? "teal";
  return color === "teal" ? "" : color;
}

function Row({ item, businesses, todayRunIds, href, detailHref, selected }: { item: TimelineItem; businesses: BusinessDef[]; todayRunIds: ReadonlySet<string>; href: string; detailHref: string | null; selected: boolean }) {
  const badge = cardBadge(item, todayRunIds);
  const state = getTriageState(item);
  const hidden = state === "rejected" || state === "ai_rejected";
  return <DeskRow className={`desk-row ${selected ? "on" : ""} ${hidden ? "out" : ""} ${state === "adopted" ? "done" : ""}`} href={href} detailHref={detailHref} selected={selected}>
    <i className={`biz-dot ${bizClass(businesses, item.business)}`} />
    <b>{item.title}</b>
    <span className="desk-row-meta">
      <span>{businessLabel(businesses, item.business)}</span>
      <span>{item.sourceName}</span>
      {item.importance === "HIGH" && <span className="hi">高</span>}
      {badge && <span className={`status-pill ${badge}`}>{badge === "new" ? "NEW" : "更新"}</span>}
      {item.canonical?.reviewedAt && <span className="status-pill followup">続報</span>}
      <span className="end">{state === "adopted" ? "採用済み" : state === "rejected" ? "不採用" : formatDayWithWeekday(displayDate(item))}</span>
    </span>
  </DeskRow>;
}

function Reading({ item, businesses, todayRunIds, tab }: { item: TimelineItem; businesses: BusinessDef[]; todayRunIds: ReadonlySet<string>; tab: TriageParam }) {
  const badge = cardBadge(item, todayRunIds);
  const summary = pickDisplaySummary(item);
  const tags = toStringArray(item.tags);
  const stale = isStaleArticle(item);
  return <article className="desk-article">
    <p className="desk-meta">
      <i className={`biz-dot ${bizClass(businesses, item.business)}`} />{businessLabel(businesses, item.business)}
      <span>{item.sourceName}（{item.isPrimarySource ? "一次情報" : "関連記事"}）</span>
      <span className={stale ? "stale" : undefined} title={stale ? "取り込んだ時点で公開から3日以上たっていた記事です" : undefined}>公開 {formatDayWithWeekday(displayDate(item))}</span>
      {badge && <span className={`status-pill ${badge}`}>{badge === "new" ? "NEW" : "更新"}</span>}
      <span className={`desk-imp ${item.importance === "HIGH" ? "hi" : ""}`}>重要度 {importanceLabels[item.importance]}</span>
    </p>
    {item.canonical?.reviewedAt && <p className="followup-note"><Link href={`/dashboard/articles/${item.canonical.id}`}>{followUpLabel(item.canonical.reviewedAt, item.canonical.title)}</Link></p>}
    <h2><ForeignTitleBadge title={item.title} />{item.title}</h2>
    <section className="desk-box">
      <h3>AIの要約</h3>
      <p>{summary ?? summaryPlaceholder(item.analysisStatus)}</p>
      <UntranslatedSummaryNote summary={summary} />
    </section>
    {item.implications && <section className="desk-box"><h3>仕事への示唆</h3><p>{item.implications}</p></section>}
    <SameTopic item={item} />
    <ArticleAnalysisBlock item={item} businesses={businesses} triageTab={tab} hideTriage showDetailLink={false} />
    <div className="news-foot"><div className="tags">{item.targetCompany && <b>{item.targetCompany}</b>}{item.targetProduct && <span>{item.targetProduct}</span>}{tags.map((tag) => <span key={tag}>{tag}</span>)}</div><a href={item.originalUrl} target="_blank" rel="noreferrer">元記事を開く <ExternalLink className="ic" aria-hidden="true" /></a></div>
  </article>;
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  if (user.status === "unavailable") return <section className="content"><div className="empty-state"><p>認証状態を確認できませんでした。しばらくしてから再読み込みしてください。</p></div></section>;
  if (user.status === "unauthenticated") redirect("/login");
  const params = await searchParams;
  const now = new Date();
  const [businessesRaw, counts, today, lastCollectedAt, overview] = await Promise.all([getBusinesses(), countTriage(), getTodayCollection(now), getLastCollectedAt(), getAnalysisOverview()]);
  const businesses = sortBusinesses(businessesRaw);
  const triage: TriageParam = typeof params.triage === "string" && (TRIAGE_PARAMS as readonly string[]).includes(params.triage) ? (params.triage as TriageParam) : "adopted";
  const query: Query = {
    triage,
    business: parseBusinessParam(businesses, params.business),
    importance: params.importance === "high" || params.importance === "medium" || params.importance === "reference" ? params.importance : "all",
    keyword: typeof params.keyword === "string" ? params.keyword.trim() : "",
    period: parsePeriodParam(params.period),
    selected: parseSelectedParam(params.selected),
    view: params.view === "list" ? "list" : null,
  };
  const items = await listTimeline(query, now);
  const days = groupByCollectedDay(items);
  const ordered = days.flatMap((day) => day.items);
  const position = deskPosition(ordered.map((item) => item.id), query.selected);
  const selectedItem = position.index >= 0 ? ordered[position.index] : null;
  const todayRunIds = new Set(today.runIds);
  const weekOptions = Array.from({ length: -OLDEST_WEEK_OFFSET + 1 }, (_, index) => -index);
  const isPending = triage === "pending";
  // スマホで本文（判定カード）を出すのは未判定だけ。一覧へ戻る指定があれば未判定の一覧を出す。
  const cardMode = isPending && query.view !== "list";
  const filtered = query.period.kind !== "recent" || query.importance !== "all" || query.keyword !== "" || triage === "all" || triage === "rejected";
  const adoptedHref = "/dashboard?triage=adopted";
  // 件数は絞り込みに関係なく数えているので、未判定へ移るときは絞り込みを外す。
  const pendingHref = "/dashboard?triage=pending";
  const selectHref = (id: string | null) => buildHref(query, { selected: id, view: null });
  // 未判定・採用・不採用の表示では、判定するとその記事が一覧から外れうるので次の記事へ進む。「すべて」は外れないのでその場に留まる。
  const afterDecisionHref = triage === "all" ? null : selectHref(position.afterDecisionId);

  return <section className={`content desk-page ${cardMode ? "mode-card" : "mode-list"}`}>
    <div className="desk-list">
      <header className="desk-head">
        <h1>業界ニュース</h1>
        <span>{tabLabels[triage]} {counts[triage]}件　·　{lastCollectedAt ? `最終更新 ${formatDateTime(lastCollectedAt)}` : "未登録"}</span>
      </header>
      <TodayLine today={today} />
      {isPending
        ? <Link className="desk-adopted-link" href={adoptedHref}><ChevronLeft className="ic" aria-hidden="true" />採用記事へ戻る</Link>
        : counts.pending > 0 && <Link className="desk-pending-link" href={pendingHref}>未判定の記事 {counts.pending}件を判定する<ChevronRight className="ic" aria-hidden="true" /></Link>}
      <div className="biz-chips" aria-label="事業区分">
        <Link className={query.business === "all" ? "on" : ""} href={buildHref(query, { business: "all", selected: null })}>すべて</Link>
        {businesses.map((def) => { const param = businessParam(def.key); return <Link key={def.key} className={query.business === param ? "on" : ""} href={buildHref(query, { business: param, selected: null })}><i className={def.color === "teal" ? "" : def.color} />{def.label}</Link>; })}
      </div>
      <details className="desk-filter" open={filtered}>
        <summary><SlidersHorizontal className="ic" aria-hidden="true" />絞り込み{filtered ? "（指定中）" : "（期間・重要度・企業・不採用の表示）"}</summary>
        <form className="filters timeline-filters" method="get">
          {isPending
            ? <input type="hidden" name="triage" value={triage} />
            : <label>表示<select name="triage" defaultValue={triage}>{VIEW_OPTIONS.map((option) => <option key={option} value={option}>{tabLabels[option]}（{counts[option]}）</option>)}</select></label>}
          {query.business !== "all" && <input type="hidden" name="business" value={query.business} />}
          {query.view && <input type="hidden" name="view" value={query.view} />}
          <label>期間<select name="period" defaultValue={periodParam(query.period)}><option value="recent">直近{RECENT_PERIOD_DAYS}日（取り込んだ日）</option>{weekOptions.map((offset) => <option key={offset} value={`w${offset}`}>{offset === 0 ? "今週" : `${-offset}週前`}（{formatWeekLabel(getWeekRange(offset, now))}・公開日）</option>)}</select></label>
          <label>重要度<select name="importance" defaultValue={query.importance}><option value="all">すべて</option><option value="high">高</option><option value="medium">中</option><option value="reference">参考</option></select></label>
          <label className="keyword">企業・商品<input name="keyword" placeholder="キーワード" defaultValue={query.keyword} /></label>
          <button type="submit">絞り込む</button>
        </form>
      </details>
      <AnalysisStatusStrip overview={overview} />
      <div className="desk-rows">
        {days.length === 0 ? <div className="no-results">{emptyMessages[triage]}</div> : days.map((day) => <div key={day.key}>
          <h2 className="desk-day">{dayHeading(day.date, now)}<span>{formatDayWithWeekday(day.date)}・{day.items.length}件</span></h2>
          {day.items.map((item) => <Row key={item.id} item={item} businesses={businesses} todayRunIds={todayRunIds} href={selectHref(item.id)} detailHref={isPending ? null : articleDetailHref(item.id, "inbox", triage)} selected={item.id === position.selectedId} />)}
        </div>)}
      </div>
      {items.length >= TIMELINE_LIMIT && <p className="note">※ 新しい順に{TIMELINE_LIMIT}件まで表示しています。古い記事は期間や絞り込みで探してください。</p>}
      <p className="note">※ 並び順は取り込んだ日（新しい日が上）→ 同じ日の中は公開日の新しい順です。取り込んだ時点で公開から3日以上たっていた記事は公開日を<span className="stale">橙色</span>で示します。週を指定したときは、その週に公開された記事を出します（週報メールの作成用）。</p>
    </div>
    <div className="desk-read">
      <div className="desk-progress">
        <Link className="desk-back" href={buildHref(query, { selected: null, view: "list" })}><ChevronLeft className="ic" aria-hidden="true" />一覧</Link>
        <span>{selectedItem ? `${tabLabels[triage]} ${ordered.length}件中 ${position.index + 1}件目` : `${tabLabels[triage]} 0件`}</span>
        <i className="desk-bar"><b style={{ width: `${ordered.length > 0 ? Math.round(((position.index + 1) / ordered.length) * 100) : 0}%` }} /></i>
      </div>
      {selectedItem ? (
        <TriageDesk
          key={selectedItem.id}
          articleId={selectedItem.id}
          state={getTriageState(selectedItem)}
          afterDecisionHref={afterDecisionHref}
          prevHref={position.prevId ? selectHref(position.prevId) : null}
          nextHref={position.nextId ? selectHref(position.nextId) : null}
          detailHref={articleDetailHref(selectedItem.id, "inbox", triage)}
        >
          <Reading item={selectedItem} businesses={businesses} todayRunIds={todayRunIds} tab={triage} />
        </TriageDesk>
      ) : <div className="desk-empty">
        {emptyMessages[triage]}
        {isPending && <p><Link className="desk-adopted-link" href={adoptedHref}><ChevronLeft className="ic" aria-hidden="true" />採用記事へ戻る</Link></p>}
      </div>}
    </div>
  </section>;
}

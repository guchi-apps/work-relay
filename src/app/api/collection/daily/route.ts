import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { hasCollectionCronSecret } from "@/lib/internal-auth";
import { notifyNewCandidates } from "@/lib/aide-bot-notice";
import { notifyNewArticlesPush } from "@/lib/push-notice";
import { findTodaysDailyRun, runDailyCollection } from "@/lib/collection";
import { enqueueCollectionSearch } from "@/lib/collection-search";
import { ensureAllQueryRefreshes } from "@/lib/collection-policy-proposal";
import { getRequestOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const fromCron = hasCollectionCronSecret(request);
  const authenticated = fromCron || (await getCurrentUser()).status === "authenticated";
  if (!authenticated) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // 定期実行（VPSのポーラーと、予備のGitHub Actions）は`onlyIfDue=1`を付けて呼び、朝6時（JST）以降の
  // 収集が済んでいれば何もしない（#583）。予備の側が異常を通知できるよう、済んだランの結果を返す。
  if (fromCron && new URL(request.url).searchParams.get("onlyIfDue") === "1") {
    const done = await findTodaysDailyRun();
    if (done) return NextResponse.json({ skipped: true, runId: done.id, status: done.status, fetchedCount: done.fetchedCount });
  }
  // RSSの収集に加えて、Codex（Web検索）による収集ジョブを積む。実行はVPS上のポーラーが後から行い、
  // ここでは待たない。RSSの収集が例外で落ちてもジョブは積まれるよう、先に積む。積めなくても
  // RSSの収集結果は成功のまま返す（原因はサーバーログへ）。
  const collectionSearch = await queueCollectionSearch(fromCron ? "cron" : "manual");
  // 判定基準から作ったRSSの検索語が反映済みでなければ作り直しを積む（#551）。判定基準を保存したときに
  // 積めなかった・失敗した分の取りこぼしと、移行直後の初回の作り直しをここで拾う。区分ごとに握るので落ちない。
  await ensureAllQueryRefreshes();
  try {
    const result = await runDailyCollection();
    await notifyNewCandidates(result, `${getRequestOrigin(request)}/dashboard`);
    await notifyNewArticlesPush(result.insertedCount);
    return NextResponse.json({ ...result, collectionSearch });
  } catch (error) {
    // Prismaの生のエラー文などを応答へ載せない。詳細はサーバーログへ出す（#170）。
    console.error("日次収集に失敗しました", error);
    return NextResponse.json({ error: "collection_failed" }, { status: 500 });
  }
}

async function queueCollectionSearch(requestedBy: string): Promise<"queued" | "already_queued" | "failed"> {
  try {
    const queued = await enqueueCollectionSearch(requestedBy);
    return queued.ok ? "queued" : queued.reason;
  } catch (error) {
    console.error("収集ジョブを積めませんでした", error);
    return "failed";
  }
}

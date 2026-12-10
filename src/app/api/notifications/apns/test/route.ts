import { NextResponse } from "next/server";
import { isApnsConfigured, sendApnsToAll } from "@/lib/apns";
import { getCurrentUser } from "@/lib/auth";
import { countPendingTriage } from "@/lib/industry-information";
import { NEW_ARTICLES_URL } from "@/lib/push-rules";

export const runtime = "nodejs";

/** アプリ内の設定画面の「テスト通知」。登録済みのiOS端末へ送る */
export async function POST() {
  if ((await getCurrentUser()).status !== "authenticated") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isApnsConfigured()) return NextResponse.json({ error: "push_not_configured" }, { status: 503 });
  try {
    const result = await sendApnsToAll({
      title: "テスト通知",
      body: "新着記事の通知はこのように届きます。",
      url: NEW_ARTICLES_URL,
      tag: "research-desk-test",
      badge: await countPendingTriage(),
    });
    if (result.sent === 0) return NextResponse.json({ error: "push_failed", ...result }, { status: 502 });
    return NextResponse.json(result);
  } catch (error) {
    console.error("テスト通知に失敗しました", error);
    return NextResponse.json({ error: "push_failed" }, { status: 500 });
  }
}

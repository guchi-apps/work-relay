import { redirect } from "next/navigation";
import { parseTriageParam } from "@/lib/triage";

// 新着記事画面は業界ニュースのタイムライン（`/dashboard`）へ統合した（#476）。Push通知・ブックマーク
// など既に配られたURLを壊さないよう、開いていた仕分けタブのまま業界ニュースへ転送する。
export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // この入口は未判定の確認に使っていたURL（古いPush通知・ブックマーク）なので、指定が無ければ未判定へ送る。
  const triage = parseTriageParam((await searchParams).triage ?? "pending");
  redirect(`/dashboard?triage=${triage}`);
}

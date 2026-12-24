import Link from "next/link";
import { redirect } from "next/navigation";
import HeaderUserMenu from "@/components/HeaderUserMenu";
import { getCurrentUser } from "@/lib/auth";
import { listSendLogs } from "@/lib/send-log";
import { dayHeading, describeRow, groupByDay, parseKindFilter, SEND_LOG_DISPLAY_DAYS, SEND_LOG_KIND_LABELS, SEND_LOG_KINDS } from "@/lib/send-log-rules";

export const dynamic = "force-dynamic";

const KIND_ICONS = { image: "📷", memo: "📝", article: "📰" } as const;

/** 社用メールへ送った写真・メモ・記事の送信履歴（#492）。写真本体とメモ本文は保存していない。 */
export default async function SendLogPage({ searchParams }: { searchParams: Promise<{ kind?: string; failed?: string }> }) {
  const user = await getCurrentUser();
  if (user.status === "unavailable") return <section className="content"><div className="empty-state"><p>認証状態を確認できませんでした。しばらくしてから再読み込みしてください。</p></div></section>;
  if (user.status === "unauthenticated") redirect("/login");

  const params = await searchParams;
  const kind = parseKindFilter(params.kind);
  const failedOnly = params.failed === "1";
  const rows = await listSendLogs({ kind, failedOnly });
  const groups = groupByDay(rows);
  const now = new Date();
  const href = (nextKind: string | null, failed: boolean) => {
    const query = new URLSearchParams();
    if (nextKind) query.set("kind", nextKind);
    if (failed) query.set("failed", "1");
    const text = query.toString();
    return text ? `/dashboard/send-log?${text}` : "/dashboard/send-log";
  };

  return (
    <section className="content">
      <Link className="breadcrumb" href="/dashboard">
        ‹　業界ニュースへ戻る
      </Link>
      <header className="page-header">
        <div>
          <h1>送信履歴</h1>
          <p className="lead">社用メールへ送った写真・メモ・記事の記録です。写真とメモの本文は保存していません。</p>
        </div>
        <div className="top-actions">
          <HeaderUserMenu />
        </div>
      </header>
      <nav className="log-chips" aria-label="絞り込み">
        <Link className={!kind && !failedOnly ? "on" : undefined} href={href(null, false)}>すべて</Link>
        {SEND_LOG_KINDS.map((k) => (
          <Link key={k} className={kind === k && !failedOnly ? "on" : undefined} href={href(k, false)}>{SEND_LOG_KIND_LABELS[k]}</Link>
        ))}
        <Link className={failedOnly ? "on" : undefined} href={href(kind, true)}>失敗のみ</Link>
      </nav>
      {groups.length === 0 ? (
        <div className="no-results">該当する送信履歴はありません。</div>
      ) : (
        groups.map((group) => (
          <div className="day-group" key={group.dayKey}>
            <div className="day-heading">
              <h2>{dayHeading(group.dayKey, now)}</h2>
              <span className="count">{group.rows.length}件</span>
            </div>
            <div className="log-list">
              {group.rows.map((row) => (
                <div className="log-row" key={row.id}>
                  <span className="log-kind">{KIND_ICONS[row.kind]} {SEND_LOG_KIND_LABELS[row.kind]}</span>
                  <div className="log-main">
                    <b>{row.subject}</b>
                    <small className="row-items">{describeRow(row).map((value) => <span key={value}>{value}</span>)}</small>
                  </div>
                  <span className={row.success ? "log-status ok" : "log-status ng"}>{row.success ? "送信済み" : "失敗"}</span>
                </div>
              ))}
            </div>
          </div>
        ))
      )}
      <p className="note">直近{SEND_LOG_DISPLAY_DAYS}日ぶんを表示します。</p>
    </section>
  );
}

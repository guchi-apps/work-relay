/**
 * 社用メール送信履歴（#492）の純粋ロジック。Prismaをimportしないため`node --test`から読める。
 */
import { MAX_SHORT_TEXT_LENGTH } from "./collection-rules.ts";

export const SEND_LOG_KINDS = ["image", "memo", "article"] as const;
export type SendLogKind = (typeof SEND_LOG_KINDS)[number];
export const SEND_LOG_KIND_LABELS: Record<SendLogKind, string> = { image: "写真", memo: "メモ", article: "記事" };
/** 表示する期間。これより古い行は一覧に出さない（物理削除はしない）。 */
export const SEND_LOG_DISPLAY_DAYS = 90;
export const SEND_LOG_MAX_ROWS = 300;

export type SendLogRow = { id: string; kind: SendLogKind; subject: string; success: boolean; imageCount: number | null; zipBytes: number | null; createdAt: Date };

/** `subject`列（VARCHAR(191)）に収める。改行は空白へ寄せる。 */
export function clampSubject(subject: string): string {
  return subject.replace(/\s+/g, " ").trim().slice(0, MAX_SHORT_TEXT_LENGTH);
}

export function parseKindFilter(value: string | undefined): SendLogKind | null {
  return SEND_LOG_KINDS.find((kind) => kind === value) ?? null;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** JST基準の日付キー（YYYY-MM-DD）。 */
export function jstDayKey(date: Date): string {
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export function formatJstTime(date: Date): string {
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(11, 16);
}

/** 「今日 12/1（火）」「昨日」「11/28（土）」の見出し。 */
export function dayHeading(dayKey: string, now: Date): string {
  const [, month, day] = dayKey.split("-").map(Number);
  const weekday = ["日", "月", "火", "水", "木", "金", "土"][new Date(`${dayKey}T00:00:00Z`).getUTCDay()];
  const label = `${month}/${day}（${weekday}）`;
  const today = jstDayKey(now);
  if (dayKey === today) return `今日 ${label}`;
  if (dayKey === jstDayKey(new Date(now.getTime() - 24 * 60 * 60 * 1000))) return `昨日 ${label}`;
  return label;
}

/** 新しい順の行を、JSTの日付ごとにまとめる（順序は保つ）。 */
export function groupByDay(rows: SendLogRow[]): { dayKey: string; rows: SendLogRow[] }[] {
  const groups: { dayKey: string; rows: SendLogRow[] }[] = [];
  for (const row of rows) {
    const dayKey = jstDayKey(row.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.dayKey === dayKey) last.rows.push(row);
    else groups.push({ dayKey, rows: [row] });
  }
  return groups;
}

export function formatBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export function describeRow(row: SendLogRow): string[] {
  const parts = [formatJstTime(row.createdAt)];
  if (row.kind === "image" && row.imageCount !== null) {
    parts.push(`${row.imageCount}枚`);
    if (row.zipBytes !== null) parts.push(formatBytes(row.zipBytes));
  }
  return parts;
}

/** 冪等キーを`idempotencyKey`列（VARCHAR(191)）に収める。空ならnull（重複抑止の対象外）。 */
export function normalizeIdempotencyKey(key: string | null | undefined): string | null {
  const trimmed = (key ?? "").trim().slice(0, 191);
  return trimmed ? trimmed : null;
}

/**
 * 同じ冪等キーの行が既にあるとき、新しい結果で上書きするか。
 * 失敗→成功（再送で届いた）だけ上書きし、成功済みの行を失敗や重複で書き換えない。
 */
export function shouldReplaceLog(existingSuccess: boolean, newSuccess: boolean): boolean {
  return !existingSuccess && newSuccess;
}

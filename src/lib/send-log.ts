import { prisma } from "@/lib/db";
import { clampSubject, SEND_LOG_DISPLAY_DAYS, SEND_LOG_MAX_ROWS, type SendLogKind, type SendLogRow } from "@/lib/send-log-rules";

export type SendLogInput = { kind: SendLogKind; subject: string; success: boolean; imageCount?: number; zipBytes?: number };

/**
 * 社用メールの送信結果を1行記録する（#492）。写真本体・メモ本文は渡さない・保存しない。
 * **記録の失敗で送信自体を失敗させない**ため、例外はログに出すだけで握りつぶす。
 */
export async function recordSendLog(input: SendLogInput): Promise<void> {
  try {
    await prisma.mailSendLog.create({
      data: { kind: input.kind, subject: clampSubject(input.subject), success: input.success, imageCount: input.imageCount ?? null, zipBytes: input.zipBytes ?? null },
    });
  } catch (error) {
    console.error("send-log: 履歴の記録に失敗しました", error instanceof Error ? error.message : error);
  }
}

/** 直近`SEND_LOG_DISPLAY_DAYS`日の履歴を新しい順に返す。 */
export async function listSendLogs(filter: { kind: SendLogKind | null; failedOnly: boolean }): Promise<SendLogRow[]> {
  const since = new Date(Date.now() - SEND_LOG_DISPLAY_DAYS * 24 * 60 * 60 * 1000);
  const rows = await prisma.mailSendLog.findMany({
    where: { createdAt: { gte: since }, ...(filter.kind ? { kind: filter.kind } : {}), ...(filter.failedOnly ? { success: false } : {}) },
    orderBy: { createdAt: "desc" },
    take: SEND_LOG_MAX_ROWS,
  });
  return rows.map((row) => ({ ...row, kind: row.kind as SendLogKind }));
}

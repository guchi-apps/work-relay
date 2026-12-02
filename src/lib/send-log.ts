import { prisma } from "@/lib/db";
import { clampSubject, normalizeIdempotencyKey, shouldReplaceLog, SEND_LOG_DISPLAY_DAYS, SEND_LOG_MAX_ROWS, type SendLogKind, type SendLogRow } from "@/lib/send-log-rules";

export type SendLogInput = { kind: SendLogKind; subject: string; success: boolean; imageCount?: number; zipBytes?: number; idempotencyKey?: string | null };

/**
 * 社用メールの送信結果を1行記録する（#492）。写真本体・メモ本文は渡さない・保存しない。
 * **記録の失敗で送信自体を失敗させない**ため、例外はログに出すだけで握りつぶす。
 */
export async function recordSendLog(input: SendLogInput): Promise<void> {
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const data = { kind: input.kind, subject: clampSubject(input.subject), success: input.success, imageCount: input.imageCount ?? null, zipBytes: input.zipBytes ?? null, idempotencyKey };
  try {
    if (!idempotencyKey) {
      await prisma.mailSendLog.create({ data });
      return;
    }
    // 同じ(kind, 冪等キー)の再送は1行に寄せる。先に探してから書くが、同時送信の競り合いは
    // 一意制約（P2002）で拾って「既にある」扱いにする。
    const existing = await prisma.mailSendLog.findUnique({ where: { kind_idempotencyKey: { kind: input.kind, idempotencyKey } } });
    if (!existing) {
      try {
        await prisma.mailSendLog.create({ data });
        return;
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error;
      }
    }
    const current = existing ?? (await prisma.mailSendLog.findUnique({ where: { kind_idempotencyKey: { kind: input.kind, idempotencyKey } } }));
    if (current && shouldReplaceLog(current.success, input.success)) {
      await prisma.mailSendLog.update({ where: { id: current.id }, data: { ...data, createdAt: new Date() } });
    }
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

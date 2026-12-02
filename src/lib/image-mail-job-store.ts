import { sendPartToAide } from "@/lib/image-mail-aide";
import { createJobStore, type JobStore } from "@/lib/image-mail-jobs";
import { sendPushToAll } from "@/lib/push-notice";
import { buildImageMailResultPayload } from "@/lib/push-rules";

/**
 * 本番のジョブ置き場（#495）。モジュールがルートごとに別々に読み込まれても同じ置き場を使うよう、
 * `globalThis`に1つだけ持つ。送信はAIDEへの転送、通知は既存のPush基盤（`sendPushToAll`。VAPID未設定なら何もしない）。
 */
const KEY = "__researchDeskImageMailJobs";

export function getImageMailJobStore(): JobStore {
  const holder = globalThis as typeof globalThis & { [KEY]?: JobStore };
  holder[KEY] ??= createJobStore({
    sendPart: async (input) => {
      const outcome = await sendPartToAide({
        title: input.title,
        imageCount: input.imageCount,
        width: input.width,
        idempotencyKey: input.idempotencyKey,
        partIndex: input.partIndex,
        partTotal: input.partTotal,
        zip: new Blob([new Uint8Array(input.zip)], { type: "application/zip" }),
      });
      return outcome.ok ? { ok: true } : { ok: false, message: outcome.message };
    },
    notify: async (snapshot) => {
      try {
        await sendPushToAll(
          buildImageMailResultPayload({ jobId: snapshot.id, title: snapshot.title, ok: snapshot.status === "done", doneCount: snapshot.doneCount, total: snapshot.total, message: snapshot.message }),
        );
      } catch (error) {
        console.error("写真送信の結果通知に失敗しました", error);
      }
    },
  });
  return holder[KEY]!;
}

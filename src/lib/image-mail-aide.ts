import { formatPartSuffix } from "@/lib/image-mail-split";
import { buildImageMailZipFileName } from "@/lib/image-mail-zip-filename";
import { recordSendLog } from "@/lib/send-log";
import { getSharedToken } from "@/lib/shared-token";

// research-desk→AIDE方向。aide-botへの通知（src/lib/aide-bot-notice.ts）と同じく、
// research-desk側が持つのは「AIDEのベースURL・トークン」だけの薄いクライアント。
// パス（/api/image-mail/send）はAIDE_BOT_URLと同じ流儀でコード側が足す（#102）。

const REQUEST_TIMEOUT_MS = 30_000;

interface AideImageMailConfig {
  url: string;
  token: string;
}

export async function readAideImageMailConfig(): Promise<AideImageMailConfig | null> {
  const url = (process.env.AIDE_IMAGE_MAIL_URL ?? "").trim().replace(/\/$/, "");
  const token = ((await getSharedToken("AIDE_IMAGE_MAIL_TOKEN", "AIDE_IMAGE_MAIL_TOKEN")) ?? "").trim();
  if (!url || !token) return null;
  return { url, token };
}

export interface AidePartInput {
  title: string;
  imageCount: number;
  width: number;
  idempotencyKey: string;
  partIndex: number;
  partTotal: number;
  zip: Blob;
}

export type AideSendOutcome = { ok: true; body: unknown } | { ok: false; status: number; error: "aide_not_configured" | "send_failed"; message: string };

/** ZIP1通をAIDEへ転送する。`/api/image-mail/send`と送信ジョブ（#495）が共有する。 */
export async function sendPartToAide(input: AidePartInput): Promise<AideSendOutcome> {
  const config = await readAideImageMailConfig();
  if (!config) return { ok: false, status: 503, error: "aide_not_configured", message: "AIDEとの連携が未設定です" };

  // 件名はAIDE側でタイトルの前に「[画像] 」が付くため、連番はタイトルの末尾に足す。
  const sentTitle = `${input.title.trim()}${formatPartSuffix(input.partIndex, input.partTotal)}`;
  const forwardForm = new FormData();
  forwardForm.set("title", sentTitle);
  forwardForm.set("imageCount", String(input.imageCount));
  forwardForm.set("width", String(input.width));
  forwardForm.set("idempotencyKey", input.idempotencyKey.trim());
  forwardForm.set("zip", input.zip, buildImageMailZipFileName(sentTitle, new Date()));

  const log = (success: boolean) => recordSendLog({ kind: "image", subject: sentTitle, success, imageCount: input.imageCount, zipBytes: input.zip.size, idempotencyKey: input.idempotencyKey });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${config.url}/api/image-mail/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}` },
      body: forwardForm,
      signal: controller.signal,
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = body && typeof body === "object" && "message" in body && typeof body.message === "string" ? body.message : `AIDEへの送信に失敗しました（HTTP ${response.status}）`;
      await log(false);
      return { ok: false, status: 502, error: "send_failed", message };
    }
    await log(true);
    return { ok: true, body };
  } catch {
    await log(false);
    return { ok: false, status: 502, error: "send_failed", message: "AIDEへの送信に失敗しました。しばらくしてから再試行してください" };
  } finally {
    clearTimeout(timeout);
  }
}

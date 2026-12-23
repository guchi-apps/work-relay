import { getCurrentUser } from "@/lib/auth";
import { getImageMailJobStore } from "@/lib/image-mail-job-store";
import { isJobRequestTooLarge, type JobPartInput } from "@/lib/image-mail-jobs";
import { json } from "@/lib/internal-auth";
import { MAX_ZIP_SIZE_BYTES } from "@/lib/image-mail-auto";

export const runtime = "nodejs";

const MAX_TITLE_LENGTH = 200;
const MAX_PART_TOTAL = 30;
const MAX_WIDTH = 10_000;

/**
 * 送信ジョブの登録（#495）。全通分のZIPを受け取った時点で応答を返し、AIDEへの送信は
 * サーバーが続ける（画面を閉じても止まらない）。結果は`GET /api/image-mail/jobs/[id]`とPush通知で伝える。
 * 載せられる大きさの上限・同時数は`src/lib/image-mail-jobs.ts`。超えたときの4xxは、画面が
 * 従来の`/api/image-mail/send`へ1通ずつ送る経路に切り替える合図。
 *
 * フォーム項目: `title`・`width`・`partTotal`・`parts`（`[{partIndex,imageCount,idempotencyKey}]`のJSON）、
 * `zip`（`parts`と同じ順で同数）。
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.status === "unavailable") return json({ error: "auth_unavailable" }, 503);
  if (user.status !== "authenticated") return json({ error: "unauthorized" }, 401);

  if (isJobRequestTooLarge(request.headers.get("content-length"))) {
    return json({ error: "too_large", message: "送信内容が大きすぎるため、1通ずつ送信します" }, 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "invalid_form", message: "リクエストを解析できませんでした" }, 400);
  }

  const title = form.get("title");
  const width = Number(form.get("width"));
  const partTotal = Number(form.get("partTotal"));
  const metaRaw = form.get("parts");
  const zips = form.getAll("zip");

  if (typeof title !== "string" || !title.trim()) return json({ error: "invalid_request", message: "写真タイトルを入力してください" }, 400);
  if (title.length > MAX_TITLE_LENGTH) return json({ error: "invalid_request", message: `写真タイトルは${MAX_TITLE_LENGTH}文字までです` }, 400);
  if (!Number.isInteger(width) || width < 1 || width > MAX_WIDTH) return json({ error: "invalid_request", message: `widthは1〜${MAX_WIDTH}の整数で指定してください` }, 400);
  if (!Number.isInteger(partTotal) || partTotal < 1 || partTotal > MAX_PART_TOTAL) return json({ error: "invalid_request", message: "partTotalが不正です" }, 400);

  let meta: unknown;
  try {
    meta = typeof metaRaw === "string" ? JSON.parse(metaRaw) : null;
  } catch {
    meta = null;
  }
  if (!Array.isArray(meta) || meta.length === 0 || meta.length !== zips.length || meta.length > partTotal) {
    return json({ error: "invalid_request", message: "partsが不正です" }, 400);
  }

  const parts: JobPartInput[] = [];
  for (const [i, raw] of meta.entries()) {
    const item = raw as { partIndex?: unknown; imageCount?: unknown; idempotencyKey?: unknown } | null;
    const zip = zips[i];
    if (
      !item ||
      !Number.isInteger(item.partIndex) || (item.partIndex as number) < 1 || (item.partIndex as number) > partTotal ||
      !Number.isInteger(item.imageCount) || (item.imageCount as number) < 1 ||
      typeof item.idempotencyKey !== "string" || !item.idempotencyKey.trim() ||
      !(zip instanceof Blob) || zip.size === 0
    ) {
      return json({ error: "invalid_request", message: "partsが不正です" }, 400);
    }
    if (zip.size > MAX_ZIP_SIZE_BYTES) return json({ error: "zip_too_large", message: "ZIPサイズが上限（4MB）を超えています" }, 400);
    parts.push({ partIndex: item.partIndex as number, imageCount: item.imageCount as number, idempotencyKey: item.idempotencyKey.trim(), zip: new Uint8Array(await zip.arrayBuffer()) });
  }

  const created = getImageMailJobStore().create({ title: title.trim(), width, partTotal, parts });
  if (!created.ok) {
    if (created.reason === "busy") return json({ error: "busy", message: "別の送信が進行中のため、1通ずつ送信します" }, 429);
    if (created.reason === "too_large") return json({ error: "too_large", message: "送信内容が大きすぎるため、1通ずつ送信します" }, 413);
    return json({ error: "invalid_request", message: "partsが不正です" }, 400);
  }
  return json({ id: created.id }, 202);
}

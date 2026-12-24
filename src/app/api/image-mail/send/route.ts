import { getCurrentUser } from "@/lib/auth";
import { sendPartToAide } from "@/lib/image-mail-aide";
import { json } from "@/lib/internal-auth";
import { MAX_ZIP_SIZE_BYTES } from "@/lib/image-mail-auto";

export const runtime = "nodejs";

const MAX_TITLE_LENGTH = 200;
const MAX_PART_TOTAL = 30;
// 短辺のpx。画面で選べる範囲（`SHORT_SIDE_MIN`〜`SHORT_SIDE_MAX`）で拒否せず、常識的な範囲の正の整数なら受け付ける（#357）。
const MAX_WIDTH = 10_000;

/**
 * ブラウザで圧縮・ZIP化した画像をAIDEへ中継するサーバー間連携API（#64）。
 *
 * AIDEのURL・トークンはこのサーバー環境変数にのみ置き、ブラウザには渡さない。ZIPは
 * ここでもディスク・DBへ書かず、受け取ったFormDataをそのままAIDEへ転送するだけに留める。
 * AIDE側（宛先固定・件名固定・Gmail送信・idempotency処理）は別リポジトリ・別Issueで実装する。
 *
 * 画面を閉じても送り切る経路は`/api/image-mail/jobs`（#495）。ここは、ジョブに載らない大きさの
 * 送信が1通ずつ送るために残している。
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.status === "unavailable") return json({ error: "auth_unavailable" }, 503);
  if (user.status !== "authenticated") return json({ error: "unauthorized" }, 401);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "invalid_form", message: "リクエストを解析できませんでした" }, 400);
  }

  const title = form.get("title");
  const idempotencyKey = form.get("idempotencyKey");
  const imageCount = Number(form.get("imageCount"));
  const width = Number(form.get("width"));
  const zip = form.get("zip");
  // 4MBを超えて複数通に分けて送るとき（#332）。無ければ1通だけの送信として扱う。
  const partIndex = form.has("partIndex") ? Number(form.get("partIndex")) : 1;
  const partTotal = form.has("partTotal") ? Number(form.get("partTotal")) : 1;

  if (typeof title !== "string" || !title.trim()) return json({ error: "invalid_request", message: "写真タイトルを入力してください" }, 400);
  if (title.length > MAX_TITLE_LENGTH) return json({ error: "invalid_request", message: `写真タイトルは${MAX_TITLE_LENGTH}文字までです` }, 400);
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim()) return json({ error: "invalid_request", message: "idempotencyKeyが必要です" }, 400);
  if (!Number.isInteger(imageCount) || imageCount < 1) return json({ error: "invalid_request", message: "imageCountが不正です" }, 400);
  if (!Number.isInteger(width) || width < 1 || width > MAX_WIDTH) return json({ error: "invalid_request", message: `widthは1〜${MAX_WIDTH}の整数で指定してください` }, 400);
  if (!Number.isInteger(partTotal) || partTotal < 1 || partTotal > MAX_PART_TOTAL || !Number.isInteger(partIndex) || partIndex < 1 || partIndex > partTotal) {
    return json({ error: "invalid_request", message: "partIndex・partTotalが不正です" }, 400);
  }
  if (!(zip instanceof Blob) || zip.size === 0) return json({ error: "invalid_request", message: "zipファイルが必要です" }, 400);
  if (zip.size > MAX_ZIP_SIZE_BYTES) return json({ error: "zip_too_large", message: "ZIPサイズが上限（4MB）を超えています" }, 400);

  const outcome = await sendPartToAide({ title, imageCount, width, idempotencyKey, partIndex, partTotal, zip });
  if (!outcome.ok) return json({ error: outcome.error, message: outcome.message }, outcome.status);
  return json(outcome.body ?? { ok: true }, 200);
}

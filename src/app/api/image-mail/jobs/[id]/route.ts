import { getCurrentUser } from "@/lib/auth";
import { getImageMailJobStore } from "@/lib/image-mail-job-store";
import { json } from "@/lib/internal-auth";

export const runtime = "nodejs";

/** 送信ジョブの状態（#495）。再起動やTTL切れで無いときは404（画面は「状態不明」として再送へ戻す）。 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (user.status === "unavailable") return json({ error: "auth_unavailable" }, 503);
  if (user.status !== "authenticated") return json({ error: "unauthorized" }, 401);

  const { id } = await context.params;
  const snapshot = getImageMailJobStore().get(id);
  if (!snapshot) return json({ error: "not_found" }, 404);
  return json(snapshot, 200);
}

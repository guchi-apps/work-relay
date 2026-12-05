import { getCurrentUser } from "@/lib/auth";
import { applyPolicyProposal, discardPolicyProposal } from "@/lib/collection-policy-proposal";
import { json } from "@/lib/internal-auth";

export const runtime = "nodejs";

/**
 * 調整案を「登録し直す」（`action: "apply"`）か「破棄する」（`action: "discard"`）（#508）。
 * 案を作った後に基準・キーワードが変わっていれば、登録し直しは409（`stale`）で断る。
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (user.status === "unavailable") return json({ error: "auth_unavailable" }, 503);
  if (user.status !== "authenticated") return json({ error: "unauthorized" }, 401);

  const { id } = await context.params;
  const parsed = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (parsed?.action !== "apply" && parsed?.action !== "discard") return json({ error: "invalid_action" }, 400);
  const result = parsed.action === "apply" ? await applyPolicyProposal(id) : await discardPolicyProposal(id);
  if (!result.ok) return json({ error: result.reason }, result.reason === "not_found" ? 404 : 409);
  const current = result.current ? { policy: result.current.policy, feeds: result.current.feeds, excludeKeywords: result.current.excludeKeywords, updatedAt: result.current.updatedAt.toISOString() } : null;
  return json({ proposal: result.proposal, current }, 200);
}

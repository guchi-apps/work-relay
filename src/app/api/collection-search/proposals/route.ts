import { getCurrentUser } from "@/lib/auth";
import { getBusinesses, normalizeBusinessKey } from "@/lib/businesses";
import { getLatestPolicyProposal, requestPolicyProposal } from "@/lib/collection-policy-proposal";
import { json } from "@/lib/internal-auth";

export const runtime = "nodejs";

async function authorized() {
  const user = await getCurrentUser();
  if (user.status === "unavailable") return json({ error: "auth_unavailable" }, 503);
  return user.status === "authenticated" ? null : json({ error: "unauthorized" }, 401);
}

/** 区分の最新の調整案（#508）。画面は作成中の間、これを数秒おきに読む。 */
export async function GET(request: Request) {
  const denied = await authorized();
  if (denied) return denied;
  const business = normalizeBusinessKey(await getBusinesses(), new URL(request.url).searchParams.get("business"));
  if (!business) return json({ error: "invalid_business" }, 400);
  return json({ proposal: await getLatestPolicyProposal(business) }, 200);
}

/** AIへ調整案を依頼する。区分ごとに作成中は1本だけ（作成中なら409）。 */
export async function POST(request: Request) {
  const denied = await authorized();
  if (denied) return denied;
  const parsed = (await request.json().catch(() => null)) as { business?: unknown; instruction?: unknown } | null;
  const business = normalizeBusinessKey(await getBusinesses(), parsed?.business);
  if (!business) return json({ error: "invalid_business" }, 400);
  const result = await requestPolicyProposal(business, typeof parsed?.instruction === "string" ? parsed.instruction : "");
  if (!result.ok) return json({ error: result.reason }, result.reason === "already_running" ? 409 : 400);
  return json({ proposal: result.proposal }, 200);
}

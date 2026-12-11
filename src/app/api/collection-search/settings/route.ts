import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getBusinesses, normalizeBusinessKey } from "@/lib/businesses";
import { saveManualPolicy } from "@/lib/collection-policy-proposal";
import { getCollectionSearchPolicies, type CollectionSearchPolicyView } from "@/lib/collection-search-settings";

export const runtime = "nodejs";

async function authorized() {
  const user = await getCurrentUser();
  return user.status === "authenticated" ? null : NextResponse.json({ error: "unauthorized" }, { status: user.status === "unavailable" ? 503 : 401 });
}

function serialize(value: CollectionSearchPolicyView) {
  return { policy: value.policy, pendingInstruction: value.pendingInstruction, updatedAt: value.updatedAt.toISOString() };
}

export async function GET() {
  const denied = await authorized();
  if (denied) return denied;
  const policies = await getCollectionSearchPolicies();
  return NextResponse.json(Object.fromEntries(Object.entries(policies).map(([key, value]) => [key, serialize(value)])), { headers: { "Cache-Control": "no-store" } });
}

/**
 * 事業区分の判定基準を手入力の内容で保存する（#551。以前は除外キーワードの置き換えだった）。
 * 保存したら、判定基準からRSSの検索語を作り直すジョブを積む。
 */
export async function PUT(request: Request) {
  const denied = await authorized();
  if (denied) return denied;
  const body: unknown = await request.json().catch(() => null);
  const parsed = body as { business?: unknown; policy?: unknown } | null;
  const business = normalizeBusinessKey(await getBusinesses(), parsed?.business);
  if (!business) return NextResponse.json({ error: "invalid_business" }, { status: 400 });
  if (typeof parsed?.policy !== "string") return NextResponse.json({ error: "invalid_policy" }, { status: 400 });
  const result = await saveManualPolicy(business, parsed.policy);
  if (!result.ok) return NextResponse.json({ error: result.reason }, { status: 400 });
  return NextResponse.json({ policy: result.current.policy, updatedAt: result.current.updatedAt.toISOString() });
}

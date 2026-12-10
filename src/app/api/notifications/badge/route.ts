import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { countPendingTriage } from "@/lib/industry-information";

export const runtime = "nodejs";

/** iOSアプリのアイコンバッジに出す未判定の件数（#538） */
export async function GET() {
  if ((await getCurrentUser()).status !== "authenticated") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ count: await countPendingTriage() }, { headers: { "Cache-Control": "no-store" } });
}

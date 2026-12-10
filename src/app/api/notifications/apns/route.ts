import { NextResponse } from "next/server";
import { deleteApnsDevice, isApnsConfigured, saveApnsDevice } from "@/lib/apns";
import { parseDeviceBody, parseDeviceToken } from "@/lib/apns-rules";
import { getCurrentUser } from "@/lib/auth";

export const runtime = "nodejs";

async function isAuthenticated(): Promise<boolean> {
  return (await getCurrentUser()).status === "authenticated";
}

/** サーバー側でiOSアプリへの通知を送れる設定になっているか */
export async function GET() {
  if (!(await isAuthenticated())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ configured: isApnsConfigured() });
}

/** この端末のトークンを保存する（同じトークンなら上書き） */
export async function POST(request: Request) {
  if (!(await isAuthenticated())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const device = parseDeviceBody(await request.json().catch(() => null));
  if (!device) return NextResponse.json({ error: "invalid_device" }, { status: 400 });
  await saveApnsDevice(device);
  return NextResponse.json({ ok: true });
}

/** この端末の登録を解除する */
export async function DELETE(request: Request) {
  if (!(await isAuthenticated())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const token = parseDeviceToken(body?.token);
  if (!token) return NextResponse.json({ error: "invalid_device" }, { status: 400 });
  await deleteApnsDevice(token);
  return NextResponse.json({ ok: true });
}

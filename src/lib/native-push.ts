/**
 * iOSアプリ（WKWebView）の通知・アイコンバッジとの橋渡し（#538）。ブラウザ側で使う。
 * アプリは `ios/WorkRelay/PushBridge.swift` が `workrelayPush` を差し込む。ブラウザ・PWA・
 * 通知に対応する前のアプリには無いので、何もしない。サーバーへの登録はログインCookieを持つこちらが行う。
 */

export type NativePushStatus = {
  state: "on" | "off" | "denied";
  token?: string;
  environment?: "production" | "sandbox";
};

type Message =
  | { action: "status" | "enable" | "disable" | "openSettings" }
  | { action: "setBadge"; count: number };

type Bridge = { postMessage(message: Message): Promise<unknown> };

function getBridge(): Bridge | null {
  const scope = window as unknown as { webkit?: { messageHandlers?: { workrelayPush?: Bridge } } };
  return scope.webkit?.messageHandlers?.workrelayPush ?? null;
}

export function hasNativePush(): boolean {
  return getBridge() !== null;
}

export async function callNativePush(action: "status" | "enable" | "disable" | "openSettings"): Promise<NativePushStatus> {
  const bridge = getBridge();
  if (!bridge) throw new Error("native push is unavailable");
  return (await bridge.postMessage({ action })) as NativePushStatus;
}

export async function registerNativeDevice(status: NativePushStatus): Promise<void> {
  const response = await fetch("/api/notifications/apns", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: status.token, environment: status.environment }),
  });
  if (!response.ok) throw new Error(String(response.status));
}

/** 画面に出す状態。`unregistered`は、アプリ側はオンだがサーバーへ登録できていない（端末トークンを取れない場合を含む） */
export type NativePushPhase = NativePushStatus["state"] | "unregistered";

/** アプリ側がオンでも、サーバーへ登録できたと確かめるまで「受け取っている」と表示しない */
export async function confirmNativePush(status: NativePushStatus): Promise<NativePushPhase> {
  if (status.state !== "on") return status.state;
  if (!status.token) return "unregistered";
  try {
    await registerNativeDevice(status);
    return "on";
  } catch {
    return "unregistered";
  }
}

/**
 * この端末の通知をオフにする。サーバーの登録解除は失敗しても止めない（圏外などで解除できないと
 * オフにできなくなる）。アプリ側で受信を止めれば端末へは届かない。
 */
export async function disableNativePush(): Promise<NativePushStatus> {
  const { token } = await callNativePush("status");
  if (token) {
    try {
      await fetch("/api/notifications/apns", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        // 応答が返らないまま、オフの操作を待たせない
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // サーバーに残った登録は、同じ端末でオンにし直すと上書きされる
    }
  }
  return callNativePush("disable");
}

/** アイコンバッジを未判定の件数に合わせる。失敗しても画面の操作は止めない */
export async function syncNativeBadge(): Promise<void> {
  const bridge = getBridge();
  if (!bridge) return;
  try {
    const response = await fetch("/api/notifications/badge", { cache: "no-store" });
    if (!response.ok) return;
    const { count } = (await response.json()) as { count?: unknown };
    if (typeof count === "number") await bridge.postMessage({ action: "setBadge", count });
  } catch {
    // 次の機会（画面の表示・仕分け・通知の受信）で合う
  }
}

/** 画面を開いたとき。端末トークンは変わることがあるので、オンなら登録し直す */
export async function syncNativePush(): Promise<void> {
  if (!getBridge()) return;
  try {
    const status = await callNativePush("status");
    if (status.state === "on" && status.token) await registerNativeDevice(status);
  } catch {
    // 登録し直しの失敗は、次に画面を開いたときにやり直す
  }
  await syncNativeBadge();
}

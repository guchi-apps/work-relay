"use client";

import { useEffect, useState } from "react";
import { callNativePush, registerNativeDevice, syncNativeBadge, type NativePushStatus } from "@/lib/native-push";

type Phase = "checking" | "unconfigured" | "error" | NativePushStatus["state"];

async function detectPhase(): Promise<Phase> {
  try {
    const response = await fetch("/api/notifications/apns");
    const { configured } = (await response.json()) as { configured?: boolean };
    if (!response.ok || !configured) return "unconfigured";
    return (await callNativePush("status")).state;
  } catch {
    return "error";
  }
}

/** iOSアプリの設定画面に出す「新着記事の通知」（#538）。`PushToggle`がアプリ内で開いたときに差し替える */
export default function NativePushToggle() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const next = await detectPhase();
      if (!cancelled) setPhase(next);
    };
    void refresh();
    // iPhoneの設定アプリで許可を変えて戻ってきたら、表示を合わせる
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch {
      setMessage(failure);
    } finally {
      setBusy(false);
    }
  }

  const enable = () =>
    run(async () => {
      const status = await callNativePush("enable");
      if (status.state === "on") {
        await registerNativeDevice(status);
        await syncNativeBadge();
      }
      setPhase(status.state);
    }, "通知をオンにできませんでした。しばらくしてからもう一度お試しください。");

  const disable = () =>
    run(async () => {
      const { token } = await callNativePush("status");
      if (token) {
        const response = await fetch("/api/notifications/apns", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        if (!response.ok) throw new Error(String(response.status));
      }
      setPhase((await callNativePush("disable")).state);
    }, "通知をオフにできませんでした。しばらくしてからもう一度お試しください。");

  const sendTest = () =>
    run(async () => {
      const response = await fetch("/api/notifications/apns/test", { method: "POST" });
      if (!response.ok) throw new Error(String(response.status));
      setMessage("テスト通知を送りました。");
    }, "テスト通知を送れませんでした。");

  return (
    <div className="settings-card">
      <h2>新着記事の通知</h2>
      <p className="desc">新しい記事が入ったときにこのiPhoneへ通知し、アイコンに未判定の件数を表示します。</p>
      {phase === "checking" && <p className="desc">確認中…</p>}
      {phase === "unconfigured" && <p className="desc">通知の設定がまだ完了していません（サーバー側の準備待ちです）。</p>}
      {phase === "error" && <p className="desc">通知の状態を確認できませんでした。画面を開き直してください。</p>}
      {phase === "off" && (
        <button type="button" className="logout-btn" disabled={busy} onClick={enable}>
          このiPhoneで通知をオンにする
        </button>
      )}
      {phase === "denied" && (
        <>
          <p className="desc">iPhoneの設定で通知が許可されていません。</p>
          <button type="button" className="logout-btn" onClick={() => void callNativePush("openSettings")}>
            iPhoneの設定を開く
          </button>
        </>
      )}
      {phase === "on" && (
        <div className="account-row">
          <p className="email">このiPhoneで通知を受け取っています</p>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="logout-btn" disabled={busy} onClick={sendTest}>
              テスト通知
            </button>
            <button type="button" className="logout-btn" disabled={busy} onClick={disable}>
              オフにする
            </button>
          </span>
        </div>
      )}
      {message && (
        <p className="desc" role="status" style={{ marginTop: 10 }}>
          {message}
        </p>
      )}
    </div>
  );
}

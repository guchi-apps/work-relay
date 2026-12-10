"use client";

import { useEffect, useState } from "react";
import { callNativePush, confirmNativePush, syncNativeBadge, type NativePushPhase } from "@/lib/native-push";

type Phase = "checking" | "unconfigured" | "error" | NativePushPhase;

async function detectPhase(): Promise<Phase> {
  try {
    const response = await fetch("/api/notifications/apns");
    const { configured } = (await response.json()) as { configured?: boolean };
    if (!response.ok || !configured) return "unconfigured";
    return await confirmNativePush(await callNativePush("status"));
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
      if (cancelled) return;
      setPhase(next);
      // 前の操作の失敗の案内を、登録できた表示と並べない
      if (next === "on") setMessage(null);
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
      const next = await confirmNativePush(await callNativePush("enable"));
      setPhase(next);
      // 許可したのに「off」「unregistered」なら、端末トークンの取得かサーバーへの登録に失敗している
      if (next === "off" || next === "unregistered") throw new Error(next);
      if (next === "on") await syncNativeBadge();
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
      {phase === "unregistered" && (
        <>
          <p className="desc">このiPhoneをサーバーに登録できていないため、通知が届かないことがあります。</p>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="logout-btn" disabled={busy} onClick={enable}>
              もう一度登録する
            </button>
            <button type="button" className="logout-btn" disabled={busy} onClick={disable}>
              オフにする
            </button>
          </span>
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

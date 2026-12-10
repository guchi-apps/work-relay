"use client";

import { useEffect } from "react";
import { syncNativeBadge, syncNativePush } from "@/lib/native-push";

/** iOSアプリで開いているときだけ、端末の登録とアイコンバッジを合わせる（#538）。画面には何も出さない */
export default function NativePushSync() {
  useEffect(() => {
    void syncNativePush();
    // アプリへ戻ったとき（別の端末で仕分けた分を反映）と、アプリを離れるときの両方で取り直す
    const onVisibilityChange = () => void syncNativeBadge();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);
  return null;
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Camera, Menu, NotebookPen, Settings, X } from "lucide-react";
import { useEffect, useState } from "react";
import { BrandLogo } from "@/components/BrandMark";
import SidebarNav from "@/components/SidebarNav";

const IMAGE_MAIL_PATH = "/dashboard/image-mail";
const MEMO_PATH = "/dashboard/memo";
const SETTINGS_PATH = "/settings";

// アプリ全体の外殻。PC・iPad（768px以上）ではサイドバーを左に出したままにし（#552で白地に変え、
// iPad幅（1279px以下）ではアイコンだけの細い列にする）、スマホでは
// globals.cssの`@media(max-width:767px)`でサイドバーを引き出し（ドロワー）へ切り替え、
// 上部の固定バーから開けるようにする（#80。それまでスマホはサイドバーごと非表示で、
// 「画像を送る」画面への導線が画面上に1つも無かった）。
//
// クライアントコンポーネントだが、`children`はpropsとしてそのまま受け取るだけなので、
// 配下のpage.tsxはサーバーコンポーネントのまま描画される。サイドバーがこの外殻に留まる点も
// #73と変わらず、遷移のたびに再マウントされることはない。
export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // ドロワー内のリンクを選んだら閉じる。`usePathname()`の変化を`useEffect`で拾う書き方は
  // effect内のsetStateになり、react-hooks/set-state-in-effectで弾かれるためクリック側で閉じる。
  function closeIfLinkClicked(event: React.MouseEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.closest("a")) setOpen(false);
  }

  // 開いている間は背面をスクロールさせない。閉じたときとアンマウント時に必ず戻す。
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    // 左端からの右スワイプでメニューを開く操作（#80・#123）は#552でやめた。業界ニュースの本文カードが
    // 左右スワイプを不採用／採用に使うため、取り合わないよう☰ボタンからだけ開く。
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <main className={open ? "app-shell nav-open" : "app-shell"}>
      {/* スマホ専用の固定バー。PC・iPadではglobals.cssで非表示にする。 */}
      <div className="mobile-bar">
        <button type="button" className="menu-btn" aria-expanded={open} aria-label={open ? "メニューを閉じる" : "メニューを開く"} onClick={() => setOpen((current) => !current)}>
          {open ? <X className="ic" aria-hidden="true" /> : <Menu className="ic" aria-hidden="true" />}
        </button>
        <BrandLogo tone="light" className="mobile-brand" />
        <span className="mobile-bar-spacer" />
        {pathname !== IMAGE_MAIL_PATH && <Link className="icon-btn" href={IMAGE_MAIL_PATH} aria-label="画像を社用メールに送る" onClick={() => setOpen(false)}><Camera className="ic" aria-hidden="true" /></Link>}
        {pathname !== MEMO_PATH && <Link className="icon-btn" href={MEMO_PATH} aria-label="メモを社用メールに送る" onClick={() => setOpen(false)}><NotebookPen className="ic" aria-hidden="true" /></Link>}
        {pathname !== SETTINGS_PATH && <Link className="icon-btn" href={SETTINGS_PATH} aria-label="設定" onClick={() => setOpen(false)}><Settings className="ic" aria-hidden="true" /></Link>}
      </div>
      <aside className="sidebar" onClick={closeIfLinkClicked}>
        <div className="brand">
          <BrandLogo tone="light" className="sidebar-brand" />
        </div>
        <SidebarNav />
      </aside>
      <button type="button" className="nav-scrim" tabIndex={open ? 0 : -1} aria-label="メニューを閉じる" onClick={() => setOpen(false)} />
      {children}
    </main>
  );
}

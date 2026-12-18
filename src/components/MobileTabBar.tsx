"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { workspaceLinks } from "@/components/nav-links";

// スマホ幅（767px以下）だけに出る、画面下に浮かぶリキッドグラス風の下部メニュー（#561）。
// 表示の切り替えはglobals.cssの`.tab-dock`（PC・iPadでは`display:none`）。
// iOSアプリはWebViewでこの画面を表示するため、Swift側の変更は要らない。
export default function MobileTabBar() {
  const pathname = usePathname();
  return (
    <nav className="tab-dock" aria-label="主要メニュー">
      {workspaceLinks.filter((link) => !link.sidebarOnly).map((link) => {
        const active = pathname === link.href;
        return (
          <Link key={link.href} href={link.href} className={active ? "active" : undefined} aria-label={link.label} aria-current={active ? "page" : undefined}>
            <link.icon className="ic" aria-hidden="true" />
            <span>{link.short}</span>
          </Link>
        );
      })}
    </nav>
  );
}

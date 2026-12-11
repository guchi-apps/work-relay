"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Settings } from "lucide-react";
import { workspaceLinks } from "@/components/nav-links";

// iPad幅（768〜1279px）ではアイコンだけの列になるため、文字は`.nav-label`に入れてCSSで隠し、
// `title`・`aria-label`で名前を残す（#552）。設定はPC・iPadから辿れる導線が無かったので下端に置く。
export default function SidebarNav() {
  const pathname = usePathname();
  return (
    <>
      <p className="sidebar-label">WORKSPACE</p>
      <nav>
        {workspaceLinks.map((link) => (
          <Link key={link.href} className={pathname === link.href ? "active" : undefined} href={link.href} title={link.label} aria-label={link.label}>
            <link.icon className="ic nav-ic" aria-hidden="true" />
            <span className="nav-label">{link.label}</span>
          </Link>
        ))}
      </nav>
      <nav className="sidebar-foot">
        <Link className={pathname === "/settings" ? "active" : undefined} href="/settings" title="設定" aria-label="設定">
          <Settings className="ic nav-ic" aria-hidden="true" />
          <span className="nav-label">設定</span>
        </Link>
      </nav>
    </>
  );
}

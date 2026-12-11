import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_JP } from "next/font/google";
import "./globals.css";

import packageJson from "../../package.json";
import AppUpdateChecker from "@/components/AppUpdateChecker";

// 本文の書体（#552・案B）。数字・英字の幅がそろい、一覧の件数や日付が読みやすい。日本語フォントは
// 文字の範囲ごとに分割配信されるので先読みはせず、読み込みまではシステムのゴシックで表示する。
// `next/font`はビルド時に取得して自前で配信するため、外部のフォント配信へは実行時に接続しない。
const plex = IBM_Plex_Sans_JP({ weight: ["400", "500", "700"], display: "swap", preload: false, variable: "--font-plex" });

export const metadata: Metadata = {
  title: "ワークリレー",
  description:
    "私用スマホで集めた業界ニュースや撮った写真を、社用PC・社用メールへ届ける個人用ツール",
  applicationName: "ワークリレー",
  appleWebApp: { capable: true, title: "ワークリレー", statusBarStyle: "default" },
  icons: {
    // タブ用は32px向けの簡略版（favicon）、ホーム画面・PWA用は通常版。原本は`public/brand/`（#225）
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/brand/apple-icon-180.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  // ダーク時はSafariのツールバー色も暗くする（#448。ページ背景`--paper`のダーク値に合わせる）。
  // 明るい外観は#552でページ背景（`--paper`）に合わせ、ツールバーが画面と地続きに見えるようにした。
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6fb" },
    { media: "(prefers-color-scheme: dark)", color: "#11161d" },
  ],
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja" className={plex.variable}>
      <body className="min-h-dvh antialiased">
        {children}
        <AppUpdateChecker currentVersion={packageJson.version} />
      </body>
    </html>
  );
}

import { History, LayoutGrid, Camera, NotebookPen, Sparkles } from "lucide-react";

// サイドバー（PC・iPad・スマホのドロワー）とスマホの下部メニュー（#561）が元にする定義。
// 項目を足す・並べ替えるときは、ここ1か所を変える。`short`は下部メニューの狭い幅で使う短い表示名。
// `sidebarOnly`の項目は下部メニューに出さない（#596。下部メニューは4項目にする）。
export const workspaceLinks = [
  { href: "/dashboard", icon: LayoutGrid, label: "業界ニュース", short: "ニュース" },
  { href: "/dashboard/image-mail", icon: Camera, label: "画像を送る", short: "画像" },
  { href: "/dashboard/memo", icon: NotebookPen, label: "メモを送る", short: "メモ" },
  { href: "/dashboard/send-log", icon: History, label: "送信履歴", short: "履歴" },
  { href: "/dashboard/analysis", icon: Sparkles, label: "AI解析", short: "AI解析", sidebarOnly: true },
];

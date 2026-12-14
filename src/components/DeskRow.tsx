"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

type Props = {
  /** 一覧の右（PC・iPad）の本文欄で開くURL。 */
  href: string;
  /** スマホで記事詳細へ直接移るURL。`null`ならスマホでも`href`（未判定の判定カード）を開く。 */
  detailHref: string | null;
  className: string;
  selected: boolean;
  children: React.ReactNode;
};

/**
 * 業界ニュースの一覧の1行（#576）。PC・iPadは2ペインの本文欄で開き、スマホ（767px以下）は
 * 未判定の一覧を除いて記事詳細へ直接移る。画面幅はサーバーで分からないため、押した時点で決める。
 */
export default function DeskRow({ href, detailHref, className, selected, children }: Props) {
  const router = useRouter();
  return (
    <Link
      className={className}
      href={href}
      scroll={false}
      aria-current={selected ? "true" : undefined}
      onNavigate={(event) => {
        if (!detailHref || !window.matchMedia("(max-width: 767px)").matches) return;
        event.preventDefault();
        router.push(detailHref);
      }}
    >
      {children}
    </Link>
  );
}

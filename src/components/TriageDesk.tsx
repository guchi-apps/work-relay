"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import TriageActions from "@/components/TriageActions";
import { SWIPE_DIRECTION_RATIO, SWIPE_MIN_DISTANCE_PX } from "@/lib/nav-swipe";
import type { TriageState } from "@/lib/triage";

type Props = {
  articleId: string;
  state: TriageState;
  /** 保存後に開く記事（未判定タブでは次の未判定）。`null`なら同じ記事のまま再読み込みする。 */
  afterDecisionHref: string | null;
  prevHref: string | null;
  nextHref: string | null;
  detailHref: string;
  children: React.ReactNode;
};

function press(root: HTMLElement | null, decision: "adopt" | "reject") {
  const button = root?.querySelector<HTMLButtonElement>(`.desk-decide .btn.${decision}:not(.tri-more)`);
  if (button && !button.disabled) button.click();
}

/**
 * 業界ニュースの本文欄（#552・案B トリアージ・デスク）。中身（要約・示唆など）はサーバーで描いた
 * `children`をそのまま出し、ここでは判定の操作だけを持つ。
 *
 * - 下の判定バーは既存の`TriageActions`（`POST /api/articles/triage`）を使い、保存できたら次の記事へ進む
 * - キー操作: A＝採用・R＝不採用・J＝次の記事・K＝前の記事。入力欄・ボタンにフォーカスがあるとき、
 *   修飾キーを押しているときは反応しない
 * - スマホ（767px以下）では本文欄が1件ずつのカードになり、左へスワイプで不採用・右へスワイプで採用。
 *   AppShellの左端スワイプ（メニューの引き出し）は、この操作と取り合うため#552でやめた
 *
 * A・Rとスワイプは判定バーのボタンを押したのと同じ扱いにする（保存処理を1か所に保つため）。
 */
export default function TriageDesk({ articleId, state, afterDecisionHref, prevHref, nextHref, detailHref, children }: Props) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  // 保存後、次の記事が描画されるまで`true`。この間は同じ記事をもう一度判定できないようにする。
  const [moving, startTransition] = useTransition();
  const [swipe, setSwipe] = useState(0);

  function onDecided() {
    startTransition(() => {
      if (afterDecisionHref) router.push(afterDecisionHref, { scroll: false });
      router.refresh();
    });
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, button, [contenteditable='true']")) return;
      const key = event.key.toLowerCase();
      // 判定キーの長押しは1回だけ扱う（切り替わった次の記事まで続けて判定しないため）。
      if (event.repeat && (key === "a" || key === "r")) return;
      if (key === "a") press(rootRef.current, "adopt");
      else if (key === "r") press(rootRef.current, "reject");
      else if (key === "j" && nextHref) router.push(nextHref, { scroll: false });
      else if (key === "k" && prevHref) router.push(prevHref, { scroll: false });
      else return;
      event.preventDefault();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [nextHref, prevHref, router]);

  // スマホのカードだけで効かせる。PC・iPadの本文欄ではテキスト選択の邪魔になるため反応させない。
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const card = element;
    let start: { x: number; y: number } | null = null;
    const isPhone = () => window.matchMedia("(max-width: 767px)").matches;

    function handleStart(event: TouchEvent) {
      if (!isPhone() || event.touches.length !== 1) {
        start = null;
        return;
      }
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("a, button, textarea, input, details")) {
        start = null;
        return;
      }
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    }
    function handleMove(event: TouchEvent) {
      if (!start) return;
      const dx = event.touches[0].clientX - start.x;
      const dy = event.touches[0].clientY - start.y;
      if (Math.abs(dx) > Math.abs(dy)) setSwipe(dx);
    }
    function handleEnd(event: TouchEvent) {
      const origin = start;
      start = null;
      setSwipe(0);
      if (!origin) return;
      const touch = event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      if (Math.abs(dx) < SWIPE_MIN_DISTANCE_PX * 1.5 || Math.abs(dx) < Math.abs(dy) * SWIPE_DIRECTION_RATIO) return;
      press(card, dx > 0 ? "adopt" : "reject");
    }
    function handleCancel() {
      start = null;
      setSwipe(0);
    }
    card.addEventListener("touchstart", handleStart, { passive: true });
    card.addEventListener("touchmove", handleMove, { passive: true });
    card.addEventListener("touchend", handleEnd, { passive: true });
    card.addEventListener("touchcancel", handleCancel, { passive: true });
    return () => {
      card.removeEventListener("touchstart", handleStart);
      card.removeEventListener("touchmove", handleMove);
      card.removeEventListener("touchend", handleEnd);
      card.removeEventListener("touchcancel", handleCancel);
    };
  }, []);

  const swipeHint = swipe > 40 ? "adopt" : swipe < -40 ? "reject" : null;

  return (
    <div className="desk-card" ref={rootRef}>
      <div className={`desk-card-body ${swipeHint ? `swipe-${swipeHint}` : ""}`} style={swipe ? { transform: `translateX(${Math.max(-120, Math.min(120, swipe)) / 2}px) rotate(${swipe / 60}deg)` } : undefined}>
        {children}
        <p className="desk-swipe-hint">← 左へスワイプで不採用　右へスワイプで採用 →</p>
      </div>
      <div className="desk-decide">
        <TriageActions articleId={articleId} state={state} showDetailLink={false} onDecided={onDecided} locked={moving} />
        <span className="desk-keys" aria-hidden="true"><kbd>A</kbd>採用 <kbd>R</kbd>不採用</span>
        <span className="desk-step">
          {prevHref ? <Link href={prevHref} scroll={false}>前の記事 <kbd>K</kbd></Link> : <span className="off">前の記事</span>}
          {nextHref ? <Link href={nextHref} scroll={false}>次の記事 <kbd>J</kbd></Link> : <span className="off">次の記事</span>}
          <Link className="desk-detail" href={detailHref}>詳細を見る</Link>
        </span>
      </div>
    </div>
  );
}

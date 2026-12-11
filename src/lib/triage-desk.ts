/**
 * 業界ニュースの「一覧＋本文」画面（#552・案B トリアージ・デスク）で、どの記事を本文欄に開くか、
 * 前後の記事・判定後に進む記事はどれかを決める。
 *
 * 一覧の並び（`groupByCollectedDay()`で日ごとに並べ替えた後の順）を記事IDの配列で受け取る。
 * DB・Prismaに触れない純粋な関数だけを置き、`node --test`で直接読めるようにしてある。
 */

export type DeskPosition = {
  /** 本文欄に開く記事のID。一覧が空なら`null`。 */
  selectedId: string | null;
  /** 一覧の中での位置（0始まり）。一覧が空なら`-1`。 */
  index: number;
  prevId: string | null;
  nextId: string | null;
  /**
   * この記事を採用・不採用にして一覧から外れたあとに開く記事。次の記事、無ければ前の記事、
   * どちらも無ければ`null`（一覧が空になる）。
   */
  afterDecisionId: string | null;
};

/** `?selected=`で指定された記事が一覧にあればそれを、無ければ先頭の記事を開く。 */
export function deskPosition(ids: readonly string[], selected: string | null | undefined): DeskPosition {
  if (ids.length === 0) return { selectedId: null, index: -1, prevId: null, nextId: null, afterDecisionId: null };
  const found = selected ? ids.indexOf(selected) : -1;
  const index = found >= 0 ? found : 0;
  const prevId = index > 0 ? ids[index - 1] : null;
  const nextId = index < ids.length - 1 ? ids[index + 1] : null;
  return { selectedId: ids[index], index, prevId, nextId, afterDecisionId: nextId ?? prevId };
}

/** `?selected=`の値を読む。記事IDとして扱える文字（英数字・`_`・`-`）だけを受け付ける。 */
export function parseSelectedParam(value: string | string[] | undefined): string | null {
  if (typeof value !== "string") return null;
  return /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null;
}

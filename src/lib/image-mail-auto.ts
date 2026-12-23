// 画像メールの短辺の選択肢と1通の上限、「自動」の探索（#604）。ブラウザAPIにもDBにも依存しない
// 純粋なモジュールにしておき、画面・送信API・`node --test`のすべてから読めるようにする。

export const SHORT_SIDE_MIN = 600;
export const SHORT_SIDE_MAX = 1800;
export const SHORT_SIDE_STEP = 100;
/** 手動の初期値。「自動」が最小でも1通に収まらず、分割するときもこの値を使う。 */
export const DEFAULT_SHORT_SIDE = 1200;

/** 1通に添付するZIPの上限。中継先のAIDEも同じ値で断る。 */
export const MAX_ZIP_SIZE_BYTES = 4 * 1024 * 1024;
/** 「自動」が狙う上限。見積もりと実際のZIPの差で分割されないよう、少し余裕を持たせる。 */
export const AUTO_TARGET_BYTES = MAX_ZIP_SIZE_BYTES - 16 * 1024;

export const SHORT_SIDE_STEPS: readonly number[] = Array.from(
  { length: (SHORT_SIDE_MAX - SHORT_SIDE_MIN) / SHORT_SIDE_STEP + 1 },
  (_, index) => SHORT_SIDE_MIN + index * SHORT_SIDE_STEP,
);

/**
 * 昇順の`candidates`から、`attempt`が成功する（nullでない値を返す）最大のものを二分探索する。
 * 短辺が大きいほど容量が増える前提。どれも成功しなければnull。
 */
export async function findLargestFitting<T>(candidates: readonly number[], attempt: (candidate: number) => Promise<T | null>): Promise<{ value: number; result: T } | null> {
  let low = 0;
  let high = candidates.length - 1;
  let best: { value: number; result: T } | null = null;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const result = await attempt(candidates[middle]);
    if (result === null) {
      high = middle - 1;
    } else {
      best = { value: candidates[middle], result };
      low = middle + 1;
    }
  }
  return best;
}

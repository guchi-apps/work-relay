/**
 * 判定基準の調整案（#508）を、いまの値との差分として見せるための純関数。
 *
 * 画面（クライアント）とテストの両方から使うため、Prisma・DBには触れない。差分ライブラリは
 * 依存を増やさないよう入れず、共通の前後を除いた残りへLCSを当てる素朴な実装にしている。
 * 判定基準は最長4000字だが、実際の書き換えは一部に留まるため、前後を除けば表は小さい。
 */

export type DiffSegment = { type: "equal" | "insert" | "delete"; text: string };

/** LCSの表をこの面積までに抑える（超えたら区切り単位を粗くする）。 */
const MAX_TABLE_CELLS = 1_500_000;

/** 日本語の文章を、句読点・区切り記号・空白の直後で切った語句の並びにする（粗い差分用）。 */
function splitPhrases(text: string): string[] {
  return text.match(/[^、。，．,.／・\s]+[、。，．,.／・\s]*|[、。，．,.／・\s]+/g) ?? [];
}

function pushSegment(segments: DiffSegment[], type: DiffSegment["type"], text: string): void {
  if (text === "") return;
  const last = segments[segments.length - 1];
  if (last && last.type === type) last.text += text;
  else segments.push({ type, text });
}

/** トークン列どうしのLCS差分。表が大きすぎるときはnullを返す。 */
function lcsDiff(a: string[], b: string[]): DiffSegment[] | null {
  const n = a.length;
  const m = b.length;
  if ((n + 1) * (m + 1) > MAX_TABLE_CELLS) return null;
  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const segments: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pushSegment(segments, "equal", a[i]);
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      pushSegment(segments, "delete", a[i]);
      i += 1;
    } else {
      pushSegment(segments, "insert", b[j]);
      j += 1;
    }
  }
  for (; i < n; i += 1) pushSegment(segments, "delete", a[i]);
  for (; j < m; j += 1) pushSegment(segments, "insert", b[j]);
  return segments;
}

/**
 * 変更に挟まれた1文字だけの一致は、読むと細切れになるだけなので変更側へ吸収する
 * （「最大3件」→「最大4件」のような置き換えが、削除と追加の1組で読めるようにする）。
 */
function absorbTinyEquals(segments: DiffSegment[]): DiffSegment[] {
  const result: DiffSegment[] = [];
  let pendingDelete = "";
  let pendingInsert = "";
  const flush = () => {
    pushSegment(result, "delete", pendingDelete);
    pushSegment(result, "insert", pendingInsert);
    pendingDelete = "";
    pendingInsert = "";
  };
  segments.forEach((segment, index) => {
    if (segment.type === "delete") pendingDelete += segment.text;
    else if (segment.type === "insert") pendingInsert += segment.text;
    else {
      const between = (pendingDelete !== "" || pendingInsert !== "") && index < segments.length - 1 && [...segment.text].length <= 1;
      if (between) {
        pendingDelete += segment.text;
        pendingInsert += segment.text;
      } else {
        flush();
        pushSegment(result, "equal", segment.text);
      }
    }
  });
  flush();
  return result;
}

/** 文章の差分。共通の前後を除き、残りを文字単位（大きすぎれば語句単位）で比べる。 */
export function diffText(before: string, after: string): DiffSegment[] {
  if (before === after) return before === "" ? [] : [{ type: "equal", text: before }];
  const a = [...before];
  const b = [...after];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);
  const middle =
    lcsDiff(middleA, middleB) ??
    lcsDiff(splitPhrases(middleA.join("")), splitPhrases(middleB.join(""))) ??
    [{ type: "delete" as const, text: middleA.join("") }, { type: "insert" as const, text: middleB.join("") }];
  const segments: DiffSegment[] = [];
  pushSegment(segments, "equal", a.slice(0, start).join(""));
  for (const segment of middle) pushSegment(segments, segment.type, segment.text);
  pushSegment(segments, "equal", a.slice(endA).join(""));
  return absorbTinyEquals(segments);
}

export type ListDiffItem<T> = { type: "equal" | "insert" | "delete"; item: T };

/**
 * キーワードの並びの差分。`keyOf`が同じものを同じキーワードとみなし、変更なし・削除はいまの順、
 * 追加はその後ろに案の順で並べる。
 */
export function diffList<T>(before: readonly T[], after: readonly T[], keyOf: (item: T) => string): ListDiffItem<T>[] {
  const afterKeys = new Set(after.map(keyOf));
  const beforeKeys = new Set(before.map(keyOf));
  return [
    ...before.map((item) => ({ type: afterKeys.has(keyOf(item)) ? ("equal" as const) : ("delete" as const), item })),
    ...after.filter((item) => !beforeKeys.has(keyOf(item))).map((item) => ({ type: "insert" as const, item })),
  ];
}

export function countListDiff<T>(items: readonly ListDiffItem<T>[]): { insert: number; delete: number; equal: number } {
  return {
    insert: items.filter((entry) => entry.type === "insert").length,
    delete: items.filter((entry) => entry.type === "delete").length,
    equal: items.filter((entry) => entry.type === "equal").length,
  };
}

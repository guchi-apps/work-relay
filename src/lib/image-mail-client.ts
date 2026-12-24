// ブラウザ内で完結する画像圧縮・ZIP化（#64）。元画像・圧縮画像・ZIPはResearch Deskの
// DBやサーバーディスクへ永続保存しない方針のため、ここで作った結果はメモリ上でのみ扱い、
// 呼び出し元がAIDEへの送信リクエストへそのまま載せる。

import { computeResizedSize } from "./image-mail-resize.ts";
import { estimateZipSize, planGroups } from "./image-mail-split.ts";
import { AUTO_TARGET_BYTES, DEFAULT_SHORT_SIDE, MAX_ZIP_SIZE_BYTES, SHORT_SIDE_STEPS, findLargestFitting } from "./image-mail-auto.ts";

// 短辺（縦横のうち短いほう）のpxで縮小する。送信APIのキー名は互換のため`width`のまま据え置く（#340）。
const JPEG_QUALITY = 0.82;

export interface ImageMailZipPart {
  zip: Uint8Array;
  imageCount: number;
}

export interface ImageMailZipResult {
  /** 4MB以下に収まるよう分けたZIP。1通で収まるときは1件。 */
  parts: ImageMailZipPart[];
  /** 縮小の基準にした短辺のpx。「自動」では、実際に出来た写真の短辺の最大値で頭打ちにする。 */
  width: number;
  /** 短辺を自動で選んだか。 */
  auto: boolean;
}

interface Jpeg {
  data: Uint8Array;
  shortSide: number;
}

async function resizeImageToJpeg(file: File, shortSide: number): Promise<Jpeg> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = computeResizedSize(bitmap.width, bitmap.height, shortSide);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("画像の描画コンテキストを取得できませんでした");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new Error(`${file.name}の圧縮に失敗しました`);
    return { data: new Uint8Array(await blob.arrayBuffer()), shortSide: Math.min(width, height) };
  } finally {
    bitmap.close();
  }
}

async function buildZip(entries: Record<string, Uint8Array>): Promise<Uint8Array> {
  const { zip } = await import("fflate");
  return new Promise((resolve, reject) => {
    zip(entries, { level: 6 }, (error, data) => {
      if (error) reject(error);
      else resolve(data);
    });
  });
}

// 全写真を縮小する。`limit`を指定したときは、1通に収まらないと分かった時点で打ち切ってnullを返す。
async function resizeAll(files: File[], shortSide: number): Promise<Jpeg[]>;
async function resizeAll(files: File[], shortSide: number, limit: number): Promise<Jpeg[] | null>;
async function resizeAll(files: File[], shortSide: number, limit?: number): Promise<Jpeg[] | null> {
  const jpegs: Jpeg[] = [];
  for (const file of files) {
    jpegs.push(await resizeImageToJpeg(file, shortSide));
    if (limit !== undefined && estimateZipSize(jpegs.map((jpeg) => jpeg.data.byteLength)) > limit) return null;
  }
  return jpegs;
}

/**
 * 写真を縮小してJPEG化し、撮影順に詰めて4MB以下のZIPに分ける（#332）。
 * `size`が`"auto"`なら、全写真が1通に収まる最大の短辺を選ぶ。最小でも収まらないときは
 * `DEFAULT_SHORT_SIDE`で分割する（#604）。数値を指定したときは、自動で短辺を下げない。
 */
export async function buildImageMailZip(files: File[], size: number | "auto"): Promise<ImageMailZipResult> {
  if (files.length === 0) throw new Error("画像を1枚以上選択してください");
  const auto = size === "auto";
  let width: number;
  let jpegs: Jpeg[];
  if (size === "auto") {
    const found = await findLargestFitting(SHORT_SIDE_STEPS, (side) => resizeAll(files, side, AUTO_TARGET_BYTES));
    jpegs = found ? found.result : await resizeAll(files, DEFAULT_SHORT_SIDE);
    width = Math.min(found?.value ?? DEFAULT_SHORT_SIDE, jpegs.reduce((max, jpeg) => Math.max(max, jpeg.shortSide), 1));
  } else {
    width = size;
    jpegs = await resizeAll(files, size);
  }
  const groups = planGroups(jpegs.map((jpeg) => jpeg.data.byteLength), MAX_ZIP_SIZE_BYTES);

  const parts: ImageMailZipPart[] = [];
  for (const group of groups) {
    const entries = group.map((index) => ({ name: `${String(index + 1).padStart(2, "0")}.jpg`, data: jpegs[index].data }));
    parts.push(...(await buildParts(entries)));
  }
  return { parts, width, auto };
}

// 見積もりが外れて4MBを超えたときは、半分に割って作り直す。
async function buildParts(entries: { name: string; data: Uint8Array }[]): Promise<ImageMailZipPart[]> {
  const zip = await buildZip(Object.fromEntries(entries.map((entry) => [entry.name, entry.data])));
  if (zip.byteLength <= MAX_ZIP_SIZE_BYTES) return [{ zip, imageCount: entries.length }];
  if (entries.length === 1) throw new Error(`${entries[0].name.replace(".jpg", "")}枚目の写真が1枚だけで4MBを超えています。短辺を下げてもう一度お試しください`);
  const half = Math.ceil(entries.length / 2);
  return [...(await buildParts(entries.slice(0, half))), ...(await buildParts(entries.slice(half)))];
}

/**
 * iOSアプリ（WKWebView）の写真選択・標準カメラでの連続撮影（#633）と、送り終えた写真の端末からの削除（#603）。ブラウザ側で使う。
 * アプリは `ios/WorkRelay/PhotoBridge.swift` が `workrelayPhotos` を差し込む。ブラウザ・PWA・
 * 対応前のアプリには無いので、呼び出し側は `hasNativePhotos()` で従来の操作に切り替える。
 */

/** 端末の写真の指し方。`asset`はアプリ内で選んだ写真、`match`は共有から受けた写真（撮影日時と画素数で照合） */
export type PhotoRef =
  | { kind: "asset"; id: string }
  | { kind: "match"; takenAt: number; width: number; height: number }
  | { kind: "unknown" };

export type DeleteResult = {
  state: "deleted" | "cancelled" | "denied" | "failed" | "none";
  deleted: number;
  /** 特定できず、端末に残した枚数 */
  skipped: number;
  /** 写真へのアクセスが「限定」になっている */
  limited: boolean;
};

/**
 * 削除の対象。送信中にアプリを離れても失わないよう、端末（localStorage）に控える。
 * `sent`=送信を確認できた / `unknown`=結果を確認できていない（本人がGmailで確かめてから削除する）
 */
export type PendingDeletion = { jobId: string | null; title: string; refs: PhotoRef[]; status: "sending" | "sent" | "unknown" };

const STORAGE_KEY = "work-relay:image-mail-delete";

type Message =
  | { action: "pick" }
  | { action: "capture" }
  | { action: "read"; token: string }
  | { action: "sharedRefs"; shareId: string }
  | { action: "delete"; refs: PhotoRef[] };

type PhotoToken = { token: string; name: string; ref?: PhotoRef };
type NativePhotos = { files: File[]; refs: (PhotoRef | undefined)[]; failed: number };
/** `denied`=カメラの許可が無い / `unavailable`=カメラが無い・開けない */
type CaptureState = "finished" | "denied" | "unavailable";

type Bridge = { postMessage(message: Message): Promise<unknown> };

function getBridge(): Bridge | null {
  const scope = globalThis as unknown as { webkit?: { messageHandlers?: { workrelayPhotos?: Bridge } } };
  return scope.webkit?.messageHandlers?.workrelayPhotos ?? null;
}

export function hasNativePhotos(): boolean {
  return getBridge() !== null;
}

/** 標準カメラの連続撮影に対応したビルドか。対応前のアプリは`capture`を知らないので、目印で見分ける */
export function hasNativeCamera(): boolean {
  return hasNativePhotos() && (globalThis as { workrelayCameraBurst?: boolean }).workrelayCameraBurst === true;
}

function call<T>(message: Message): Promise<T> {
  const bridge = getBridge();
  if (!bridge) return Promise.reject(new Error("native photos are unavailable"));
  return bridge.postMessage(message) as Promise<T>;
}

/** 標準の写真選択を開く。取りやめたときは空。読めなかった写真は`failed`に数える */
export async function pickNativePhotos(): Promise<NativePhotos> {
  const { photos } = await call<{ photos: PhotoToken[] }>({ action: "pick" });
  return readPhotos(photos);
}

/** 標準のカメラを開き、「キャンセル」で終わるまでに撮った写真を受け取る */
export async function captureNativePhotos(): Promise<NativePhotos & { state: CaptureState }> {
  const { state, photos } = await call<{ state: CaptureState; photos: PhotoToken[] }>({ action: "capture" });
  return { state, ...(await readPhotos(photos)) };
}

async function readPhotos(photos: PhotoToken[]): Promise<NativePhotos> {
  const files: File[] = [];
  const refs: (PhotoRef | undefined)[] = [];
  let failed = 0;
  // まとめて渡すと大きなメッセージになるので、1枚ずつ受け取る
  for (const photo of photos) {
    const { data } = await call<{ data?: string }>({ action: "read", token: photo.token });
    if (!data) {
      failed += 1;
      continue;
    }
    files.push(new File([decodeBase64(data)], photo.name, { type: "image/jpeg" }));
    refs.push(photo.ref);
  }
  return { files, refs, failed };
}

/** 共有から取り込んだ写真の指し方。受け取り番号が合わなければ空 */
export async function nativeSharedRefs(shareId: string): Promise<PhotoRef[]> {
  return (await call<{ refs: PhotoRef[] }>({ action: "sharedRefs", shareId })).refs;
}

/** 削除を試せる写真が1枚でもあるか。`unknown`だけなら許可を求めても何も消せない */
export function hasDeletableRef(refs: PhotoRef[]): boolean {
  return refs.some((ref) => ref.kind !== "unknown");
}

export function deleteNativePhotos(refs: PhotoRef[]): Promise<DeleteResult> {
  return call<DeleteResult>({ action: "delete", refs });
}

export function decodeBase64(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** 削除の結果を画面の文言にする。`done`なら控えを捨ててよい */
export function describeDeleteResult(result: DeleteResult): { done: boolean; message: string } {
  const skipped = result.skipped > 0 ? `${result.skipped}枚は特定できなかったため、端末に残しています。` : "";
  const limitedHint = result.limited ? "端末の設定でworkRelayの写真へのアクセスを「フルアクセス」にすると、削除できる場合があります。" : "";
  switch (result.state) {
    case "deleted":
      return { done: true, message: `${result.deleted}枚を削除しました（「最近削除した項目」から30日間は戻せます）。${skipped}` };
    case "cancelled":
      return { done: false, message: "削除しませんでした。" };
    case "denied":
      return { done: false, message: "写真へのアクセスが許可されていないため、削除できません。端末の設定でworkRelayの写真を「フルアクセス」にしてください。" };
    case "none":
      // 「限定」のアクセスは許可を広げればやり直せるので、控えを残す
      return { done: !result.limited, message: `削除する写真を特定できませんでした。端末には何もしていません。${limitedHint}` };
    default:
      return { done: false, message: "削除できませんでした。もう一度お試しください。" };
  }
}

export function parsePendingDeletion(raw: string | null): PendingDeletion | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingDeletion>;
    if (!Array.isArray(value.refs) || value.refs.length === 0) return null;
    if (value.status !== "sending" && value.status !== "sent" && value.status !== "unknown") return null;
    return { jobId: typeof value.jobId === "string" ? value.jobId : null, title: typeof value.title === "string" ? value.title : "", refs: value.refs, status: value.status };
  } catch {
    return null;
  }
}

export function readPendingDeletion(): PendingDeletion | null {
  try {
    return parsePendingDeletion(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writePendingDeletion(value: PendingDeletion | null) {
  try {
    if (value) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 控えられなくても、画面を開いている間の削除はできる
  }
}

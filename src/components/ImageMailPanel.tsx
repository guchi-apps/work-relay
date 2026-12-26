"use client";

import { Check, Inbox, Camera, ImagePlus, Info, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { formatPartSuffix } from "@/lib/image-mail-split";
import { createThumbnailUrl, readNetworkHint, shouldSkipThumbnails } from "@/lib/image-mail-thumbnail";
import { buildImageMailZip, type ImageMailZipResult } from "@/lib/image-mail-client";
import { DEFAULT_SHORT_SIDE, SHORT_SIDE_MAX, SHORT_SIDE_MIN, SHORT_SIDE_STEP } from "@/lib/image-mail-auto";
import { captureNativePhotos, deleteNativePhotos, describeDeleteResult, hasDeletableRef, hasNativeCamera, hasNativePhotos, nativeSharedRefs, pickNativePhotos, readPendingDeletion, writePendingDeletion, type PendingDeletion, type PhotoRef } from "@/lib/native-photos";

type ShareNotice = { kind: "received"; count: number } | { kind: "error"; message: string };

const SHARE_ERROR_MESSAGES: Record<string, string> = {
  no_files: "共有された内容に写真が含まれていませんでした。",
  too_many_files: "一度に共有できる写真は20枚までです。枚数を減らしてもう一度共有してください。",
  too_large: "共有された写真の合計が10MBを超えていました。枚数を減らしてもう一度共有してください。",
  not_image: "写真以外のファイルは受け取れません。",
};

type Props = {
  /** ショートカット・共有メニューから開いたときの受け取り番号（`?shared=`）。 */
  sharedId: string | null;
  /** 共有の受け口で断ったときの理由（`?shareError=`）。 */
  shareError: string | null;
};
type PartStatus = "waiting" | "sending" | "done" | "failed";
type SendPhase = "idle" | "uploading" | "server" | "legacy";
type JobSnapshot = { id: string; title: string; status: "running" | "done" | "failed"; total: number; doneCount: number; message: string | null; parts: { partIndex: number; status: PartStatus }[] };

const JOB_STORAGE_KEY = "work-relay:image-mail-job";
const JOB_POLL_INTERVAL_MS = 3000;
const JOB_UNKNOWN_MESSAGE = "送信の状態が分かりません（サーバーの再起動か、10分以上前の送信です）。Gmailを確認し、届いていなければもう一度送信してください。同じ内容を再送しても二重送信にはなりません。";

function readStoredJobId(): string | null {
  try {
    return window.localStorage.getItem(JOB_STORAGE_KEY);
  } catch {
    return null;
  }
}
function writeStoredJobId(id: string | null) {
  try {
    if (id) window.localStorage.setItem(JOB_STORAGE_KEY, id);
    else window.localStorage.removeItem(JOB_STORAGE_KEY);
  } catch {
    // 保存できなくても送信は続く
  }
}
type SendResult = { ok: true } | { ok: false; message: string };

interface SelectedImage {
  id: string;
  file: File;
  /** 送信後に端末から削除するための指し方（iOSアプリで選んだ・共有した写真だけ。#603）。 */
  ref?: PhotoRef;
  /** 縮小サムネイルのBlob URL。元画像は表示しない（#349）。 */
  previewUrl: string | null;
  /** pending=作成待ち / loading=作成中 / ready=表示可 / skipped=低速のため省略 / failed=作成失敗 */
  thumb: "pending" | "loading" | "ready" | "skipped" | "failed";
}

const PART_STATUS_LABELS: Record<PartStatus, string> = { waiting: "待機中", sending: "送信中…", done: "送信済み", failed: "失敗" };

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

const noSubscribe = () => () => {};

// 「写真を撮る」は端末標準のカメラを開く。iOSアプリは続けて撮れる（#633）。それ以外は`<input capture>`で
// 1枚ずつ（カメラの無い環境では通常のファイル選択になる）。
export default function ImageMailPanel({ sharedId, shareError }: Props) {
  const [title, setTitle] = useState("");
  const [images, setImages] = useState<SelectedImage[]>([]);
  // 共有メニューから開いたとき、サーバーの一時領域から写真を受け取っている間。
  const [receiving, setReceiving] = useState(Boolean(sharedId));
  // 短辺は「自動」か、手動のスライダーの値（#604）。
  const [sizeMode, setSizeMode] = useState<"auto" | "manual">("auto");
  const [manualSide, setManualSide] = useState(DEFAULT_SHORT_SIDE);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [buildResult, setBuildResult] = useState<ImageMailZipResult | null>(null);
  // 分割した各通の送信状態と、通ごとの重複送信防止キー（#332）。
  const [partKeys, setPartKeys] = useState<string[]>([]);
  const [partStatuses, setPartStatuses] = useState<PartStatus[]>([]);
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<SendResult | null>(null);
  // uploading=ブラウザ→サーバー（画面を閉じると失われる）/ server=サーバーが送信中（閉じてよい）/ legacy=1通ずつ送信（閉じると失われる）
  const [phase, setPhase] = useState<SendPhase>("idle");
  // 画面を開き直したときに、前回のジョブの結果を知らせる（#495）。
  const [jobNotice, setJobNotice] = useState<{ kind: "running" | "done" | "failed" | "unknown"; message: string } | null>(null);
  const mountedRef = useRef(true);
  // iOSアプリだけ: 送り終えた写真の削除（#603）と、標準の写真選択の読み込み中。
  const [deletion, setDeletion] = useState<PendingDeletion | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // iOSアプリの目印はブラウザでしか読めない。サーバーでの描画では「対応なし」として扱う。
  const burstCamera = useSyncExternalStore(noSubscribe, hasNativeCamera, () => false);
  const [pickError, setPickError] = useState<string | null>(null);

  const [shareNotice, setShareNotice] = useState<ShareNotice | null>(shareError ? { kind: "error", message: SHARE_ERROR_MESSAGES[shareError] ?? "共有された写真を受け取れませんでした。" } : null);

  const captureInputRef = useRef<HTMLInputElement>(null);
  const libraryInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  // 「写真を追加」で開く、日本語の選択シート（#602）。iOSアプリでも同じシートから選び方を分ける（#613）。
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (!pickerOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setPickerOpen(false); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [pickerOpen]);

  // サムネイルは1枚ずつ、画面の描画が落ち着いてから作る。ZIP作成・送信ボタンの操作を邪魔しない（#349）。
  const thumbBusyRef = useRef(false);
  const imagesRef = useRef<SelectedImage[]>([]);
  imagesRef.current = images;
  useEffect(() => {
    if (thumbBusyRef.current) return;
    const next = images.find((image) => image.thumb === "pending");
    if (!next) return;
    thumbBusyRef.current = true;
    const run = async () => {
      let url: string | null = null;
      try {
        url = await createThumbnailUrl(next.file);
      } catch {
        url = null;
      }
      thumbBusyRef.current = false;
      setImages((current) => {
        if (!current.some((image) => image.id === next.id)) {
          if (url) URL.revokeObjectURL(url);
          return current;
        }
        return current.map((image) => (image.id === next.id ? { ...image, previewUrl: url, thumb: url ? "ready" : "failed" } : image));
      });
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(() => void run(), { timeout: 1500 });
    else setTimeout(() => void run(), 50);
  }, [images]);

  useEffect(() => {
    return () => {
      for (const image of imagesRef.current) if (image.previewUrl) URL.revokeObjectURL(image.previewUrl);
    };
  }, []);

  // 共有された写真（#144）はサーバーのメモリに一時的に置かれている。受け取ると向こうからは消える。
  // `?shared=`が無くても問い合わせるのは、ログインし直してから開いた場合にも拾うため。
  // 一度受け取ると二度目は204になるので、開発時のStrictModeでエフェクトが2回走っても
  // 問い合わせは1回に限る（中断もしない。1回目の結果を捨てると写真が失われる）。
  const shareFetchedRef = useRef(false);
  useEffect(() => {
    if (shareFetchedRef.current) return;
    shareFetchedRef.current = true;
    const query = sharedId ? `?id=${encodeURIComponent(sharedId)}` : "";
    (async () => {
      try {
        const response = await fetch(`/api/share/inbox${query}`, { cache: "no-store" });
        if (response.status === 204) {
          if (sharedId) setShareNotice({ kind: "error", message: "共有された写真が見つかりませんでした。受け取りから10分以上経ったか、すでに読み込み済みです。もう一度共有してください。" });
          return;
        }
        if (!response.ok) return;
        const form = await response.formData();
        const files = form.getAll("files").filter((value): value is File => value instanceof File);
        const sharedTitle = form.get("title");
        if (files.length === 0) return;
        let refs: PhotoRef[] = [];
        if (sharedId && hasNativePhotos()) refs = await nativeSharedRefs(sharedId).catch(() => []);
        addFiles(files, refs.length === files.length ? refs : []);
        if (typeof sharedTitle === "string" && sharedTitle) setTitle((current) => current || sharedTitle);
        setShareNotice({ kind: "received", count: files.length });
      } catch {
        if (sharedId) setShareNotice({ kind: "error", message: "共有された写真の読み込みに失敗しました。もう一度共有してください。" });
      } finally {
        setReceiving(false);
        // 再読み込みで同じ番号を問い合わせ直さないよう、アドレスバーからクエリを外す。
        if (sharedId || shareError) window.history.replaceState(null, "", window.location.pathname);
      }
    })();
    // 表示時に一度だけ問い合わせる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // アップロード中・1通ずつ送信中は、画面を閉じると送信が失われる。離脱警告を出し、画面のスリープも防ぐ（#495）。
  const unsafeToClose = phase === "uploading" || phase === "legacy";
  useEffect(() => {
    if (!unsafeToClose) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request("screen").then((sentinel) => { lock = sentinel; }).catch(() => {});
    return () => {
      window.removeEventListener("beforeunload", warn);
      void lock?.release().catch(() => {});
    };
  }, [unsafeToClose]);

  // 画面を開き直したとき、前回のジョブが残っていれば状態を追う。
  useEffect(() => {
    const id = readStoredJobId();
    const stored = hasNativePhotos() ? readPendingDeletion() : null;
    // 追うジョブが無いのに「送信中」のままの控えは、結果を確認できなかったものとして扱う。
    if (stored) updateDeletion(stored.status === "sending" && stored.jobId !== id ? { ...stored, status: "unknown" } : stored);
    if (!id) return;
    void followJob(id, null);
    // 表示時に一度だけ確認する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function resetOutcome() {
    setBuildResult(null);
    setBuildError(null);
    setPartKeys([]);
    setPartStatuses([]);
    setSendResult(null);
  }

  function updateDeletion(value: PendingDeletion | null) {
    writePendingDeletion(value);
    setDeletion(value);
  }

  async function runDelete(target: PendingDeletion) {
    setDeleting(true);
    setDeleteNotice(null);
    try {
      const { done, message } = describeDeleteResult(await deleteNativePhotos(target.refs));
      setDeleteNotice(message);
      if (done) updateDeletion(null);
    } catch {
      setDeleteNotice("削除できませんでした。もう一度お試しください。");
    } finally {
      setDeleting(false);
    }
  }

  // 「写真ライブラリから選ぶ」。iOSアプリは標準の写真選択を開く（送信後に削除できる指し方が得られる。#603）
  async function pickFromLibrary() {
    setPickerOpen(false);
    if (!hasNativePhotos()) {
      libraryInputRef.current?.click();
      return;
    }
    setPicking(true);
    setPickError(null);
    try {
      const { files, refs, failed } = await pickNativePhotos();
      addFiles(files, refs);
      if (failed > 0) setPickError(`${failed}枚は読み込めませんでした。`);
    } catch {
      setPickError("写真の読み込みに失敗しました。もう一度お試しください。");
    } finally {
      setPicking(false);
    }
  }

  // 「写真を撮る」。`<input>`はタップの中で同期的に開く必要があるので、分岐の前に待たない
  async function openCamera() {
    setPickerOpen(false);
    if (!hasNativeCamera()) {
      captureInputRef.current?.click();
      return;
    }
    setPicking(true);
    setPickError(null);
    try {
      const { state, files, failed } = await captureNativePhotos();
      addFiles(files);
      if (state === "denied") setPickError("カメラの使用が許可されていません。端末の設定でworkRelayのカメラをオンにしてください。");
      else if (state === "unavailable") setPickError("カメラを開けませんでした。");
      else if (failed > 0) setPickError(`${failed}枚は読み込めませんでした。`);
    } catch {
      setPickError("撮影した写真の読み込みに失敗しました。もう一度お試しください。");
    } finally {
      setPicking(false);
    }
  }

  function addFiles(fileList: FileList | File[] | null, refs: (PhotoRef | undefined)[] = []) {
    if (!fileList || fileList.length === 0) return [];
    const skip = shouldSkipThumbnails(readNetworkHint());
    const added: SelectedImage[] = Array.from(fileList).map((file, index) => ({ id: crypto.randomUUID(), file, ref: refs[index], previewUrl: null, thumb: skip ? "skipped" : "pending" }));
    setImages((current) => [...current, ...added]);
    resetOutcome();
    return added;
  }

  function removeImage(id: string) {
    setImages((current) => {
      const target = current.find((image) => image.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return current.filter((image) => image.id !== id);
    });
    resetOutcome();
  }

  // 送信完了後に、次の写真を送れるよう入力をまとめて消す（#370）。短辺の設定は残す。
  function resetAll() {
    for (const image of imagesRef.current) if (image.previewUrl) URL.revokeObjectURL(image.previewUrl);
    setImages([]);
    setTitle("");
    setShareNotice(null);
    setPickError(null);
    setDeleteNotice(null);
    updateDeletion(null);
    resetOutcome();
  }

  function changeSizeMode(mode: "auto" | "manual") {
    setSizeMode(mode);
    resetOutcome();
  }

  function changeManualSide(side: number) {
    setManualSide(Math.min(SHORT_SIDE_MAX, Math.max(SHORT_SIDE_MIN, side)));
    resetOutcome();
  }

  async function handleBuild() {
    setBuilding(true);
    setBuildError(null);
    try {
      const result = await buildImageMailZip(images.map((image) => image.file), sizeMode === "auto" ? "auto" : manualSide);
      setBuildResult(result);
      setPartKeys(result.parts.map(() => crypto.randomUUID()));
      setPartStatuses(result.parts.map(() => "waiting"));
      setSendResult(null);
    } catch (error) {
      setBuildResult(null);
      setBuildError(error instanceof Error ? error.message : "ZIPの作成に失敗しました");
    } finally {
      setBuilding(false);
    }
  }

  function setPartStatus(index: number, status: PartStatus) {
    setPartStatuses((current) => current.map((value, i) => (i === index ? status : value)));
  }

  // ジョブの状態を終わるまで追う。画面内の送信なら`pending`（このジョブに載せた通番）で通ごとの表示を更新する。
  // 戻り値は終了状態。404（再起動などで消えた）はnull。
  async function followJob(id: string, pending: number[] | null): Promise<JobSnapshot | null> {
    if (!pending) setJobNotice({ kind: "running", message: "前回の写真を送信中です…" });
    while (mountedRef.current) {
      let snapshot: JobSnapshot | null = null;
      try {
        const response = await fetch(`/api/image-mail/jobs/${encodeURIComponent(id)}`, { cache: "no-store" });
        if (response.status === 404) {
          writeStoredJobId(null);
          if (!pending) {
            setJobNotice({ kind: "unknown", message: JOB_UNKNOWN_MESSAGE });
            settleDeletion(id, "unknown");
          }
          return null;
        }
        if (response.ok) snapshot = (await response.json()) as JobSnapshot;
      } catch {
        // 一時的な通信失敗は次の周期で再確認する
      }
      if (snapshot) {
        if (pending) for (const part of snapshot.parts) setPartStatus(part.partIndex - 1, part.status);
        if (snapshot.status !== "running") {
          writeStoredJobId(null);
          if (!pending) {
            settleDeletion(id, snapshot.status);
            setJobNotice(snapshot.status === "done"
              ? { kind: "done", message: `「${snapshot.title}」の送信が完了しました。Gmailで受信を確認してください。` }
              : { kind: "failed", message: `「${snapshot.title}」の送信に失敗しました。${snapshot.message ?? ""}もう一度写真を選んで送信してください。` });
          }
          return snapshot;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, JOB_POLL_INTERVAL_MS));
    }
    return null;
  }

  // 開き直した画面で前回のジョブの結果が分かったとき。削除は自動で始めず、ボタンを出すだけにする。
  function settleDeletion(jobId: string, result: "done" | "failed" | "unknown") {
    const stored = readPendingDeletion();
    if (!stored || stored.jobId !== jobId) return;
    updateDeletion(result === "failed" ? null : { ...stored, status: result === "done" ? "sent" : "unknown" });
  }

  function buildPartForm(index: number, part: { zip: Uint8Array; imageCount: number }, total: number, width: number): FormData {
    const form = new FormData();
    form.set("title", title.trim());
    form.set("imageCount", String(part.imageCount));
    form.set("width", String(width));
    form.set("idempotencyKey", partKeys[index]);
    form.set("partIndex", String(index + 1));
    form.set("partTotal", String(total));
    form.set("zip", new Blob([new Uint8Array(part.zip)], { type: "application/zip" }), "images.zip");
    return form;
  }

  // ジョブに載らない大きさのときの従来の送り方。送信済みでない最初の通から順に送り、失敗したらそこで止める。
  async function sendSequentially(result: ImageMailZipResult): Promise<boolean> {
    setPhase("legacy");
    const total = result.parts.length;
    for (const [index, part] of result.parts.entries()) {
      if (partStatuses[index] === "done") continue;
      setPartStatus(index, "sending");
      let failure: string | null = null;
      try {
        const response = await fetch("/api/image-mail/send", { method: "POST", body: buildPartForm(index, part, total, result.width) });
        if (!response.ok) {
          const body: unknown = await response.json().catch(() => null);
          failure = body && typeof body === "object" && "message" in body && typeof body.message === "string" ? body.message : "送信に失敗しました";
        }
      } catch {
        failure = "通信に失敗しました。しばらくしてから再試行してください";
      }
      if (failure) {
        setPartStatus(index, "failed");
        setSendResult({ ok: false, message: total > 1 ? `${index + 1}/${total}通目の送信に失敗しました。${failure}` : failure });
        return false;
      }
      setPartStatus(index, "done");
    }
    setSendResult({ ok: true });
    return true;
  }

  // 送信済みでない通を、まとめてサーバーの送信ジョブへ渡す（#495）。渡し終われば画面を閉じても送信は続き、
  // 結果はPush通知で届く。ジョブに載らない（大きい・混み合っている）ときだけ従来の1通ずつ送信にする。
  async function handleSend() {
    if (!buildResult) return;
    setSending(true);
    setSendResult(null);
    setJobNotice(null);
    setDeleteNotice(null);
    updateDeletion(null);
    // 写真を増減するとZIPを作り直すので、ここにある写真が送る内容と一致する。
    const refs = hasNativePhotos() ? images.flatMap((image) => (image.ref ? [image.ref] : [])) : [];
    // 手がかりが1枚も無ければ、削除のための許可を求めない（#613）
    const target: PendingDeletion | null = hasDeletableRef(refs) ? { jobId: null, title: title.trim(), refs, status: "sending" } : null;
    // 送信を確認できたら、続けてiOSの削除確認を出す。
    const deleteSent = () => {
      if (!target) return;
      const sent: PendingDeletion = { ...target, status: "sent" };
      updateDeletion(sent);
      // 削除確認の操作を待つ間、送信ボタンを「送信中」のままにしない。
      void runDelete(sent);
    };
    const total = buildResult.parts.length;
    try {
      const pending = buildResult.parts.map((_, index) => index).filter((index) => partStatuses[index] !== "done");
      const form = new FormData();
      form.set("title", title.trim());
      form.set("width", String(buildResult.width));
      form.set("partTotal", String(total));
      form.set("parts", JSON.stringify(pending.map((index) => ({ partIndex: index + 1, imageCount: buildResult.parts[index].imageCount, idempotencyKey: partKeys[index] }))));
      for (const index of pending) form.append("zip", new Blob([new Uint8Array(buildResult.parts[index].zip)], { type: "application/zip" }), "images.zip");

      setPhase("uploading");
      let jobId: string | null = null;
      let fallback = false;
      let failure: string | null = null;
      try {
        const response = await fetch("/api/image-mail/jobs", { method: "POST", body: form });
        if (response.status === 413 || response.status === 429) {
          fallback = true;
        } else if (!response.ok) {
          const body: unknown = await response.json().catch(() => null);
          failure = body && typeof body === "object" && "message" in body && typeof body.message === "string" ? body.message : "送信に失敗しました";
        } else {
          const body = (await response.json()) as { id?: string };
          jobId = body.id ?? null;
        }
      } catch {
        failure = "通信に失敗しました。しばらくしてから再試行してください";
      }

      if (fallback) {
        if (await sendSequentially(buildResult)) deleteSent();
        return;
      }
      if (failure || !jobId) {
        setSendResult({ ok: false, message: failure ?? "送信に失敗しました" });
        return;
      }

      writeStoredJobId(jobId);
      if (target) {
        target.jobId = jobId;
        // 送信中は画面に出さず、控えるだけ。
        writePendingDeletion(target);
      }
      setPhase("server");
      for (const index of pending) setPartStatus(index, "waiting");
      const finished = await followJob(jobId, pending);
      if (!mountedRef.current) return;
      if (!finished) {
        setSendResult({ ok: false, message: JOB_UNKNOWN_MESSAGE });
        if (target) updateDeletion({ ...target, status: "unknown" });
      } else if (finished.status === "done") {
        setSendResult({ ok: true });
        deleteSent();
      } else {
        writePendingDeletion(null);
        setSendResult({ ok: false, message: finished.message ?? "送信に失敗しました" });
      }
    } finally {
      if (mountedRef.current) {
        setSending(false);
        setPhase("idle");
      }
    }
  }

  const partCount = buildResult?.parts.length ?? 0;
  const totalBytes = buildResult?.parts.reduce((total, part) => total + part.zip.byteLength, 0) ?? 0;
  const sizeLocked = building || sending;
  const doneCount = partStatuses.filter((status) => status === "done").length;
  const allSent = partCount > 0 && doneCount === partCount;
  const nextPart = partStatuses.findIndex((status) => status !== "done") + 1;
  // サムネイル作成中はボタンを塞がない（#349）。塞ぐのは共有写真の受け取り中だけ。
  const loadingPhotos = receiving || picking;
  const canBuild = !building && !loadingPhotos && images.length > 0 && title.trim().length > 0;
  const canSend = !sending && buildResult !== null && !allSent;

  const sendLabel = sending
    ? partCount > 1 ? `${Math.max(nextPart, 1)}/${partCount}を送信中…` : "送信中…"
    : partCount > 1 ? (doneCount > 0 ? `${nextPart}/${partCount}から送信を再開する` : `${partCount}通に分けて社用メールに送る`) : "社用メールに送る";

  // 送信が終わった画面では結果の下に、開き直した画面では上に出す。
  const deletionPanel = (deleteNotice || (deletion && deletion.status !== "sending")) && (
    <div className="share-received" role="status">
      <span className="share-received-mark" aria-hidden="true">{deleting ? <i className="spin" /> : <Trash2 className="ic" aria-hidden="true" />}</span>
      <div>
        {deletion && deletion.status !== "sending" && (
          <p>{deletion.status === "sent" ? `「${deletion.title}」で送った写真を、この端末から削除できます。` : `「${deletion.title}」の送信結果を確認できませんでした。Gmailで届いていれば削除できます。`}</p>
        )}
        {deleteNotice && <small>{deleteNotice}</small>}
        {deletion && deletion.status !== "sending" && (
          <div className="imgmail-add">
            <button type="button" className="cta" disabled={deleting} onClick={() => void runDelete(deletion)}>端末の写真を削除</button>
            <button type="button" className="cta ghost" disabled={deleting} onClick={() => { updateDeletion(null); setDeleteNotice(null); }}>削除しない</button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
    {!sendResult && deletionPanel}
    {shareNotice && (
      shareNotice.kind === "received" ? (
        <div className="share-received" role="status">
          <span className="share-received-mark" aria-hidden="true"><Inbox className="ic" aria-hidden="true" /></span>
          <div>
            <p>共有から写真を{shareNotice.count}枚受け取りました</p>
            <small>受け取った写真はサーバーの一時領域から消しました</small>
          </div>
        </div>
      ) : (
        <div className="share-received error" role="alert">
          <span className="share-received-mark" aria-hidden="true">!</span>
          <div><p>{shareNotice.message}</p></div>
        </div>
      )
    )}
    {jobNotice && (
      <div className={`share-received${jobNotice.kind === "failed" || jobNotice.kind === "unknown" ? " error" : ""}`} role={jobNotice.kind === "running" ? "status" : "alert"}>
        <span className="share-received-mark" aria-hidden="true">{jobNotice.kind === "done" ? <Check className="ic" aria-hidden="true" /> : jobNotice.kind === "running" ? <i className="spin" /> : "!"}</span>
        <div><p>{jobNotice.message}</p></div>
      </div>
    )}
    <div className="imgmail-card">
      <div className="imgmail-block">
        <div className="imgmail-block-head"><h2>写真タイトル</h2></div>
        <input
          className="imgmail-title-input"
          type="text"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            resetOutcome();
          }}
          placeholder="例）週末の記録"
          maxLength={200}
        />
      </div>

      <div className="imgmail-block">
        <div className="imgmail-block-head"><h2>写真</h2><span>{images.length}枚選択中</span></div>
        <div className="imgmail-add">
          <button type="button" className="cta" disabled={loadingPhotos} onClick={() => void openCamera()}><Camera className="ic" aria-hidden="true" />写真を撮る</button>
          <button type="button" className="cta ghost" disabled={loadingPhotos} onClick={() => setPickerOpen(true)}>
            {loadingPhotos ? <><i className="spin" aria-hidden="true" />読み込み中…</> : <><ImagePlus className="ic" aria-hidden="true" />写真を追加</>}
          </button>
        </div>
        <p className="helper">{burstCamera ? "撮影後「写真を使用」を押すと、続けて次を撮れます。「キャンセル」で終わると、撮った写真を追加します。" : "「写真を撮る」は1枚ずつ追加します。スマホ・タブレットではカメラが開き、パソコンではファイルを選びます。"}</p>
        {loadingPhotos && (
          <div className="imgmail-loading" role="status" aria-live="polite">
            <i className="spin" aria-hidden="true" />
            {receiving ? "共有された写真を受け取っています…" : "写真を読み込んでいます…"}
          </div>
        )}
        {pickError && <p className="helper" style={{ color: "var(--warn)" }} role="alert">{pickError}</p>}
        <input ref={captureInputRef} type="file" accept="image/*" capture="environment" hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        {/* 「写真ライブラリから選ぶ」（ブラウザ）。HEICは並べない（並べるとiOS SafariがJPEGへ変換せず渡すことがある） */}
        <input ref={libraryInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        <input ref={filesInputRef} type="file" accept="image/*" multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        {pickerOpen && (
          <div className="imgmail-sheet-backdrop" onClick={() => setPickerOpen(false)}>
            <div className="imgmail-sheet" role="dialog" aria-modal="true" aria-label="写真を追加する方法" onClick={(event) => event.stopPropagation()}>
              <p className="imgmail-sheet-cap">写真を追加する方法</p>
              <button type="button" className="imgmail-sheet-option" autoFocus onClick={() => void pickFromLibrary()}>写真ライブラリから選ぶ<small>写真アプリから複数選択できます</small></button>
              <button type="button" className="imgmail-sheet-option" onClick={() => void openCamera()}>写真を撮る<small>{burstCamera ? "標準のカメラで続けて撮影して追加" : "1枚ずつ追加（パソコンではファイル選択）"}</small></button>
              <button type="button" className="imgmail-sheet-option" onClick={() => { setPickerOpen(false); filesInputRef.current?.click(); }}>ファイルから選ぶ<small>ファイルアプリや保存先のフォルダから</small></button>
              <button type="button" className="imgmail-sheet-cancel" onClick={() => setPickerOpen(false)}>キャンセル</button>
            </div>
          </div>
        )}
        {images.length > 0 && (
          <>
            <div className="imgmail-thumbs">
              {images.map((image) => (
                <div
                  key={image.id}
                  className={`thumb ${image.thumb === "pending" || image.thumb === "loading" ? "loading" : ""}`}
                  style={image.previewUrl ? { backgroundImage: `url(${image.previewUrl})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
                >
                  {(image.thumb === "skipped" || image.thumb === "failed") && (
                    <button type="button" className="thumb-load" disabled={image.thumb === "failed"} onClick={() => setImages((current) => current.map((item) => (item.id === image.id ? { ...item, thumb: "pending" } : item)))}>
                      <span>{image.file.name}</span>
                      {image.thumb === "skipped" && <small>タップで表示</small>}
                    </button>
                  )}
                  <button type="button" aria-label={`${image.file.name}を削除`} onClick={() => removeImage(image.id)}>×</button>
                </div>
              ))}
            </div>
            {images.some((image) => image.thumb === "skipped") && <p className="helper">通信が遅いため、一部のプレビューを省略しました。送信には影響しません。</p>}
          </>
        )}
      </div>

      <div className="imgmail-block">
        <div className="imgmail-block-head"><h2>短辺</h2><span>縦横のうち短いほうの長さ。1通は4MBまで</span></div>
        <div className="segmented">
          <button type="button" className={sizeMode === "auto" ? "active" : ""} aria-pressed={sizeMode === "auto"} disabled={sizeLocked} onClick={() => changeSizeMode("auto")}>自動</button>
          <button type="button" className={sizeMode === "manual" ? "active" : ""} aria-pressed={sizeMode === "manual"} disabled={sizeLocked} onClick={() => changeSizeMode("manual")}>手動</button>
        </div>
        {sizeMode === "auto" ? (
          <p className="helper">1通（4MB）に収まる最大サイズを、ZIP作成時に自動で選びます。</p>
        ) : (
          <div className="imgmail-size">
            <output>{manualSide}<small>px</small></output>
            <div className="imgmail-size-row">
              <button type="button" aria-label={`${SHORT_SIDE_STEP}px小さく`} disabled={sizeLocked || manualSide <= SHORT_SIDE_MIN} onClick={() => changeManualSide(manualSide - SHORT_SIDE_STEP)}>−</button>
              <input type="range" aria-label="短辺" aria-valuetext={`${manualSide}px`} min={SHORT_SIDE_MIN} max={SHORT_SIDE_MAX} step={SHORT_SIDE_STEP} value={manualSide} disabled={sizeLocked} onChange={(event) => changeManualSide(Number(event.target.value))} />
              <button type="button" aria-label={`${SHORT_SIDE_STEP}px大きく`} disabled={sizeLocked || manualSide >= SHORT_SIDE_MAX} onClick={() => changeManualSide(manualSide + SHORT_SIDE_STEP)}>＋</button>
            </div>
            <div className="imgmail-size-ticks" aria-hidden="true"><span>{SHORT_SIDE_MIN}</span><span>{DEFAULT_SHORT_SIDE}</span><span>{SHORT_SIDE_MAX}</span></div>
          </div>
        )}
      </div>

      <button type="button" className="cta full big" disabled={!canBuild} onClick={handleBuild}>{building ? "作成中…" : "ZIPを作成する"}</button>

      {buildError && <p className="helper" style={{ color: "var(--warn)" }}>{buildError}</p>}

      {buildResult && (
        <div className="result-card">
          <div className="result-grid">
            <div><small>画像数</small><p>{images.length}枚</p></div>
            <div><small>短辺</small><p>{buildResult.width}px{buildResult.auto ? "（自動）" : ""}</p></div>
            <div><small>通数</small><p>{partCount}通</p></div>
            <div><small>合計サイズ</small><p>{formatBytes(totalBytes)}</p></div>
          </div>
          {partCount > 1 && <div className="result-note"><Info className="ic" aria-hidden="true" />合計が4MBを超えるため、{partCount}通に分けました。1通ずつ順に送信します。</div>}
          {partCount > 1 && (
            <div className="parts">
              {buildResult.parts.map((part, index) => (
                <div key={index} className="part">
                  <b>{index + 1}/{partCount}</b>
                  <span className="row-items"><span>{part.imageCount}枚</span><span>{formatBytes(part.zip.byteLength)}</span></span>
                  <span className={`badge ${partStatuses[index] ?? "waiting"}`}>{PART_STATUS_LABELS[partStatuses[index] ?? "waiting"]}</span>
                </div>
              ))}
            </div>
          )}
          <div className="subject-row"><span className="subject-fixed">[画像]</span><span className="subject-title">{title.trim() || "（タイトル未入力）"}{formatPartSuffix(Math.max(nextPart, 1), partCount)}</span></div>
          <p className="dest-note">宛先・BCCは設定済みの社用アドレス固定です（画面から変更はできません）。</p>
        </div>
      )}

      <button type="button" className="cta full big" disabled={!canSend} onClick={handleSend}>{phase === "uploading" ? "アップロード中…（画面を閉じないでください）" : sendLabel}</button>
      {phase === "server" && <p className="helper" role="status">アップロードが済みました。画面を閉じても送信は続きます（結果は通知でお知らせします）。</p>}
      {phase === "legacy" && <p className="helper" role="status">送信内容が大きいため1通ずつ送っています。完了するまで画面を閉じないでください。</p>}

      {sendResult && (
        sendResult.ok ? (
          <>
            <div className="success-banner">
              <div className="dot"><Check className="ic" aria-hidden="true" /></div>
              <div>
                <p>{partCount > 1 ? `${partCount}通すべて送信しました。` : "送信しました。"}Gmailで受信を確認してください。</p>
              </div>
            </div>
            <button type="button" className="cta ghost full" onClick={resetAll}>次の写真を送る（入力をクリア）</button>
          </>
        ) : (
          <div className="success-banner error">
            <div className="dot">!</div>
            <div><p>{sendResult.message}</p></div>
          </div>
        )
      )}

      {sendResult && deletionPanel}

      <p className="helper">4MBを超える場合は、4MB以下のZIPに分けて複数のメールで送ります。</p>
    </div>
    </>
  );
}

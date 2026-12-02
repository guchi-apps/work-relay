/**
 * 写真送信ジョブ（#495）。ブラウザは全通分のZIPをここへ一度渡すだけで、AIDEへの送信は
 * サーバーが続ける。画面を閉じても送り切り、結果はPush通知と状態取得で伝える。
 *
 * ZIPは**このプロセスのメモリにだけ**置く（DB・ディスクへは書かない。#64の方針）。完了・失敗した
 * 時点でZIPは解放し、状態だけを`IMAGE_MAIL_JOB_TTL_MS`のあいだ残す。再起動でジョブは消える。
 * 停止要求を受けたら`drain()`で送り切るのを待つが、待てる時間を超えた強制終了は救えない（#500）。
 * 消えたとき画面は404を「状態不明」として扱い、同じidempotencyKeyで再送できる。
 * 本番はPM2のforkモード1プロセスなので、登録したプロセスと状態を読むプロセスが同じになる。
 *
 * 本番のNodeはヒープ128MB・320MBで再起動のため、置ける量は`share-inbox.ts`と同じ流儀で絞る。
 * Prismaをimportしないため`node --test`から直接読める（送信・通知は呼び出し側から差し込む）。
 */

/** 1件のジョブに載せるZIPの合計。3MB×4通。 */
export const IMAGE_MAIL_JOB_MAX_TOTAL_BYTES = 12 * 1024 * 1024;
/** 1回のリクエスト本文の上限。ZIPの合計に、multipartの余白とメタデータを足した値。 */
export const IMAGE_MAIL_JOB_MAX_REQUEST_BYTES = IMAGE_MAIL_JOB_MAX_TOTAL_BYTES + 1024 * 1024;
/** 同時に送信中にできるジョブ数。 */
export const IMAGE_MAIL_JOB_MAX_RUNNING = 2;
/** 完了・失敗したジョブの状態を残す時間。 */
export const IMAGE_MAIL_JOB_TTL_MS = 10 * 60 * 1000;
/** 停止要求を受けてから、送信中のジョブを待つ上限。PM2の`kill_timeout`より短くする。 */
export const IMAGE_MAIL_SHUTDOWN_WAIT_MS = 25_000;
/** 状態だけのジョブを置いておく最大件数。 */
const MAX_FINISHED_JOBS = 20;

export type JobPartStatus = "waiting" | "sending" | "done" | "failed";
export type JobStatus = "running" | "done" | "failed";

export interface JobPartInput {
  /** 元のZIP通番（1始まり）。 */
  partIndex: number;
  imageCount: number;
  idempotencyKey: string;
  zip: Uint8Array;
}

export interface JobPartSendInput {
  title: string;
  width: number;
  partIndex: number;
  partTotal: number;
  imageCount: number;
  idempotencyKey: string;
  zip: Uint8Array;
}

export type PartSendResult = { ok: true } | { ok: false; message: string };

export interface JobSnapshot {
  id: string;
  title: string;
  status: JobStatus;
  total: number;
  doneCount: number;
  message: string | null;
  parts: { partIndex: number; status: JobPartStatus }[];
}

interface JobEntry {
  snapshot: JobSnapshot;
  /** 完了・失敗でnullにして解放する。 */
  parts: JobPartInput[] | null;
  width: number;
  partTotal: number;
  finishedAt: number | null;
}

export interface JobStoreDeps {
  sendPart: (input: JobPartSendInput) => Promise<PartSendResult>;
  /** 完了・失敗の通知。例外は握りつぶす側で処理する（ここでは待たない）。 */
  notify: (snapshot: JobSnapshot) => Promise<void> | void;
  now?: () => number;
  newId?: () => string;
}

export type CreateJobResult = { ok: true; id: string } | { ok: false; reason: "busy" | "too_large" | "invalid" };

export interface JobStore {
  create(input: { title: string; width: number; partTotal: number; parts: JobPartInput[] }): CreateJobResult;
  get(id: string): JobSnapshot | null;
  /** テスト用: 実行中の送信がすべて終わるまで待つ。 */
  idle(): Promise<void>;
  /**
   * 再起動・停止の前に呼ぶ（#500）。以後の`create`は`busy`で断り（画面は1通ずつ送る経路へ戻る）、
   * 実行中のジョブが終わる（完了通知まで含む）か`timeoutMs`が過ぎるまで待つ。
   * 戻り値は待ちきれずに残った実行中ジョブの数（0なら全部送り切った）。
   */
  drain(timeoutMs: number): Promise<number>;
}

export function isJobRequestTooLarge(contentLength: string | null | undefined): boolean {
  const trimmed = (contentLength ?? "").trim();
  if (!/^\d+$/.test(trimmed)) return false;
  return Number(trimmed) > IMAGE_MAIL_JOB_MAX_REQUEST_BYTES;
}

export function createJobStore(deps: JobStoreDeps): JobStore {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const jobs = new Map<string, JobEntry>();
  const running = new Set<Promise<void>>();
  let draining = false;

  function purge() {
    const current = now();
    const finished: [string, JobEntry][] = [];
    for (const [id, entry] of jobs) {
      if (entry.finishedAt === null) continue;
      if (current - entry.finishedAt > IMAGE_MAIL_JOB_TTL_MS) jobs.delete(id);
      else finished.push([id, entry]);
    }
    finished.sort((a, b) => (a[1].finishedAt ?? 0) - (b[1].finishedAt ?? 0));
    while (finished.length > MAX_FINISHED_JOBS) {
      const [id] = finished.shift()!;
      jobs.delete(id);
    }
  }

  async function run(entry: JobEntry) {
    const parts = entry.parts ?? [];
    const { snapshot } = entry;
    for (const [i, part] of parts.entries()) {
      snapshot.parts[i].status = "sending";
      let result: PartSendResult;
      try {
        result = await deps.sendPart({
          title: snapshot.title,
          width: entry.width,
          partIndex: part.partIndex,
          partTotal: entry.partTotal,
          imageCount: part.imageCount,
          idempotencyKey: part.idempotencyKey,
          zip: part.zip,
        });
      } catch {
        result = { ok: false, message: "送信に失敗しました" };
      }
      if (!result.ok) {
        snapshot.parts[i].status = "failed";
        snapshot.status = "failed";
        snapshot.message = entry.partTotal > 1 ? `${part.partIndex}/${entry.partTotal}通目の送信に失敗しました。${result.message}` : result.message;
        break;
      }
      snapshot.parts[i].status = "done";
      snapshot.doneCount += 1;
    }
    if (snapshot.status === "running") snapshot.status = "done";
    entry.parts = null;
    entry.finishedAt = now();
    try {
      await deps.notify({ ...snapshot, parts: snapshot.parts.map((p) => ({ ...p })) });
    } catch {
      // 通知の失敗でジョブの結果は変えない
    }
  }

  return {
    create({ title, width, partTotal, parts }) {
      purge();
      if (draining) return { ok: false, reason: "busy" };
      if (parts.length === 0 || partTotal < parts.length) return { ok: false, reason: "invalid" };
      const total = parts.reduce((sum, part) => sum + part.zip.byteLength, 0);
      if (total > IMAGE_MAIL_JOB_MAX_TOTAL_BYTES) return { ok: false, reason: "too_large" };
      let active = 0;
      for (const entry of jobs.values()) if (entry.finishedAt === null) active += 1;
      if (active >= IMAGE_MAIL_JOB_MAX_RUNNING) return { ok: false, reason: "busy" };

      const id = newId();
      const entry: JobEntry = {
        snapshot: {
          id,
          title,
          status: "running",
          total: parts.length,
          doneCount: 0,
          message: null,
          parts: parts.map((part) => ({ partIndex: part.partIndex, status: "waiting" as JobPartStatus })),
        },
        parts,
        width,
        partTotal,
        finishedAt: null,
      };
      jobs.set(id, entry);
      const task = run(entry).finally(() => running.delete(task));
      running.add(task);
      return { ok: true, id };
    },
    get(id) {
      purge();
      const entry = jobs.get(id);
      if (!entry) return null;
      return { ...entry.snapshot, parts: entry.snapshot.parts.map((p) => ({ ...p })) };
    },
    async idle() {
      while (running.size > 0) await Promise.all([...running]);
    },
    async drain(timeoutMs) {
      draining = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      });
      try {
        await Promise.race([this.idle(), timeout]);
      } finally {
        clearTimeout(timer);
      }
      return running.size;
    },
  };
}

import type { CollectionPolicyProposal } from "@prisma/client";

import { prisma } from "@/lib/db";
import { tokenColumns, type TokenUsage } from "@/lib/ai-usage";
import { canAcceptReport, classifyFailure, isDuplicateJobError, leaseExpiresAtForSlot, truncateFailureMessage, type FailureSignal } from "@/lib/analysis-job-rules";
import { findBusiness, getBusinesses } from "@/lib/businesses";
import { getCollectionSearchPolicy } from "@/lib/collection-search-settings";
import {
  buildPolicyProposalPrompt,
  buildPolicyProposalSchema,
  buildSearchQueryPrompt,
  buildSearchQuerySchema,
  parsePolicyProposalPayload,
  parseSearchQueryPayload,
  POLICY_PROPOSAL_TIMEOUT_SECONDS,
  POLICY_TEXT_LIMIT,
} from "@/lib/collection-policy-proposal-prompt";

/**
 * 判定基準の「調整案」（#508）と、判定基準からRSSの検索語を作り直すジョブ（#551）。
 *
 * **利用者が触るのは判定基準だけ**（#551）。判定基準を変える経路は次の3つで、どれも登録した時点で
 * 検索語の作り直し（`QUERY_REFRESH`）を積む。
 *
 * - 手入力で保存する（`saveManualPolicy()`）
 * - 「AIに調整を依頼」の案（`USER_REQUEST`）を差分で確かめて登録し直す
 * - 日次収集が不採用記事から作った修正案（`AUTO_REVIEW`）を登録し直す。日次収集は判定基準を直接は上書きしない
 *
 * 調整案は記事解析・収集と同じ常駐ポーラー（`scripts/codex-analysis-worker.mjs`）が作る。人が結果を
 * 待っているため、claimでは記事解析より先に取る。案は`READY`で止め、画面で差分を確かめて
 * 「登録し直す」まで現在値は変えない。検索語の作り直しは画面に出さず、完了したら自動で反映する。
 */

const INSTRUCTION_LIMIT = 1000;
const QUERY_REFRESH_INSTRUCTION = "判定基準からRSSの検索語を作り直す";
const AUTO_REVIEW_INSTRUCTION = "不採用にした記事をもとに、日次収集のAIが判定基準を見直しました。";

/** 画面に出す調整案の種類（検索語の作り直しは画面に出さない）。 */
export type PolicyProposalKindValue = "USER_REQUEST" | "AUTO_REVIEW";

/** 画面へ返す調整案。`basePolicy`はAIが案を作った時点の判定基準、`proposedPolicy`は案（どちらも作成前はnull）。 */
export type PolicyProposalView = {
  id: string;
  business: string;
  kind: PolicyProposalKindValue;
  status: CollectionPolicyProposal["status"];
  instruction: string;
  explanation: string | null;
  failureMessage: string | null;
  basePolicy: string | null;
  proposedPolicy: string | null;
  queuedAt: string;
  finishedAt: string | null;
};

export type CurrentPolicy = { policy: string; updatedAt: Date };

/** 検索語の作り直しは区分のキーと別の鍵で積み、調整案の作成中と互いに塞がないようにする。 */
export function queryRefreshActiveKey(business: string): string {
  return `${business}:queries`;
}

/** 画面向けの取得から外す条件（検索語の作り直しは利用者に見せない）。 */
const VISIBLE_KINDS = { kind: { in: ["USER_REQUEST", "AUTO_REVIEW"] as PolicyProposalKindValue[] } };

export function toPolicyProposalView(row: CollectionPolicyProposal): PolicyProposalView {
  return {
    id: row.id,
    business: row.business,
    kind: row.kind === "AUTO_REVIEW" ? "AUTO_REVIEW" : "USER_REQUEST",
    status: row.status,
    instruction: row.instruction,
    explanation: row.explanation,
    failureMessage: row.failureMessage,
    basePolicy: row.basePolicy,
    proposedPolicy: row.proposedPolicy,
    queuedAt: row.queuedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

async function loadCurrentPolicy(business: string): Promise<CurrentPolicy> {
  const policy = await getCollectionSearchPolicy(business);
  return { policy: policy.policy, updatedAt: policy.updatedAt };
}

// --- 検索語の作り直し -------------------------------------------------------------------

export type EnsureQueryRefreshResult = "up_to_date" | "queued" | "already_queued";

/**
 * いまの判定基準から作った検索語が反映済みでなければ、作り直しを積む。
 *
 * 「最後に反映した作り直しの元の判定基準（`basePolicy`）が、いまの判定基準と同じか」だけで判断する。
 * 判定基準を登録したとき・日次収集の開始時に呼ぶので、積めなかった・失敗した・作成中に判定基準が
 * 変わったといった取りこぼしも、次に呼ばれたときに積み直される（#551の移行直後の初回もこれで積まれる）。
 */
export async function ensureQueryRefresh(business: string): Promise<EnsureQueryRefreshResult> {
  const current = await getCollectionSearchPolicy(business);
  const last = await prisma.collectionPolicyProposal.findFirst({ where: { business, kind: "QUERY_REFRESH", status: "APPLIED" }, orderBy: { finishedAt: "desc" }, select: { basePolicy: true } });
  if (last?.basePolicy === current.policy) return "up_to_date";
  try {
    await prisma.collectionPolicyProposal.create({ data: { kind: "QUERY_REFRESH", business, activeKey: queryRefreshActiveKey(business), instruction: QUERY_REFRESH_INSTRUCTION } });
    return "queued";
  } catch (error) {
    // 作成中のものがあれば、それが完了したときに判定基準を確かめ直す（`reportPolicyProposalResult`）。
    if (isDuplicateJobError(error)) return "already_queued";
    throw error;
  }
}

/** 全区分ぶん`ensureQueryRefresh()`を呼ぶ（日次収集の開始時）。1区分の失敗で残りを止めない。 */
export async function ensureAllQueryRefreshes(): Promise<void> {
  for (const def of await getBusinesses()) {
    try {
      await ensureQueryRefresh(def.key);
    } catch (error) {
      console.error(`検索語の作り直しを積めませんでした（${def.key}）`, error);
    }
  }
}

/** 判定基準を登録した直後に検索語の作り直しを積む。積めなくても登録は成功のまま返す（日次収集の開始時に積み直す）。 */
async function refreshQueriesAfterSave(business: string): Promise<void> {
  try {
    await ensureQueryRefresh(business);
  } catch (error) {
    console.error(`検索語の作り直しを積めませんでした（${business}）`, error);
  }
}

// --- 手入力（画面向け） -------------------------------------------------------------------

export type SaveManualPolicyResult = { ok: true; current: CurrentPolicy } | { ok: false; reason: "invalid_policy" };

/**
 * 判定基準を手入力の内容で保存する（#551）。保存したら検索語の作り直しを積む。
 * 保存前の判定基準をもとにした確認待ちの案は、もう登録できない（`stale`になる）ので破棄扱いにする。
 * 残すと登録ボタンが出たままになり、新しい日次収集の修正案も積まれない（#558）。
 */
export async function saveManualPolicy(business: string, policy: string, now = new Date()): Promise<SaveManualPolicyResult> {
  const text = policy.trim().slice(0, POLICY_TEXT_LIMIT);
  if (!text) return { ok: false, reason: "invalid_policy" };
  await prisma.$transaction([
    prisma.collectionSearchPolicy.upsert({ where: { business }, create: { business, policy: text }, update: { policy: text, pendingInstruction: null } }),
    prisma.collectionPolicyProposal.updateMany({ where: { business, status: "READY", NOT: { basePolicy: text }, ...VISIBLE_KINDS }, data: { status: "DISCARDED", resolvedAt: now } }),
  ]);
  await refreshQueriesAfterSave(business);
  return { ok: true, current: await loadCurrentPolicy(business) };
}

// --- 依頼（画面向け） --------------------------------------------------------------------

export type RequestProposalResult = { ok: true; proposal: PolicyProposalView } | { ok: false; reason: "invalid_instruction" | "already_running" };

/**
 * 調整案を依頼する。区分ごとに作成中は1本だけ（`activeKey`のUNIQUE制約で絞る）。
 * 未処理のまま残っている前の案（`READY`。日次収集の修正案を含む）は、新しい依頼で置き換わるので破棄扱いにする。
 */
export async function requestPolicyProposal(business: string, instruction: string, now = new Date()): Promise<RequestProposalResult> {
  const text = instruction.trim().slice(0, INSTRUCTION_LIMIT);
  if (!text) return { ok: false, reason: "invalid_instruction" };
  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.collectionPolicyProposal.create({ data: { kind: "USER_REQUEST", business, activeKey: business, instruction: text } });
      await tx.collectionPolicyProposal.updateMany({ where: { business, status: "READY", ...VISIBLE_KINDS }, data: { status: "DISCARDED", resolvedAt: now } });
      return created;
    });
    return { ok: true, proposal: toPolicyProposalView(row) };
  } catch (error) {
    if (isDuplicateJobError(error)) return { ok: false, reason: "already_running" };
    throw error;
  }
}

/** 区分ごとの最新の調整案（画面の初期表示・作成中の問い合わせ用）。 */
export async function getLatestPolicyProposal(business: string): Promise<PolicyProposalView | null> {
  const row = await prisma.collectionPolicyProposal.findFirst({ where: { business, ...VISIBLE_KINDS }, orderBy: { queuedAt: "desc" } });
  return row ? toPolicyProposalView(row) : null;
}

/** 画面の初期表示に出す、作成中・確認待ちの調整案（区分のキー → 案）。 */
export async function getOpenPolicyProposals(): Promise<Record<string, PolicyProposalView>> {
  const rows = await prisma.collectionPolicyProposal.findMany({ where: { status: { in: ["QUEUED", "RUNNING", "READY"] }, ...VISIBLE_KINDS }, orderBy: { queuedAt: "asc" } });
  return Object.fromEntries(rows.map((row) => [row.business, toPolicyProposalView(row)]));
}

// --- 日次収集の修正案（#551） ------------------------------------------------------------

export type AutoReviewResult = "created" | "skipped";

/**
 * 日次収集のAIが返した次回の判定基準（`nextPolicies`）を、確認待ちの修正案として積む。判定基準は上書きしない。
 *
 * 次のどれかに当たるときは作らない。
 * - 収集の開始後に判定基準が保存された（古い基準から作った案で、新しい基準を戻してしまうため）
 * - いまの判定基準と同じ文面
 * - 作成中・確認待ちの調整案がある（利用者の依頼や確認待ちの案を押し流さない）
 * - 前回の修正案より後に、不採用にした記事が増えていない（破棄した翌日に似た案を出し続けない）
 */
export async function createAutoReviewProposal(business: string, proposedPolicy: string, explanation: string | null, collectionStartedAt: Date, now = new Date()): Promise<AutoReviewResult> {
  const proposed = proposedPolicy.trim().slice(0, POLICY_TEXT_LIMIT);
  const current = await getCollectionSearchPolicy(business);
  if (!proposed || current.updatedAt > collectionStartedAt || proposed === current.policy) return "skipped";
  const open = await prisma.collectionPolicyProposal.count({ where: { business, status: { in: ["QUEUED", "RUNNING", "READY"] }, ...VISIBLE_KINDS } });
  if (open > 0) return "skipped";
  const lastAuto = await prisma.collectionPolicyProposal.findFirst({ where: { business, kind: "AUTO_REVIEW" }, orderBy: { queuedAt: "desc" }, select: { queuedAt: true } });
  const newlyRejected = await prisma.industryInformation.count({
    where: { business, weeklyCandidate: false, reviewedAt: lastAuto ? { gt: lastAuto.queuedAt } : { not: null } },
  });
  if (newlyRejected === 0) return "skipped";
  await prisma.collectionPolicyProposal.create({
    data: { kind: "AUTO_REVIEW", business, status: "READY", instruction: AUTO_REVIEW_INSTRUCTION, queuedAt: now, startedAt: now, finishedAt: now, basePolicy: current.policy, proposedPolicy: proposed, explanation: explanation?.trim() || null },
  });
  return "created";
}

// --- 登録し直す・破棄（画面向け） ---------------------------------------------------------

export type ResolveProposalResult =
  | { ok: true; proposal: PolicyProposalView; current: CurrentPolicy | null }
  | { ok: false; reason: "not_found" | "not_ready" | "stale" };

/**
 * 調整案のとおりに判定基準を登録し直し、検索語の作り直しを積む。案を作った時点の判定基準（`basePolicy`）と
 * いまの値が違えば拒否する（手入力・別の案の登録で、前提が変わっているため）。
 */
export async function applyPolicyProposal(id: string, now = new Date()): Promise<ResolveProposalResult> {
  const row = await prisma.collectionPolicyProposal.findUnique({ where: { id } });
  if (!row || row.kind === "QUERY_REFRESH") return { ok: false, reason: "not_found" };
  if (row.status !== "READY" || row.basePolicy === null || row.proposedPolicy === null) return { ok: false, reason: "not_ready" };
  const proposedPolicy = row.proposedPolicy;

  const current = await loadCurrentPolicy(row.business);
  if (current.policy !== row.basePolicy) return { ok: false, reason: "stale" };

  const applied = await prisma.$transaction(async (tx) => {
    // 状態の更新を先に行い、同じ案を2回押しても1回しか登録しない。
    const claimed = await tx.collectionPolicyProposal.updateMany({ where: { id, status: "READY" }, data: { status: "APPLIED", resolvedAt: now } });
    if (claimed.count === 0) return false;
    await tx.collectionSearchPolicy.upsert({
      where: { business: row.business },
      create: { business: row.business, policy: proposedPolicy },
      update: { policy: proposedPolicy, pendingInstruction: null },
    });
    return true;
  });
  if (!applied) return { ok: false, reason: "not_ready" };
  await refreshQueriesAfterSave(row.business);
  const updated = await prisma.collectionPolicyProposal.findUniqueOrThrow({ where: { id } });
  return { ok: true, proposal: toPolicyProposalView(updated), current: await loadCurrentPolicy(row.business) };
}

export async function discardPolicyProposal(id: string, now = new Date()): Promise<ResolveProposalResult> {
  const result = await prisma.collectionPolicyProposal.updateMany({ where: { id, status: "READY", ...VISIBLE_KINDS }, data: { status: "DISCARDED", resolvedAt: now } });
  const row = await prisma.collectionPolicyProposal.findUnique({ where: { id } });
  if (!row || row.kind === "QUERY_REFRESH") return { ok: false, reason: "not_found" };
  if (result.count === 0) return { ok: false, reason: "not_ready" };
  return { ok: true, proposal: toPolicyProposalView(row), current: null };
}

// --- ジョブの取得（ポーラー向け）-------------------------------------------------------

export type ClaimedPolicyProposalJob = { jobId: string; label: string; prompt: string; outputSchema: Record<string, unknown>; leaseExpiresAt: string; timeoutSeconds: number };

/** 期限切れのRUNNINGをQUEUEDへ戻す（ポーラーが落ちた・VPSが再起動した場合）。 */
export async function releaseExpiredPolicyProposalLeases(now: Date): Promise<void> {
  await prisma.collectionPolicyProposal.updateMany({
    where: { status: "RUNNING", leaseExpiresAt: { lt: now } },
    data: { status: "QUEUED", startedAt: null, leaseExpiresAt: null, workerHost: null },
  });
}

/**
 * QUEUEDの調整案・検索語の作り直しジョブを取り、プロンプトと出力スキーマを付けて返す。取った時点の
 * 判定基準を`basePolicy`へ写し、プロンプトにも同じ値を渡す（画面の差分・反映時の確認と、AIが見た値を一致させるため）。
 * 人が画面で待っている調整案を、検索語の作り直しより先に取る。
 */
export async function claimPolicyProposalJobs(host: string, take: number, now = new Date(), slotOffset = 0): Promise<ClaimedPolicyProposalJob[]> {
  if (take <= 0) return [];
  const candidates = await prisma.collectionPolicyProposal.findMany({ where: { status: "QUEUED" }, orderBy: [{ kind: "asc" }, { queuedAt: "asc" }], take, select: { id: true, kind: true, business: true, instruction: true } });
  const claimed: ClaimedPolicyProposalJob[] = [];
  const businesses = await getBusinesses();

  for (const candidate of candidates) {
    const def = findBusiness(businesses, candidate.business);
    if (!def) continue;
    const leaseExpiresAt = leaseExpiresAtForSlot(now, slotOffset + claimed.length);
    const policy = await getCollectionSearchPolicy(candidate.business);
    const isQueryRefresh = candidate.kind === "QUERY_REFRESH";
    const updated = await prisma.collectionPolicyProposal.updateMany({
      where: { id: candidate.id, status: "QUEUED" },
      data: { status: "RUNNING", startedAt: now, leaseExpiresAt, workerHost: host, basePolicy: policy.policy, ...(isQueryRefresh ? { baseFeeds: def.feeds } : {}) },
    });
    if (updated.count === 0) continue;
    const job = { jobId: candidate.id, leaseExpiresAt: leaseExpiresAt.toISOString(), timeoutSeconds: POLICY_PROPOSAL_TIMEOUT_SECONDS };
    if (isQueryRefresh) {
      claimed.push({ ...job, label: `${def.label}の検索語の作り直し`, prompt: buildSearchQueryPrompt({ label: def.label, scope: def.scope, policy: policy.policy, feeds: def.feeds }), outputSchema: buildSearchQuerySchema() });
      continue;
    }
    const rejected = await prisma.industryInformation.findMany({
      where: { business: def.key, reviewedAt: { not: null }, weeklyCandidate: false },
      orderBy: { reviewedAt: "desc" },
      take: 10,
      select: { title: true, reviewNote: true },
    });
    claimed.push({
      ...job,
      label: `${def.label}の判定基準の調整案`,
      prompt: buildPolicyProposalPrompt({
        label: def.label,
        scope: def.scope,
        policy: policy.policy,
        instruction: candidate.instruction,
        rejectedArticles: rejected.map((item) => ({ title: item.title, reason: item.reviewNote })),
      }),
      outputSchema: buildPolicyProposalSchema(),
    });
  }
  return claimed;
}

// --- 結果の返却（ポーラー向け） ---------------------------------------------------------

export type ReportPolicyProposalInput =
  | { jobId: string; host: string; status: "completed"; result: unknown; model: string | null; codexAuthMode: string | null; durationMs: number | null; usage?: TokenUsage | null }
  | ({ jobId: string; host: string; status: "failed"; codexAuthMode: string | null; durationMs: number | null } & Omit<FailureSignal, "codexAuthMode">);

export type ReportPolicyProposalResult = { ok: true; status: "READY" | "APPLIED" | "DISCARDED" | "FAILED" } | { ok: false; reason: "not_found" | "not_running" };

/** このIDが調整案・検索語の作り直しのジョブかどうか（報告の振り分け用）。 */
export async function isPolicyProposalJob(jobId: string): Promise<boolean> {
  return (await prisma.collectionPolicyProposal.count({ where: { id: jobId } })) > 0;
}

export async function reportPolicyProposalResult(input: ReportPolicyProposalInput, now = new Date()): Promise<ReportPolicyProposalResult> {
  const job = await prisma.collectionPolicyProposal.findUnique({ where: { id: input.jobId }, select: { id: true, kind: true, business: true, status: true, workerHost: true, basePolicy: true } });
  if (!job) return { ok: false, reason: "not_found" };
  // `canAcceptReport`は記事解析のジョブ状態の型で受けるため、RUNNINGかどうかだけを渡す。
  if (!canAcceptReport(job.status === "RUNNING" ? "RUNNING" : "COMPLETED", job.workerHost, input.host)) return { ok: false, reason: "not_running" };
  const finished = { finishedAt: now, activeKey: null, leaseExpiresAt: null, codexAuthMode: input.codexAuthMode, durationMs: input.durationMs };

  if (input.status === "failed") {
    // 検索語の作り直しが失敗したときは、いまの検索語を使い続け、次の日次収集の開始時に積み直す。
    const classification = classifyFailure({ exitCode: input.exitCode, stderrTail: input.stderrTail, codexAuthMode: input.codexAuthMode, timedOut: input.timedOut });
    await prisma.collectionPolicyProposal.update({ where: { id: job.id }, data: { ...finished, status: "FAILED", failureKind: classification.failureKind, failureMessage: classification.message } });
    await prisma.analysisWorker.updateMany({ where: { host: input.host }, data: { lastSeenAt: now, lastError: classification.message } });
    return { ok: true, status: "FAILED" };
  }

  const failInvalid = async (message: string) => {
    await prisma.collectionPolicyProposal.update({
      where: { id: job.id },
      data: { ...finished, status: "FAILED", failureKind: "INVALID_OUTPUT", failureMessage: truncateFailureMessage(message), model: input.model, ...tokenColumns(input.usage) },
    });
    return { ok: true, status: "FAILED" } as const;
  };

  if (job.kind === "QUERY_REFRESH") {
    const parsed = parseSearchQueryPayload(input.result);
    if (!parsed.ok) return failInvalid(`検索語を読み取れませんでした: ${parsed.error}`);
    // 作成中に判定基準が変わっていたら、古い基準から作った検索語は反映せず、いまの基準で作り直す。
    const applied = await prisma.$transaction(async (tx) => {
      const current = await tx.collectionSearchPolicy.findUnique({ where: { business: job.business }, select: { policy: true } });
      const upToDate = current !== null && current.policy === job.basePolicy;
      // 旧・除外キーワードは判定基準の文章へ移してあるので、検索語を初めて作り直した時点で空にする（#551）。
      if (upToDate) await tx.industryBusiness.update({ where: { key: job.business }, data: { feeds: parsed.feeds, excludeKeywords: [] } });
      await tx.collectionPolicyProposal.update({
        where: { id: job.id },
        data: { ...finished, status: upToDate ? "APPLIED" : "DISCARDED", resolvedAt: now, failureKind: null, failureMessage: null, proposedFeeds: parsed.feeds, model: input.model, ...tokenColumns(input.usage) },
      });
      return upToDate;
    });
    if (!applied) await refreshQueriesAfterSave(job.business);
    await prisma.analysisWorker.updateMany({ where: { host: input.host }, data: { lastSeenAt: now, lastError: null } });
    return { ok: true, status: applied ? "APPLIED" : "DISCARDED" };
  }

  const parsed = parsePolicyProposalPayload(input.result);
  if (!parsed.ok) return failInvalid(`調整案を読み取れませんでした: ${parsed.error}`);

  // 作成中に判定基準が保存されていたら、その案は登録できないので確認待ちにせず破棄扱いにする（#558）。
  // 基準の確認と案の更新は1つのトランザクションにまとめ、基準の行をロックして読む。
  // 別々にすると、その間に保存された基準に対して古い基準の案がREADYのまま残る。
  await getCollectionSearchPolicy(job.business); // 行が無ければ既定値で作っておく（ロックする行を確実に在るようにする）
  const status = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ policy: string }[]>`SELECT policy FROM collection_search_policy WHERE business = ${job.business} FOR UPDATE`;
    const next = rows[0] !== undefined && rows[0].policy === job.basePolicy ? ("READY" as const) : ("DISCARDED" as const);
    await tx.collectionPolicyProposal.update({
      where: { id: job.id },
      data: {
        ...finished,
        status: next,
        resolvedAt: next === "DISCARDED" ? now : null,
        failureKind: null,
        failureMessage: null,
        proposedPolicy: parsed.policy,
        explanation: parsed.explanation || null,
        model: input.model,
        ...tokenColumns(input.usage),
      },
    });
    return next;
  });
  await prisma.analysisWorker.updateMany({ where: { host: input.host }, data: { lastSeenAt: now, lastError: null } });
  return { ok: true, status };
}

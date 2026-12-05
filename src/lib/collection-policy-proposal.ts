import type { CollectionPolicyProposal } from "@prisma/client";

import { prisma } from "@/lib/db";
import { tokenColumns, type TokenUsage } from "@/lib/ai-usage";
import { canAcceptReport, classifyFailure, isDuplicateJobError, leaseExpiresAtForSlot, truncateFailureMessage, type FailureSignal } from "@/lib/analysis-job-rules";
import { findBusiness, getBusinesses, normalizeExcludeKeywords, normalizeFeeds, sameFeeds, sameWords, type BusinessFeed } from "@/lib/businesses";
import { getCollectionSearchPolicy } from "@/lib/collection-search-settings";
import { buildPolicyProposalPrompt, buildPolicyProposalSchema, parsePolicyProposalPayload, POLICY_PROPOSAL_TIMEOUT_SECONDS } from "@/lib/collection-policy-proposal-prompt";

/**
 * 判定基準・登録キーワード・除外キーワードの「調整案」（#508）。
 *
 * これまでの「AIに調整を依頼」は指示を保存するだけで、次回の自動収集のときにAIが判定基準を
 * 黙って上書きしていた。いまは依頼のたびにこのジョブを積み、記事解析・収集と同じ常駐ポーラー
 * （`scripts/codex-analysis-worker.mjs`）が案を作る。人が結果を待っているため、claimでは
 * 記事解析より先に取る。案は`READY`で止め、画面で差分を確かめて「登録し直す」まで現在値は変えない。
 */

const INSTRUCTION_LIMIT = 1000;

export type PolicySnapshot = { policy: string; feeds: BusinessFeed[]; excludeKeywords: string[] };

/** 画面へ返す調整案。`base`はAIが案を作った時点の現在値、`proposed`は案（どちらも作成前はnull）。 */
export type PolicyProposalView = {
  id: string;
  business: string;
  status: CollectionPolicyProposal["status"];
  instruction: string;
  explanation: string | null;
  failureMessage: string | null;
  base: PolicySnapshot | null;
  proposed: PolicySnapshot | null;
  queuedAt: string;
  finishedAt: string | null;
};

function snapshot(policy: string | null, feeds: unknown, excludeKeywords: unknown): PolicySnapshot | null {
  return policy === null ? null : { policy, feeds: normalizeFeeds(feeds), excludeKeywords: normalizeExcludeKeywords(excludeKeywords) };
}

export function toPolicyProposalView(row: CollectionPolicyProposal): PolicyProposalView {
  return {
    id: row.id,
    business: row.business,
    status: row.status,
    instruction: row.instruction,
    explanation: row.explanation,
    failureMessage: row.failureMessage,
    base: snapshot(row.basePolicy, row.baseFeeds, row.baseExcludeKeywords),
    proposed: snapshot(row.proposedPolicy, row.proposedFeeds, row.proposedExcludeKeywords),
    queuedAt: row.queuedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

/** いまの判定基準・登録キーワード・除外キーワード。 */
export async function loadCurrentPolicy(business: string): Promise<(PolicySnapshot & { updatedAt: Date }) | null> {
  const def = findBusiness(await getBusinesses(), business);
  if (!def) return null;
  const policy = await getCollectionSearchPolicy(business);
  return { policy: policy.policy, feeds: def.feeds, excludeKeywords: def.excludeKeywords, updatedAt: policy.updatedAt };
}

// --- 依頼（画面向け） --------------------------------------------------------------------

export type RequestProposalResult = { ok: true; proposal: PolicyProposalView } | { ok: false; reason: "invalid_instruction" | "already_running" };

/**
 * 調整案を依頼する。区分ごとに作成中は1本だけ（`activeKey`のUNIQUE制約で絞る）。
 * 未処理のまま残っている前の案（`READY`）は、新しい依頼で置き換わるので破棄扱いにする。
 */
export async function requestPolicyProposal(business: string, instruction: string, now = new Date()): Promise<RequestProposalResult> {
  const text = instruction.trim().slice(0, INSTRUCTION_LIMIT);
  if (!text) return { ok: false, reason: "invalid_instruction" };
  try {
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.collectionPolicyProposal.create({ data: { business, activeKey: business, instruction: text } });
      await tx.collectionPolicyProposal.updateMany({ where: { business, status: "READY" }, data: { status: "DISCARDED", resolvedAt: now } });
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
  const row = await prisma.collectionPolicyProposal.findFirst({ where: { business }, orderBy: { queuedAt: "desc" } });
  return row ? toPolicyProposalView(row) : null;
}

/** 画面の初期表示に出す、作成中・確認待ちの調整案（区分のキー → 案）。 */
export async function getOpenPolicyProposals(): Promise<Record<string, PolicyProposalView>> {
  const rows = await prisma.collectionPolicyProposal.findMany({ where: { status: { in: ["QUEUED", "RUNNING", "READY"] } }, orderBy: { queuedAt: "asc" } });
  return Object.fromEntries(rows.map((row) => [row.business, toPolicyProposalView(row)]));
}

// --- 登録し直す・破棄（画面向け） ---------------------------------------------------------

export type ResolveProposalResult =
  | { ok: true; proposal: PolicyProposalView; current: (PolicySnapshot & { updatedAt: Date }) | null }
  | { ok: false; reason: "not_found" | "not_ready" | "stale" };

/**
 * 調整案のとおりに登録し直す。案を作った時点の値（`base*`）といまの値が違えば拒否する
 * （日次収集の自動見直し・除外キーワードの手編集・別の案の登録で、前提が変わっているため）。
 */
export async function applyPolicyProposal(id: string, now = new Date()): Promise<ResolveProposalResult> {
  const row = await prisma.collectionPolicyProposal.findUnique({ where: { id } });
  if (!row) return { ok: false, reason: "not_found" };
  const base = snapshot(row.basePolicy, row.baseFeeds, row.baseExcludeKeywords);
  const proposed = snapshot(row.proposedPolicy, row.proposedFeeds, row.proposedExcludeKeywords);
  if (row.status !== "READY" || !base || !proposed) return { ok: false, reason: "not_ready" };

  const current = await loadCurrentPolicy(row.business);
  if (!current) return { ok: false, reason: "not_found" };
  if (current.policy !== base.policy || !sameFeeds(normalizeFeeds(current.feeds), base.feeds) || !sameWords(current.excludeKeywords, base.excludeKeywords)) {
    return { ok: false, reason: "stale" };
  }

  const applied = await prisma.$transaction(async (tx) => {
    // 状態の更新を先に行い、同じ案を2回押しても1回しか登録しない。
    const claimed = await tx.collectionPolicyProposal.updateMany({ where: { id, status: "READY" }, data: { status: "APPLIED", resolvedAt: now } });
    if (claimed.count === 0) return false;
    await tx.collectionSearchPolicy.upsert({
      where: { business: row.business },
      create: { business: row.business, policy: proposed.policy },
      update: { policy: proposed.policy, pendingInstruction: null },
    });
    await tx.industryBusiness.update({ where: { key: row.business }, data: { feeds: proposed.feeds, excludeKeywords: proposed.excludeKeywords } });
    return true;
  });
  if (!applied) return { ok: false, reason: "not_ready" };
  const updated = await prisma.collectionPolicyProposal.findUniqueOrThrow({ where: { id } });
  return { ok: true, proposal: toPolicyProposalView(updated), current: await loadCurrentPolicy(row.business) };
}

export async function discardPolicyProposal(id: string, now = new Date()): Promise<ResolveProposalResult> {
  const result = await prisma.collectionPolicyProposal.updateMany({ where: { id, status: "READY" }, data: { status: "DISCARDED", resolvedAt: now } });
  const row = await prisma.collectionPolicyProposal.findUnique({ where: { id } });
  if (!row) return { ok: false, reason: "not_found" };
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
 * QUEUEDの調整案ジョブを取り、プロンプトと出力スキーマを付けて返す。取った時点の現在値を
 * `base*`へ写し、プロンプトにも同じ値を渡す（画面の差分と、AIが見た値を一致させるため）。
 */
export async function claimPolicyProposalJobs(host: string, take: number, now = new Date(), slotOffset = 0): Promise<ClaimedPolicyProposalJob[]> {
  if (take <= 0) return [];
  const candidates = await prisma.collectionPolicyProposal.findMany({ where: { status: "QUEUED" }, orderBy: { queuedAt: "asc" }, take, select: { id: true, business: true, instruction: true } });
  const claimed: ClaimedPolicyProposalJob[] = [];
  const businesses = await getBusinesses();

  for (const candidate of candidates) {
    const def = findBusiness(businesses, candidate.business);
    if (!def) continue;
    const leaseExpiresAt = leaseExpiresAtForSlot(now, slotOffset + claimed.length);
    const policy = await getCollectionSearchPolicy(candidate.business);
    const updated = await prisma.collectionPolicyProposal.updateMany({
      where: { id: candidate.id, status: "QUEUED" },
      data: { status: "RUNNING", startedAt: now, leaseExpiresAt, workerHost: host, basePolicy: policy.policy, baseFeeds: def.feeds, baseExcludeKeywords: def.excludeKeywords },
    });
    if (updated.count === 0) continue;
    const rejected = await prisma.industryInformation.findMany({
      where: { business: def.key, reviewedAt: { not: null }, weeklyCandidate: false },
      orderBy: { reviewedAt: "desc" },
      take: 10,
      select: { title: true, reviewNote: true },
    });
    claimed.push({
      jobId: candidate.id,
      label: `${def.label}の判定基準の調整案`,
      prompt: buildPolicyProposalPrompt({
        label: def.label,
        scope: def.scope,
        policy: policy.policy,
        feeds: def.feeds,
        excludeKeywords: def.excludeKeywords,
        instruction: candidate.instruction,
        rejectedArticles: rejected.map((item) => ({ title: item.title, reason: item.reviewNote })),
      }),
      outputSchema: buildPolicyProposalSchema(),
      leaseExpiresAt: leaseExpiresAt.toISOString(),
      timeoutSeconds: POLICY_PROPOSAL_TIMEOUT_SECONDS,
    });
  }
  return claimed;
}

// --- 結果の返却（ポーラー向け） ---------------------------------------------------------

export type ReportPolicyProposalInput =
  | { jobId: string; host: string; status: "completed"; result: unknown; model: string | null; codexAuthMode: string | null; durationMs: number | null; usage?: TokenUsage | null }
  | ({ jobId: string; host: string; status: "failed"; codexAuthMode: string | null; durationMs: number | null } & Omit<FailureSignal, "codexAuthMode">);

export type ReportPolicyProposalResult = { ok: true; status: "READY" | "FAILED" } | { ok: false; reason: "not_found" | "not_running" };

/** このIDが調整案ジョブかどうか（報告の振り分け用）。 */
export async function isPolicyProposalJob(jobId: string): Promise<boolean> {
  return (await prisma.collectionPolicyProposal.count({ where: { id: jobId } })) > 0;
}

export async function reportPolicyProposalResult(input: ReportPolicyProposalInput, now = new Date()): Promise<ReportPolicyProposalResult> {
  const job = await prisma.collectionPolicyProposal.findUnique({ where: { id: input.jobId }, select: { id: true, status: true, workerHost: true } });
  if (!job) return { ok: false, reason: "not_found" };
  // `canAcceptReport`は記事解析のジョブ状態の型で受けるため、RUNNINGかどうかだけを渡す。
  if (!canAcceptReport(job.status === "RUNNING" ? "RUNNING" : "COMPLETED", job.workerHost, input.host)) return { ok: false, reason: "not_running" };
  const finished = { finishedAt: now, activeKey: null, leaseExpiresAt: null, codexAuthMode: input.codexAuthMode, durationMs: input.durationMs };

  if (input.status === "failed") {
    const classification = classifyFailure({ exitCode: input.exitCode, stderrTail: input.stderrTail, codexAuthMode: input.codexAuthMode, timedOut: input.timedOut });
    await prisma.collectionPolicyProposal.update({ where: { id: job.id }, data: { ...finished, status: "FAILED", failureKind: classification.failureKind, failureMessage: classification.message } });
    await prisma.analysisWorker.updateMany({ where: { host: input.host }, data: { lastSeenAt: now, lastError: classification.message } });
    return { ok: true, status: "FAILED" };
  }

  const parsed = parsePolicyProposalPayload(input.result);
  if (!parsed.ok) {
    await prisma.collectionPolicyProposal.update({
      where: { id: job.id },
      data: { ...finished, status: "FAILED", failureKind: "INVALID_OUTPUT", failureMessage: truncateFailureMessage(`調整案を読み取れませんでした: ${parsed.error}`), model: input.model, ...tokenColumns(input.usage) },
    });
    return { ok: true, status: "FAILED" };
  }

  await prisma.collectionPolicyProposal.update({
    where: { id: job.id },
    data: {
      ...finished,
      status: "READY",
      failureKind: null,
      failureMessage: null,
      proposedPolicy: parsed.policy,
      proposedFeeds: parsed.feeds,
      proposedExcludeKeywords: parsed.excludeKeywords,
      explanation: parsed.explanation || null,
      model: input.model,
      ...tokenColumns(input.usage),
    },
  });
  await prisma.analysisWorker.updateMany({ where: { host: input.host }, data: { lastSeenAt: now, lastError: null } });
  return { ok: true, status: "READY" };
}

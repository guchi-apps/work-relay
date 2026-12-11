"use client";

import { useEffect, useState } from "react";

import type { PolicyProposalView } from "@/lib/collection-policy-proposal";
import { diffText } from "@/lib/text-diff";

export type BusinessPolicyProps = {
  business: string;
  label: string;
  policy: string;
  updatedAt: string;
  /** 区分の対象範囲（`industry_business.scope`）。画面からは変えられないが収集・解析に効くので見せる。 */
  scope: string;
  /** #551より前の除外キーワード。検索語の初回の作り直しが反映されるまで機械的な除外に効く。 */
  excludeKeywords: string[];
  /** 作成中・確認待ちの調整案（#508）と、日次収集の修正案（#551）。無ければnull。 */
  proposal: PolicyProposalView | null;
};

type Notice = { text: string; error?: boolean } | null;

/** 作成中の調整案を読み直す間隔。ポーラーの取得間隔（60秒）より十分短くする。 */
const POLL_INTERVAL_MS = 5000;
/** 判定基準の長さの上限（サーバー側の`POLICY_TEXT_LIMIT`と同じ）。 */
const POLICY_MAX_LENGTH = 4000;

const formatDateTime = (value: string) => new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const isPending = (proposal: PolicyProposalView | null) => proposal?.status === "QUEUED" || proposal?.status === "RUNNING";

/** 調整案と、案を作った時点の判定基準との差分。 */
function ProposalDiff({ proposal, busy, onApply, onDiscard }: { proposal: PolicyProposalView; busy: boolean; onApply: () => void; onDiscard: () => void }) {
  if (proposal.basePolicy === null || proposal.proposedPolicy === null) return null;
  const segments = diffText(proposal.basePolicy, proposal.proposedPolicy);
  const changed = segments.some((segment) => segment.type !== "equal");
  const auto = proposal.kind === "AUTO_REVIEW";

  return (
    <section className="policy-proposal" aria-label={auto ? "AIの修正案" : "AIの調整案"}>
      <div className="policy-proposal-head"><strong>{auto ? "AIの修正案（不採用にした記事から・未登録）" : "AIの調整案（未登録）"}</strong>{proposal.finishedAt && <span>{formatDateTime(proposal.finishedAt)} 作成</span>}</div>
      <div className="policy-proposal-body">
        <p className="policy-quote">{auto ? proposal.instruction : `あなたの指示：${proposal.instruction}`}</p>
        {proposal.explanation && <p className="policy-why">{proposal.explanation}</p>}
        <div className="policy-diff">
          <h3>判定基準 {changed ? <span><b className="a">緑＝追加</b>／<b className="d">赤＝削除</b></span> : <span>変更なし</span>}</h3>
          <p className="diff-text">{segments.map((segment, index) => segment.type === "insert" ? <ins key={index}>{segment.text}</ins> : segment.type === "delete" ? <del key={index}>{segment.text}</del> : <span key={index}>{segment.text}</span>)}</p>
        </div>
        <div className="policy-actions">
          {changed && <button className="cta" type="button" disabled={busy} onClick={onApply}>{busy ? "登録しています…" : "この差分で登録し直す"}</button>}
          <button className="cta ghost" type="button" disabled={busy} onClick={onDiscard}>{changed ? "破棄する" : "閉じる"}</button>
        </div>
        <p className="policy-after">{changed ? "登録し直すと、次の収集（RSS・AI収集とも）から新しい判定基準で集めます。" : "AIはいまの判定基準のままでよいと判断しました。"}</p>
      </div>
    </section>
  );
}

function BusinessPolicyCard({ business, label, scope, excludeKeywords, policy: initialPolicy, updatedAt: initialUpdatedAt, proposal: initialProposal }: BusinessPolicyProps) {
  const [policy, setPolicy] = useState(initialPolicy);
  const [updatedAt, setUpdatedAt] = useState(initialUpdatedAt);
  const [proposal, setProposal] = useState(initialProposal);
  const [instruction, setInstruction] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  /** 手入力の編集中の文面。編集していないときはnull。 */
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editNotice, setEditNotice] = useState<Notice>(null);
  const pending = isPending(proposal);

  // 作成中の間だけ、案が出来たかを読み直す。画面を閉じてもジョブは続き、次に開いたときに案が出る。
  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const response = await fetch(`/api/collection-search/proposals?business=${encodeURIComponent(business)}`, { cache: "no-store" });
        if (!response.ok || cancelled) return;
        const { proposal: latest } = (await response.json()) as { proposal: PolicyProposalView | null };
        if (cancelled || !latest || isPending(latest)) return;
        if (latest.status === "READY") {
          setProposal(latest);
          setNotice(null);
        } else {
          setProposal(null);
          if (latest.status === "FAILED") setNotice({ text: `調整案を作れませんでした（${latest.failureMessage ?? "原因不明"}）。もう一度依頼してください。`, error: true });
          else if (latest.status === "DISCARDED") setNotice({ text: "調整案を作っている間に判定基準が変わったため、案は取り下げました。もう一度依頼してください。" });
          else setNotice(null);
        }
      } catch {
        // 一時的な通信断は次の周期で読み直す。
      }
    }, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [business, pending]);

  async function request() {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/collection-search/proposals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ business, instruction }) });
      if (response.status === 409) throw new Error("調整案を作成中です。出来上がるまでお待ちください。");
      if (!response.ok) throw new Error("依頼を送れませんでした。しばらくしてからもう一度お試しください。");
      const { proposal: created } = (await response.json()) as { proposal: PolicyProposalView };
      setProposal(created);
      setInstruction("");
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function resolve(action: "apply" | "discard") {
    if (!proposal) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/collection-search/proposals/${encodeURIComponent(proposal.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      const body = (await response.json().catch(() => ({}))) as { error?: string; current?: { policy: string; updatedAt: string } | null };
      if (body.error === "stale") throw new Error("案を作った後に判定基準が変わったため、この案では登録し直せません。破棄してもう一度依頼してください。");
      if (response.status === 409 || response.status === 404) {
        // 別の画面ですでに登録・破棄された案。いまの値は再読み込みで確かめてもらう。
        setProposal(null);
        throw new Error("この調整案はすでに登録または破棄されています。画面を再読み込みして、いまの内容を確かめてください。");
      }
      if (!response.ok) throw new Error(action === "apply" ? "登録し直せませんでした。しばらくしてからもう一度お試しください。" : "破棄できませんでした。しばらくしてからもう一度お試しください。");
      setProposal(null);
      if (action === "apply" && body.current) {
        setPolicy(body.current.policy);
        setUpdatedAt(body.current.updatedAt);
        setDraft(null);
        setNotice({ text: "判定基準を登録し直しました。次の収集から新しい判定基準で集めます。" });
      }
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function savePolicy() {
    if (draft === null) return;
    setSaving(true);
    setEditNotice(null);
    try {
      const response = await fetch("/api/collection-search/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ business, policy: draft }) });
      if (!response.ok) throw new Error();
      const saved = (await response.json()) as { policy: string; updatedAt: string };
      setPolicy(saved.policy);
      setUpdatedAt(saved.updatedAt);
      setDraft(null);
      // 確認待ちだった案は保存前の判定基準が前提なので、サーバー側で破棄されている。
      const dropped = proposal?.status === "READY";
      if (dropped) {
        setProposal(null);
        setNotice(null);
      }
      setEditNotice({ text: `判定基準を保存しました。次の収集から新しい判定基準で集めます。${dropped ? "確認待ちだったAIの案は取り下げました。" : ""}` });
    } catch {
      setEditNotice({ text: "判定基準を保存できませんでした。しばらくしてからもう一度お試しください。", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-card policy-card">
      <h2>{label}の判定基準</h2>
      <p className="desc">ニュースの検索も、集めた記事を採用するかどうかも、下の対象範囲の中でこの判定基準に従って決まります。手入力で直すか、AIに調整を依頼して差分を確かめてから登録します。</p>
      <p className="policy-help">対象範囲（固定）: {scope}</p>
      {excludeKeywords.length > 0 && <p className="policy-help">切り替え中: 検索語の作り直しが終わるまでは、次の語を含む記事も自動で除外します。{excludeKeywords.join("、")}</p>}
      {draft === null ? (
        <div className="policy-current">
          <div className="policy-current-head">
            <div><strong>いまの判定基準</strong><time>最終更新: {formatDateTime(updatedAt)}</time></div>
            <button className="policy-edit" type="button" onClick={() => { setDraft(policy); setEditNotice(null); }}>手入力で編集</button>
          </div>
          <p>{policy}</p>
        </div>
      ) : (
        <div className="policy-editor">
          <label className="policy-label" htmlFor={`policy-text-${business}`}>判定基準を編集</label>
          <textarea id={`policy-text-${business}`} className="policy-editor-text" value={draft} maxLength={POLICY_MAX_LENGTH} onChange={(event) => setDraft(event.target.value)} />
          <p className="policy-help">採用したい記事・採用しない記事を文章で書きます。特定の語を含む記事を外したいときも、その語と理由を書いてください（例:「『ポストシーズン』など野球の話題は採用しない」）。</p>
          <div className="policy-actions">
            <button className="cta" type="button" disabled={saving || draft.trim() === "" || draft.trim() === policy} onClick={savePolicy}>{saving ? "保存しています…" : "保存する"}</button>
            <button className="cta ghost" type="button" disabled={saving} onClick={() => setDraft(null)}>やめる</button>
          </div>
        </div>
      )}
      {editNotice && <p className={`policy-notice${editNotice.error ? " error" : ""}`} role="status">{editNotice.text}</p>}
      <label className="policy-label" htmlFor={`policy-instruction-${business}`}>AIへ調整を依頼</label>
      <textarea id={`policy-instruction-${business}`} value={instruction} maxLength={1000} disabled={pending} onChange={(event) => setInstruction(event.target.value)} placeholder="不自然な検索結果や、採用／不採用の判断について具体的に指示します。" />
      <p className="policy-help">判定基準の調整案を作ります。登録し直すまでは何も変わりません。日次の収集でも、不採用にした記事をもとにAIが修正案を出すことがあります。</p>
      {notice && <p className={`policy-notice${notice.error ? " error" : ""}`} role="status">{notice.text}</p>}
      <button className="cta" type="button" disabled={busy || pending || instruction.trim() === ""} onClick={request}>{busy && !proposal ? "送っています…" : "AIに調整を依頼"}</button>
      {pending && (
        <div className="policy-loading" role="status">
          <span className="spin" aria-hidden="true" />
          <div>AIが調整案を作っています…<small>通常1〜3分。自動収集の実行中は、それが終わってから作ります。この画面を閉じても続きます。</small></div>
        </div>
      )}
      {proposal?.status === "READY" && <ProposalDiff proposal={proposal} busy={busy} onApply={() => resolve("apply")} onDiscard={() => resolve("discard")} />}
    </div>
  );
}

export default function CollectionSearchSettings({ businesses }: { businesses: BusinessPolicyProps[] }) {
  return <>{businesses.map((business) => <BusinessPolicyCard key={business.business} {...business} />)}</>;
}

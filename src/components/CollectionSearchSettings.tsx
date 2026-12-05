"use client";

import { useEffect, useState } from "react";

import { feedKey, type BusinessFeed } from "@/lib/business-defs";
import type { PolicyProposalView } from "@/lib/collection-policy-proposal";
import { countListDiff, diffList, diffText } from "@/lib/text-diff";

export type BusinessPolicyProps = {
  business: string;
  label: string;
  policy: string;
  updatedAt: string;
  scope: string;
  feeds: BusinessFeed[];
  excludeKeywords: string[];
  /** 作成中・確認待ちの調整案（#508）。無ければnull。 */
  proposal: PolicyProposalView | null;
};

type Notice = { text: string; error?: boolean } | null;

/** 作成中の調整案を読み直す間隔。ポーラーの取得間隔（60秒）より十分短くする。 */
const POLL_INTERVAL_MS = 5000;
const LANG_LABEL: Record<BusinessFeed["lang"], string> = { ja: "日本語", en: "英語" };

const formatDateTime = (value: string) => new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const isPending = (proposal: PolicyProposalView | null) => proposal?.status === "QUEUED" || proposal?.status === "RUNNING";

function DiffCount({ insert, remove }: { insert: number; remove: number }) {
  if (insert === 0 && remove === 0) return <span>変更なし</span>;
  return <span>{insert > 0 && <b className="a">＋{insert}</b>}{insert > 0 && remove > 0 && "　"}{remove > 0 && <b className="d">−{remove}</b>}</span>;
}

/** 調整案と、案を作った時点の値との差分。 */
function ProposalDiff({ proposal, busy, onApply, onDiscard }: { proposal: PolicyProposalView; busy: boolean; onApply: () => void; onDiscard: () => void }) {
  if (!proposal.base || !proposal.proposed) return null;
  const policySegments = diffText(proposal.base.policy, proposal.proposed.policy);
  const policyChanged = policySegments.some((segment) => segment.type !== "equal");
  const feedItems = diffList(proposal.base.feeds, proposal.proposed.feeds, feedKey);
  const feedCount = countListDiff(feedItems);
  const excludeItems = diffList(proposal.base.excludeKeywords, proposal.proposed.excludeKeywords, (word) => word.normalize("NFKC").toLowerCase());
  const excludeCount = countListDiff(excludeItems);
  const unchanged = !policyChanged && feedCount.insert + feedCount.delete + excludeCount.insert + excludeCount.delete === 0;

  return (
    <section className="policy-proposal" aria-label="AIの調整案">
      <div className="policy-proposal-head"><strong>AIの調整案（未登録）</strong>{proposal.finishedAt && <span>{formatDateTime(proposal.finishedAt)} 作成</span>}</div>
      <div className="policy-proposal-body">
        <p className="policy-quote">あなたの指示：{proposal.instruction}</p>
        {proposal.explanation && <p className="policy-why">{proposal.explanation}</p>}
        <div className="policy-diff">
          <h3>判定基準 {policyChanged ? <span><b className="a">緑＝追加</b>／<b className="d">赤＝削除</b></span> : <span>変更なし</span>}</h3>
          <p className="diff-text">{policySegments.map((segment, index) => segment.type === "insert" ? <ins key={index}>{segment.text}</ins> : segment.type === "delete" ? <del key={index}>{segment.text}</del> : <span key={index}>{segment.text}</span>)}</p>
        </div>
        <div className="policy-diff">
          <h3>登録キーワード <DiffCount insert={feedCount.insert} remove={feedCount.delete} /></h3>
          <ul className="kw-list">
            {feedItems.map(({ type, item }) => (
              <li key={`${type}:${feedKey(item)}`} className={type === "insert" ? "add" : type === "delete" ? "del" : undefined}>
                <i aria-label={type === "insert" ? "追加" : type === "delete" ? "削除" : undefined}>{type === "insert" ? "＋" : type === "delete" ? "−" : ""}</i>
                <span className="text">{item.query}</span><span className="lang">{LANG_LABEL[item.lang]}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="policy-diff">
          <h3>除外キーワード <DiffCount insert={excludeCount.insert} remove={excludeCount.delete} /></h3>
          {excludeItems.length === 0 ? <p className="policy-after">登録されていません</p> : (
            <ul className="kw-list">
              {excludeItems.map(({ type, item }) => (
                <li key={`${type}:${item}`} className={type === "insert" ? "add" : type === "delete" ? "del" : undefined}>
                  <i aria-label={type === "insert" ? "追加" : type === "delete" ? "削除" : undefined}>{type === "insert" ? "＋" : type === "delete" ? "−" : ""}</i><span className="text">{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="policy-actions">
          {!unchanged && <button className="cta" type="button" disabled={busy} onClick={onApply}>{busy ? "登録しています…" : "この差分で登録し直す"}</button>}
          <button className="cta ghost" type="button" disabled={busy} onClick={onDiscard}>{unchanged ? "閉じる" : "破棄する"}</button>
        </div>
        <p className="policy-after">{unchanged ? "AIはいまの内容のままでよいと判断しました。" : "登録し直すと、次の収集（RSS・AI収集とも）から新しい内容で集めます。"}</p>
      </div>
    </section>
  );
}

function BusinessPolicyCard({ business, label, policy: initialPolicy, updatedAt: initialUpdatedAt, scope, feeds: initialFeeds, excludeKeywords: initialExclude, proposal: initialProposal }: BusinessPolicyProps) {
  const [policy, setPolicy] = useState(initialPolicy);
  const [updatedAt, setUpdatedAt] = useState(initialUpdatedAt);
  const [feeds, setFeeds] = useState(initialFeeds);
  const [excludes, setExcludes] = useState(initialExclude);
  const [proposal, setProposal] = useState(initialProposal);
  const [instruction, setInstruction] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [newWord, setNewWord] = useState("");
  const [excludeNotice, setExcludeNotice] = useState("");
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
          setNotice(latest.status === "FAILED" ? { text: `調整案を作れませんでした（${latest.failureMessage ?? "原因不明"}）。もう一度依頼してください。`, error: true } : null);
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
      const body = (await response.json().catch(() => ({}))) as { error?: string; current?: { policy: string; feeds: BusinessFeed[]; excludeKeywords: string[]; updatedAt: string } | null };
      if (body.error === "stale") throw new Error("調整案を作った後に判定基準・キーワードが変わったため、この案では登録し直せません。破棄してもう一度依頼してください。");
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
        setFeeds(body.current.feeds);
        setExcludes(body.current.excludeKeywords);
        setNotice({ text: "判定基準とキーワードを登録し直しました。次の収集から新しい内容で集めます。" });
      }
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function saveExcludes(next: string[]) {
    setExcludeNotice("");
    try {
      const response = await fetch("/api/collection-search/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ business, excludeKeywords: next }) });
      if (!response.ok) throw new Error();
      const saved = (await response.json()) as { excludeKeywords: string[] };
      setExcludes(saved.excludeKeywords);
      setNewWord("");
      setExcludeNotice("除外キーワードを保存しました。次回の収集から反映します。");
    } catch {
      setExcludeNotice("除外キーワードを保存できませんでした。しばらくしてからもう一度お試しください。");
    }
  }

  return (
    <div className="settings-card policy-card">
      <h2>{label}の検索・判定基準</h2>
      <p className="desc">AIへ指示すると、その場で調整案を作ります。差分を確かめてから登録し直します。</p>
      <div className="policy-current">
        <strong>いまの判定基準</strong>
        <time>最終更新: {formatDateTime(updatedAt)}</time>
        <p>{policy}</p>
      </div>
      <label className="policy-label" htmlFor={`policy-instruction-${business}`}>AIへ調整を依頼</label>
      <textarea id={`policy-instruction-${business}`} value={instruction} maxLength={1000} disabled={pending} onChange={(event) => setInstruction(event.target.value)} placeholder="不自然な検索結果や、採用／不採用の判断について具体的に指示します。" />
      <p className="policy-help">判定基準・登録キーワード・除外キーワードの調整案を作ります。登録し直すまでは何も変わりません。</p>
      {notice && <p className={`policy-notice${notice.error ? " error" : ""}`} role="status">{notice.text}</p>}
      <button className="cta" type="button" disabled={busy || pending || instruction.trim() === ""} onClick={request}>{busy && !proposal ? "送っています…" : "AIに調整を依頼"}</button>
      {pending && (
        <div className="policy-loading" role="status">
          <span className="spin" aria-hidden="true" />
          <div>AIが調整案を作っています…<small>通常1〜3分。自動収集の実行中は、それが終わってから作ります。この画面を閉じても続きます。</small></div>
        </div>
      )}
      {proposal?.status === "READY" && <ProposalDiff proposal={proposal} busy={busy} onApply={() => resolve("apply")} onDiscard={() => resolve("discard")} />}
      <div className="policy-keywords">
        <strong>登録されているキーワード（いま収集に使っているもの）</strong>
        <p className="policy-keywords-desc">対象範囲: {scope}</p>
        <ul className="kw-list">
          {feeds.map((feed) => <li key={feedKey(feed)}><span className="text">{feed.query}</span><span className="lang">{LANG_LABEL[feed.lang]}</span></li>)}
        </ul>
      </div>
      <div className="policy-keywords">
        <strong>除外キーワード（タイトル・発表元に含む記事は収集しない）</strong>
        <p className="policy-keywords-desc">「ポスト」が野球のポストシーズンなど別の意味で拾われるときに追加します。</p>
        <ul>
          {excludes.map((word) => <li key={word}>{word} <button type="button" aria-label={`${word}を除外キーワードから削除`} onClick={() => saveExcludes(excludes.filter((item) => item !== word))}>×</button></li>)}
          {excludes.length === 0 && <li>登録されていません</li>}
        </ul>
        <input type="text" value={newWord} maxLength={50} onChange={(event) => setNewWord(event.target.value)} placeholder="例: ポストシーズン" aria-label="追加する除外キーワード" />
        <button className="cta" type="button" disabled={newWord.trim() === ""} onClick={() => saveExcludes([...excludes, newWord])}>追加</button>
        {excludeNotice && <p className="policy-notice" role="status">{excludeNotice}</p>}
      </div>
    </div>
  );
}

export default function CollectionSearchSettings({ businesses }: { businesses: BusinessPolicyProps[] }) {
  return <>{businesses.map((business) => <BusinessPolicyCard key={business.business} {...business} />)}</>;
}

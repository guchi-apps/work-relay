import { ACTIVE_PROVIDER, authModeLabel } from "../../scripts/llm/catalog.mjs";
import { formatElapsed, isWorkerStale } from "@/lib/analysis-display";
import type { AnalysisOverview } from "@/lib/article-analysis";

/**
 * AI解析画面の上部に出す解析の実行環境（#79）。
 *
 * 「いまChatGPTアカウント認証で動いているか」「ポーラーが生きているか」「待ちが溜まっていないか」を
 * ひと目で分かるようにする。APIキー認証へ切り替わっていたらここで警告する（Issueの
 * 「APIキー認証に切り替わっていないことを検知または明示できるようにする」に対応）。
 *
 * 待ち・実行中は、下の一覧と数が合うよう週の総括も含めて数える（#137）。
 */
export default function AnalysisStatusStrip({ overview, now = new Date() }: { overview: AnalysisOverview; now?: Date }) {
  const worker = overview.worker;
  const stale = isWorkerStale(worker, now);
  const expectedAuth = worker?.codexAuthMode === ACTIVE_PROVIDER.authMode;
  const warn = stale || !expectedAuth || overview.authRequired > 0;

  return (
    <div className="codex-strip">
      <i className={`lamp ${warn ? "warn" : ""}`} />
      <strong>{ACTIVE_PROVIDER.serviceName} 解析</strong>
      <span className="auth-tag">{worker ? (expectedAuth ? `${authModeLabel(worker.codexAuthMode)}認証` : `認証方式 ${authModeLabel(worker.codexAuthMode)}`) : "未接続"}</span>
      <i className="sep" />
      <span>
        {worker ? worker.host : "解析の実行ホストがまだ接続していません"}
      </span>
      {worker && <span>最終応答 {formatElapsed(worker.lastSeenAt, now)}{stale ? "（停止中）" : ""}</span>}
      <span className="queue">
        <span>解析待ち <b>{overview.queued}</b> 件</span>
        <span>解析中 <b>{overview.running}</b> 件</span>
        {overview.authRequired > 0 && <span>認証待ち <b>{overview.authRequired}</b> 件</span>}
        {overview.failed > 0 && <span>失敗 <b>{overview.failed}</b> 件</span>}
      </span>
    </div>
  );
}

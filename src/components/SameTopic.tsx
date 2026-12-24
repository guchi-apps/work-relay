import { formatDateTime, toMergedSources } from "@/lib/industry-information";

type Props = {
  item: {
    mergedSources: Parameters<typeof toMergedSources>[0];
    originalUrl: string;
    publisher: string | null;
    sourceName: string;
    isPrimarySource: boolean;
    updateReason: string | null;
    updatedAt: Date;
  };
};

/** 1件にまとめた同じ話題の記事の一覧。まとめた記事が無ければ何も出さない。 */
export default function SameTopic({ item }: Props) {
  const mergedSources = toMergedSources(item.mergedSources);
  if (mergedSources.length === 0) return null;
  return <details className="same-topic">
    <summary>同じ話題の記事 {mergedSources.length + 1}件をまとめています</summary>
    <ul>
      <li><span className="row-items"><a href={item.originalUrl} target="_blank" rel="noreferrer">{item.publisher ?? item.sourceName}</a><span>{item.isPrimarySource ? "一次情報" : "関連記事"}</span><span>この記事</span></span></li>
      {mergedSources.map((source) => <li key={source.normalizedUrl}><span className="row-items"><a href={source.url} target="_blank" rel="noreferrer">{source.publisher ?? source.sourceName}</a><span>{source.isPrimarySource ? "一次情報" : "転載"}</span><span>{formatDateTime(new Date(source.mergedAt))}に統合</span></span></li>)}
    </ul>
    {item.updateReason && <p className="reason">最終更新 {formatDateTime(item.updatedAt)}：{item.updateReason}</p>}
  </details>;
}

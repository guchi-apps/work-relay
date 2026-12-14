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
      <li><a href={item.originalUrl} target="_blank" rel="noreferrer">{item.publisher ?? item.sourceName}</a>（{item.isPrimarySource ? "一次情報" : "関連記事"}・この記事）</li>
      {mergedSources.map((source) => <li key={source.normalizedUrl}><a href={source.url} target="_blank" rel="noreferrer">{source.publisher ?? source.sourceName}</a>（{source.isPrimarySource ? "一次情報" : "転載"}・{formatDateTime(new Date(source.mergedAt))}に統合）</li>)}
    </ul>
    {item.updateReason && <p className="reason">最終更新 {formatDateTime(item.updatedAt)}：{item.updateReason}</p>}
  </details>;
}

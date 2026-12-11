import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, ExternalLink, GitBranch, Layers, Network, Search, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';
import {
  CLAIM_STATUS_HINT,
  CLAIM_STATUS_LABEL,
  EVIDENCE_INDEPENDENCE_LABEL,
  type ClaimStatus,
  type EvidenceIndependence,
} from '../../utils/claimModality';
import { modalityCountsText, summarizeEventModality } from '../../utils/expressionWording';
import { EventJudgmentPanel } from './EventJudgmentPanel';

interface EventRow {
  id: string;
  title: string;
  summary: string;
  state: string;
  firstSeenAt: string;
  lastChangedAt: string;
  articleCount: number;
  sourceCount: number;
  independentSourceCount: number;
  wording?: {
    key: string;
    label: string;
    phrase: string;
    caution: string;
    counts: Record<string, number>;
  } | null;
}

interface EvidenceView {
  id: string;
  relation: string;
  sourceName: string;
  sourceUrl: string | null;
  publishedAt: string | null;
  quote: string | null;
  verification: string;
  independenceGroup: string | null;
  independence?: string;
}

interface ClaimView {
  id: string;
  text: string;
  verdict: string;
  generatedBy: string;
  claimStatus?: string;
  modalityConfidence?: number | null;
  evidence: EvidenceView[];
}

interface TimelineEntry {
  id: string;
  kind: string;
  at: string;
  label: string;
  sourceName: string | null;
  sourceUrl: string | null;
}

interface EventDetail {
  event: EventRow;
  articles: Array<{ id: string; title: string; sourceName: string; publishedAt: string; url: string }>;
  claims: ClaimView[];
  timeline: TimelineEntry[];
  independence: Array<{ group: string; evidenceCount: number }>;
  note: string;
}

const TIMELINE_KIND_LABELS: Record<string, string> = {
  published_at: '原文发布',
  ingested_at: '首次入库',
  event_first_seen: '事件首次出现',
  snapshot_written: '快照写入',
  event_time: '事件发生（原文明确）',
};

const VERIFICATION_LABELS: Record<string, string> = {
  quote_verified: '引文已核验',
  quote_not_found: '原文未找到该引文',
  quote_too_short: '引文过短',
  blocked: '来源不可达',
  paraphrase: '摘要转述（非原文引句）',
  linked: '仅登记链接',
  unverified: '未核验',
};

const VERDICT_LABELS: Record<string, string> = {
  supported: '有证据支持',
  contested: '存在矛盾',
  inference: '推断（无直接证据）',
};

function fmt(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

export function EventLibraryView() {
  const [query, setQuery] = useState('');
  const [events, setEvents] = useState<EventRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const debounceRef = useRef<number | null>(null);

  const loadList = useCallback(async (q: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch(`/api/events?limit=60${q ? `&q=${encodeURIComponent(q)}` : ''}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { events: EventRow[] };
      setEvents(body.events || []);
      setSelectedId((current) =>
        current && body.events.some((event) => event.id === current) ? current : body.events[0]?.id || null,
      );
    } catch (err: any) {
      setError(`读取事件库失败：${String(err?.message || err)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList('');
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [loadList]);

  useEffect(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void loadList(query.trim());
    }, 320);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [query, loadList]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    apiFetch(`/api/events/${encodeURIComponent(selectedId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as EventDetail;
      })
      .then((body) => {
        if (!cancelled) setDetail(body);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const detailWording = detail ? summarizeEventModality(detail.claims) : null;

  return (
    <div className="mx-auto max-w-7xl px-3 py-4 sm:px-6">
      <div className="border-b border-stone-200 pb-3">
        <div className="flex items-center gap-2 font-serif text-lg font-bold text-stone-950">
          <Network className="h-5 w-5 text-indigo-600" />
          事件库
        </div>
        <p className="mt-1 max-w-4xl text-xs leading-5 text-stone-600">
          按事件聚合真实报道：每条事件有稳定 id、成员文章、主张-证据与时间线。时间线只保留带明确来源的时间
          （原文发布 / 首次入库 / 事件首次出现 / 快照写入）；原文没有给出事件发生时间时不推测。
        </p>
      </div>

      <div className="mt-3 flex items-center gap-2 border border-stone-200 bg-white px-3 py-2">
        <Search className="h-4 w-4 text-stone-400" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="按标题检索事件…"
          className="w-full bg-transparent text-sm text-stone-800 outline-none placeholder:text-stone-400"
        />
        {loading && <span className="font-mono text-[10px] text-stone-400">读取中…</span>}
      </div>

      {error && (
        <div className="mt-3 border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-[20rem_1fr]">
        <div className="max-h-[calc(100vh-14rem)] overflow-auto border border-stone-200 bg-white">
          {events.map((event) => (
            <button
              key={event.id}
              type="button"
              onClick={() => setSelectedId(event.id)}
              className={`block w-full border-b border-stone-100 px-3 py-2 text-left last:border-0 hover:bg-stone-50 ${
                selectedId === event.id ? 'bg-indigo-50/70' : ''
              }`}
            >
              <div className="line-clamp-2 font-serif text-[13px] font-bold leading-5 text-stone-900">
                {event.title}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-stone-500">
                文章 {event.articleCount} · 来源 {event.sourceCount} · 独立来源 {event.independentSourceCount} ·{' '}
                {fmt(event.lastChangedAt)}
              </div>
              {event.wording && (
                <span
                  title={event.wording.caution}
                  className={`mt-1 inline-block rounded border px-1 py-0.5 text-[9px] leading-3 ${
                    event.wording.key === 'contested'
                      ? 'border-rose-300 bg-rose-50 text-rose-900'
                      : 'border-amber-300 bg-amber-50 text-amber-900'
                  }`}
                >
                  表述：{event.wording.label}
                </span>
              )}
            </button>
          ))}
          {events.length === 0 && !loading && (
            <div className="px-3 py-8 text-center text-xs text-stone-500">
              没有匹配的事件。事件由真实采集后自动聚合，不会凭空生成。
            </div>
          )}
        </div>

        <div className="min-w-0 border border-stone-200 bg-white">
          {detailLoading && <div className="px-4 py-8 text-center text-xs text-stone-500">读取中…</div>}
          {!detailLoading && !detail && (
            <div className="px-4 py-8 text-center text-xs text-stone-500">选择左侧事件查看详情。</div>
          )}
          {!detailLoading && detail && (
            <div className="divide-y divide-stone-100">
              <div className="px-4 py-3">
                <h2 className="font-serif text-lg font-bold leading-7 text-stone-950">{detail.event.title}</h2>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-stone-500">
                  <span className="border border-stone-200 bg-stone-50 px-1.5 py-0.5">id {detail.event.id}</span>
                  <span className="border border-stone-200 bg-stone-50 px-1.5 py-0.5">文章 {detail.event.articleCount}</span>
                  <span className="border border-stone-200 bg-stone-50 px-1.5 py-0.5">来源 {detail.event.sourceCount}</span>
                  <span className="border border-stone-200 bg-stone-50 px-1.5 py-0.5">
                    独立来源 {detail.event.independentSourceCount}
                  </span>
                  <span className="border border-stone-200 bg-stone-50 px-1.5 py-0.5">首次 {fmt(detail.event.firstSeenAt)}</span>
                  <span className="border border-stone-200 bg-stone-50 px-1.5 py-0.5">最近变化 {fmt(detail.event.lastChangedAt)}</span>
                </div>
                {detailWording && (
                  <div
                    className={`mt-2 flex flex-wrap items-center gap-1.5 rounded border px-2 py-1 text-[10px] leading-4 ${
                      detailWording.key === 'contested'
                        ? 'border-rose-200 bg-rose-50/70'
                        : 'border-amber-200 bg-amber-50/60'
                    }`}
                  >
                    <span
                      title={detailWording.caution}
                      className={`rounded border px-1 py-0.5 font-bold ${
                        detailWording.key === 'contested'
                          ? 'border-rose-300 bg-white text-rose-900'
                          : 'border-amber-300 bg-white text-amber-900'
                      }`}
                    >
                      表述口径：{detailWording.label}
                    </span>
                    <span className="text-stone-700">{detailWording.phrase}</span>
                    <span className="text-stone-500">（{modalityCountsText(detailWording.counts)}）</span>
                  </div>
                )}
              </div>

              <div className="px-4 py-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  来源独立性
                </div>
                {detail.independence.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {detail.independence.map((group) => (
                      <span
                        key={group.group}
                        className="border border-stone-200 bg-stone-50 px-1.5 py-0.5 font-mono text-[10px] text-stone-600"
                        title="同一通讯社/同一来源地址归为一组"
                      >
                        {group.group} · 证据 {group.evidenceCount}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] text-stone-500">该事件尚无带来源分组的证据。</div>
                )}
              </div>

              <div className="px-4 py-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <Clock className="h-3.5 w-3.5 text-indigo-600" />
                  时间线（{detail.timeline.length} 条）
                </div>
                <ul className="mt-1.5 space-y-1">
                  {detail.timeline.map((entry) => (
                    <li key={entry.id} className="flex items-baseline gap-2 text-[11px] text-stone-600">
                      <span className="w-28 shrink-0 font-mono text-stone-500">{fmt(entry.at)}</span>
                      <span className="shrink-0 border border-stone-200 bg-stone-50 px-1 py-0.5 text-[9px] text-stone-500">
                        {TIMELINE_KIND_LABELS[entry.kind] || entry.kind}
                      </span>
                      <span className="min-w-0 truncate" title={entry.label}>
                        {entry.sourceUrl ? (
                          <a href={entry.sourceUrl} target="_blank" rel="noreferrer" className="hover:underline">
                            {entry.label}
                          </a>
                        ) : (
                          entry.label
                        )}
                      </span>
                    </li>
                  ))}
                  {detail.timeline.length === 0 && (
                    <li className="text-[11px] text-stone-500">暂无带明确来源的时间条目。</li>
                  )}
                </ul>
                <div className="mt-1 text-[10px] text-stone-400">{detail.note}</div>
              </div>

              <div className="px-4 py-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <GitBranch className="h-3.5 w-3.5 text-amber-600" />
                  主张与证据（{detail.claims.length} 条主张）
                </div>
                <ul className="mt-1.5 space-y-2">
                  {detail.claims.map((claim) => (
                    <li key={claim.id} className="border border-stone-100 bg-stone-50/60 px-2 py-1.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                        <span className="text-stone-800">{claim.text}</span>
                        <span className="border border-stone-300 bg-white px-1 py-0.5 text-[9px] text-stone-600">
                          {VERDICT_LABELS[claim.verdict] || claim.verdict}
                        </span>
                        {claim.claimStatus && (
                          <span
                            title={CLAIM_STATUS_HINT[claim.claimStatus as ClaimStatus] || claim.claimStatus}
                            className={`border px-1 py-0.5 text-[9px] ${
                              claim.claimStatus === 'unknown'
                                ? 'border-stone-200 bg-stone-50 text-stone-500'
                                : 'border-amber-300 bg-amber-50 text-amber-900'
                            }`}
                          >
                            口径：{CLAIM_STATUS_LABEL[claim.claimStatus as ClaimStatus] || claim.claimStatus}
                          </span>
                        )}
                        <span className="text-[9px] text-stone-400">
                          {claim.generatedBy === 'model' ? '模型生成' : '确定性派生'} · 证据 {claim.evidence.length}
                        </span>
                      </div>
                      {claim.evidence.length > 0 && (
                        <ul className="mt-1 space-y-1 border-l-2 border-stone-200 pl-2">
                          {claim.evidence.map((evidence) => (
                            <li key={evidence.id} className="text-[10px] leading-4 text-stone-600">
                              <span className="border border-stone-200 bg-white px-1 py-0.5 text-[9px] text-stone-500">
                                {evidence.relation}
                              </span>{' '}
                              {evidence.independence && (
                                <span className="border border-stone-200 bg-white px-1 py-0.5 text-[9px] text-stone-500">
                                  {EVIDENCE_INDEPENDENCE_LABEL[evidence.independence as EvidenceIndependence] || evidence.independence}
                                </span>
                              )}{' '}
                              {evidence.sourceName}
                              {evidence.sourceUrl && (
                                <>
                                  {' · '}
                                  <a
                                    href={evidence.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 text-indigo-600 hover:underline"
                                  >
                                    原文 <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                </>
                              )}
                              {evidence.independenceGroup && (
                                <span className="ml-1 font-mono text-[9px] text-stone-400">[{evidence.independenceGroup}]</span>
                              )}
                              {evidence.quote && (
                                <div className="mt-0.5 border-l border-stone-300 pl-1.5 text-stone-500">“{evidence.quote}”</div>
                              )}
                              <div className="text-[10px] text-stone-500">核验：{VERIFICATION_LABELS[evidence.verification] || evidence.verification}</div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                  {detail.claims.length === 0 && (
                    <li className="text-[11px] text-stone-500">该事件暂无落库主张。</li>
                  )}
                </ul>
              </div>

              <EventJudgmentPanel eventId={detail.event.id} eventTitle={detail.event.title} detail={detail} />

              <div className="px-4 py-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <Layers className="h-3.5 w-3.5 text-stone-600" />
                  成员文章（{detail.articles.length}）
                </div>
                <ul className="mt-1.5 space-y-1">
                  {detail.articles.map((article) => (
                    <li key={article.id} className="flex items-baseline justify-between gap-2 text-[11px] text-stone-600">
                      <span className="min-w-0 truncate" title={article.title}>
                        {article.url ? (
                          <a href={article.url} target="_blank" rel="noreferrer" className="hover:underline">
                            {article.title}
                          </a>
                        ) : (
                          article.title
                        )}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-stone-400">
                        {article.sourceName} · {fmt(article.publishedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

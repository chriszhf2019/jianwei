import React, { useCallback, useEffect, useState } from 'react';
import { Clock, GitMerge, Network, Play, RefreshCw, Scissors, Undo2 } from 'lucide-react';
import { apiFetch } from '../../../utils/apiClient';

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
  updatedAt: string;
}

interface EventStats {
  active: number;
  retired: number;
  /** 活跃集里「暂无新进展」的个数：仍在跟踪，只是掉出派生截断窗口或已静默 */
  dormant: number;
  members: number;
  lastPersistAt: string | null;
  multiArticle: number;
}

interface ClaimStats {
  claims: number;
  evidence: number;
  quoteVerified: number;
  independenceGroups: number;
  claimsWithoutEvidence: number;
}

interface EventsResponse {
  ok: boolean;
  persisted: boolean;
  stats: EventStats;
  claimStats?: ClaimStats;
  timelineStats?: { entries: number; byKind: Record<string, number> };
  events: EventRow[];
}

interface TimelineEntry {
  id: string;
  kind: string;
  at: string;
  label: string;
  sourceName: string | null;
  articleId: string | null;
  sourceUrl: string | null;
}

interface ClaimView {
  id: string;
  text: string;
  verdict: string;
  confidence: number | null;
  generatedBy: string;
  evidence: Array<{
    id: string;
    relation: string;
    sourceType: string;
    sourceName: string;
    sourceUrl: string | null;
    publishedAt: string | null;
    quote: string | null;
    verification: string;
    note: string | null;
    independenceGroup: string | null;
  }>;
}

interface EventDetailResponse {
  ok: boolean;
  event: EventRow;
  articles: Array<{ id: string; title: string; sourceName: string; publishedAt: string; url: string }>;
  edits: Array<{ at: string; action: string; actor: string; detail: string }>;
}

interface OverrideRow {
  id: number;
  kind: string;
  payload: string;
  active: boolean;
  actor: string;
  createdAt: string;
}

interface RebuildStats {
  durationMs: number;
  bundles: number;
  created: number;
  updated: number;
  unchanged: number;
  retired: number;
  articleAdded: number;
  articleRemoved: number;
  claims?: number;
  evidence?: number;
  claimsRetired?: number;
  evidenceRetired?: number;
  timeline?: number;
  timelineRetired?: number;
}

const TIMELINE_KIND_LABELS: Record<string, string> = {
  published_at: '原文发布',
  ingested_at: '首次入库',
  event_first_seen: '事件首次出现',
  snapshot_written: '快照写入',
  event_time: '事件发生（原文明确）',
};

const TIMELINE_KIND_STYLES: Record<string, string> = {
  published_at: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  ingested_at: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  event_first_seen: 'border-amber-200 bg-amber-50 text-amber-700',
  snapshot_written: 'border-stone-200 bg-stone-100 text-stone-600',
  event_time: 'border-red-200 bg-red-50 text-red-700',
};

const EDIT_LABELS: Record<string, string> = {
  create: '建立',
  update: '更新',
  membership: '成员变化',
  retire: '退役',
  merge: '合并',
  split: '拆分',
  undo: '撤销',
};

function StatCard({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="border border-stone-200 bg-white px-4 py-3">
      <div className="text-[10px] font-mono uppercase tracking-wider text-stone-500">{label}</div>
      <div className="mt-1 font-serif text-2xl font-bold text-stone-950">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-stone-500">{hint}</div>}
    </div>
  );
}

export function EventsTab() {
  const [data, setData] = useState<EventsResponse | null>(null);
  const [selected, setSelected] = useState<EventDetailResponse | null>(null);
  const [overrides, setOverrides] = useState<OverrideRow[]>([]);
  const [claims, setClaims] = useState<ClaimView[]>([]);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [splitIds, setSplitIds] = useState<string[]>([]);
  const [splitTitle, setSplitTitle] = useState('');
  const [rebuild, setRebuild] = useState<RebuildStats | null>(null);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [eventsRes, overridesRes] = await Promise.all([
        apiFetch('/api/admin/events?limit=80'),
        apiFetch('/api/admin/events/overrides'),
      ]);
      if (!eventsRes.ok) {
        setError(eventsRes.status === 403 ? '需要管理员权限。' : `读取失败（HTTP ${eventsRes.status}）。`);
        return;
      }
      setData((await eventsRes.json()) as EventsResponse);
      if (overridesRes.ok) {
        const body = (await overridesRes.json()) as { overrides: OverrideRow[] };
        setOverrides(body.overrides || []);
      }
    } catch (err: any) {
      setError(`读取失败：${String(err?.message || err)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openEvent = async (id: string) => {
    setSplitIds([]);
    setSplitTitle('');
    setClaims([]);
    setTimeline([]);
    try {
      const [res, claimRes, timelineRes] = await Promise.all([
        apiFetch(`/api/admin/events/${encodeURIComponent(id)}`),
        apiFetch(`/api/admin/events/${encodeURIComponent(id)}/claims`),
        apiFetch(`/api/admin/events/${encodeURIComponent(id)}/timeline`),
      ]);
      if (res.ok) setSelected((await res.json()) as EventDetailResponse);
      if (claimRes.ok) {
        const body = (await claimRes.json()) as { claims: ClaimView[] };
        setClaims(body.claims || []);
      }
      if (timelineRes.ok) {
        const body = (await timelineRes.json()) as { entries: TimelineEntry[] };
        setTimeline(body.entries || []);
      }
    } catch {
      /* 保持当前选择 */
    }
  };

  const callRebuild = async () => {
    const res = await apiFetch('/api/admin/events/rebuild', { method: 'POST' });
    const body = (await res.json()) as { ok: boolean; stats: RebuildStats | null; error?: string };
    if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`);
    setRebuild(body.stats);
  };

  const runRebuild = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await callRebuild();
      await load();
    } catch (err: any) {
      setError(`重建失败：${String(err?.message || err)}`);
    } finally {
      setBusy(false);
    }
  };

  const runMerge = async () => {
    if (pickedIds.length < 2) return;
    const [targetId, ...sourceIds] = pickedIds;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/admin/events/${encodeURIComponent(targetId)}/merge`, {
        method: 'POST',
        body: JSON.stringify({ sourceIds }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setNotice(`已合并 ${sourceIds.length} 个事件到主事件，重建完成：${body.stats?.durationMs ?? '—'}ms。`);
      setPickedIds([]);
      setSelected(null);
      await load();
    } catch (err: any) {
      setError(`合并失败：${String(err?.message || err)}`);
    } finally {
      setBusy(false);
    }
  };

  const runSplit = async () => {
    if (!selected || splitIds.length === 0) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/admin/events/${encodeURIComponent(selected.event.id)}/split`, {
        method: 'POST',
        body: JSON.stringify({ articleIds: splitIds, title: splitTitle }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setNotice(`已拆出新事件 ${body.newEventId}，重建完成：${body.stats?.durationMs ?? '—'}ms。`);
      setSplitIds([]);
      setSplitTitle('');
      await load();
      await openEvent(selected.event.id);
    } catch (err: any) {
      setError(`拆分失败：${String(err?.message || err)}`);
    } finally {
      setBusy(false);
    }
  };

  const undoOverride = async (id: number) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/admin/events/overrides/${id}/undo`, { method: 'POST' });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setNotice(`已撤销人工决定 #${id}，重建完成。`);
      setSelected(null);
      await load();
    } catch (err: any) {
      setError(`撤销失败：${String(err?.message || err)}`);
    } finally {
      setBusy(false);
    }
  };

  const renameOverride = (row: OverrideRow): string => {
    try {
      const payload = JSON.parse(row.payload || '{}');
      if (row.kind === 'merge') return `合并 → ${payload.targetId}（${(payload.sourceIds || []).length} 个来源事件）`;
      if (row.kind === 'split') return `拆分 ${payload.parentId} → ${payload.newEventId}`;
    } catch {
      /* fallthrough */
    }
    return row.kind;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-stone-950">
            <Network className="h-4 w-4 text-indigo-600" />
            事件中心 · 事件快照
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-stone-600">
            事件由既有聚类引擎产生后落库：稳定 id、成员表与变更留痕。人工合并/拆分写入 event_overrides，重建时先派生再应用，决定不会被静默丢弃；每次变化都进 event_edits。重建窗口固定为最近 14 天、最多 3,000 篇。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {pickedIds.length >= 2 && (
            <button
              onClick={() => void runMerge()}
              disabled={busy}
              className="flex items-center gap-1.5 border border-purple-300 bg-purple-50 px-3 py-1.5 text-xs font-bold text-purple-800 hover:bg-purple-100 disabled:opacity-50"
            >
              <GitMerge className="h-3.5 w-3.5" />
              合并所选（以第一条为主）
            </button>
          )}
          <button
            onClick={() => void runRebuild()}
            disabled={busy}
            className="flex items-center gap-1.5 border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
          >
            <Play className={`h-3.5 w-3.5 ${busy ? 'animate-pulse' : ''}`} />
            {busy ? '处理中…' : '重建事件快照'}
          </button>
          <button
            onClick={() => void load()}
            disabled={loading}
            className="flex items-center gap-1.5 border border-stone-300 bg-white px-3 py-1.5 text-xs font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {error && (
        <div className="border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
      )}

      {notice && (
        <div className="border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</div>
      )}

      {data && !data.persisted && (
        <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          当前实例为不落盘模式，事件不写库；以下为空是预期行为。
        </div>
      )}

      {rebuild && (
        <div className="border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] leading-5 text-emerald-800">
          最近一次重建：{rebuild.durationMs}ms，聚类 {rebuild.bundles} 个；新建 {rebuild.created}、更新{' '}
          {rebuild.updated}、未变 {rebuild.unchanged}、退役 {rebuild.retired}；成员 +{rebuild.articleAdded} / −
          {rebuild.articleRemoved}；主张 {rebuild.claims ?? 0} / 证据 {rebuild.evidence ?? 0}（退役 {rebuild.claimsRetired ?? 0} /{' '}
          {rebuild.evidenceRetired ?? 0}）；时间线 {rebuild.timeline ?? 0} 条（退役 {rebuild.timelineRetired ?? 0}）。
        </div>
      )}

      {data && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard
            label="活跃事件"
            value={data.stats.active}
            // 活跃 = 仍在跟踪，不等于"最近有报道"：掉出派生截断窗口的只标静默，不再判消失
            hint={`其中 ${data.stats.dormant} 个暂无新进展`}
          />
          <StatCard label="多篇事件" value={data.stats.multiArticle} hint="≥2 篇文章" />
          <StatCard label="事件成员关系" value={data.stats.members} />
          <StatCard label="已退役" value={data.stats.retired} hint="成员已删或静默超 45 天" />
          <StatCard label="主张" value={data.claimStats?.claims ?? 0} hint="active claims" />
          <StatCard label="证据" value={data.claimStats?.evidence ?? 0} hint="含原文引文" />
          <StatCard
            label="逐字核验"
            value={data.claimStats?.quoteVerified ?? 0}
            hint="quote_verified"
          />
        </div>
      )}

      <div className="border border-stone-200 bg-white">
        <div className="border-b border-stone-100 px-3 py-2 text-xs font-bold text-stone-800">
          事件列表（{data?.events.length || 0}）· 勾选两个以上可合并
        </div>
        <div className="max-h-[26rem] overflow-auto">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 bg-stone-50 text-stone-500">
              <tr>
                <th className="px-2 py-2 font-medium" />
                <th className="px-3 py-2 font-medium">事件</th>
                <th className="px-2 py-2 font-medium">文章</th>
                <th className="px-2 py-2 font-medium">来源</th>
                <th className="px-2 py-2 font-medium">独立来源</th>
                <th className="px-2 py-2 font-medium">状态</th>
                <th className="px-2 py-2 font-medium">最近变化</th>
              </tr>
            </thead>
            <tbody>
              {data?.events.map((event) => (
                <tr
                  key={event.id}
                  className={`border-b border-stone-50 last:border-0 hover:bg-stone-50 ${
                    selected?.event.id === event.id ? 'bg-indigo-50/60' : ''
                  }`}
                >
                  <td className="px-2 py-1.5">
                    <input
                      type="checkbox"
                      checked={pickedIds.includes(event.id)}
                      onChange={(changeEvent) => {
                        setPickedIds((current) =>
                          changeEvent.target.checked
                            ? [...current, event.id]
                            : current.filter((id) => id !== event.id),
                        );
                      }}
                    />
                  </td>
                  <td
                    className="max-w-[24rem] cursor-pointer truncate px-3 py-1.5 text-stone-800"
                    title={event.title}
                    onClick={() => void openEvent(event.id)}
                  >
                    {event.title}
                  </td>
                  <td className="px-2 py-1.5 font-mono text-stone-700">{event.articleCount}</td>
                  <td className="px-2 py-1.5 font-mono text-stone-600">{event.sourceCount}</td>
                  <td className="px-2 py-1.5 font-mono text-stone-600">{event.independentSourceCount}</td>
                  <td className="px-2 py-1.5 text-stone-600">{event.state}</td>
                  <td className="px-2 py-1.5 font-mono text-stone-500">
                    {event.lastChangedAt ? event.lastChangedAt.slice(5, 16).replace('T', ' ') : '—'}
                  </td>
                </tr>
              ))}
              {data && data.events.length === 0 && !loading && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-xs text-stone-500">
                    还没有持久化事件。点击"重建事件快照"从当前语料生成。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className="border border-stone-200 bg-white">
          <div className="flex items-center justify-between border-b border-stone-100 px-3 py-2">
            <div className="text-xs font-bold text-stone-800">{selected.event.title}</div>
            <button
              onClick={() => setSelected(null)}
              className="text-[11px] text-stone-500 hover:text-stone-800"
            >
              收起
            </button>
          </div>
          <div className="px-3 py-2 text-[11px] text-stone-600">
            id <span className="font-mono">{selected.event.id}</span> · 文章 {selected.articles.length} · 独立来源{' '}
            {selected.event.independentSourceCount} · 首次 {selected.event.firstSeenAt?.slice(0, 16).replace('T', ' ')}
          </div>
          <div className="max-h-64 overflow-auto border-t border-stone-50">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-stone-50 text-stone-500">
                <tr>
                  <th className="px-2 py-1.5 font-medium" />
                  <th className="px-3 py-1.5 font-medium">文章</th>
                  <th className="px-2 py-1.5 font-medium">来源</th>
                  <th className="px-2 py-1.5 font-medium">发布时间</th>
                </tr>
              </thead>
              <tbody>
                {selected.articles.map((article) => (
                  <tr key={article.id} className="border-b border-stone-50 last:border-0">
                    <td className="px-2 py-1.5">
                      <input
                        type="checkbox"
                        checked={splitIds.includes(article.id)}
                        onChange={(changeEvent) => {
                          setSplitIds((current) =>
                            changeEvent.target.checked
                              ? [...current, article.id]
                              : current.filter((id) => id !== article.id),
                          );
                        }}
                      />
                    </td>
                    <td className="max-w-[26rem] truncate px-3 py-1.5 text-stone-700" title={article.title}>
                      {article.url ? (
                        <a href={article.url} target="_blank" rel="noreferrer" className="hover:underline">
                          {article.title}
                        </a>
                      ) : (
                        article.title
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-stone-500">{article.sourceName}</td>
                    <td className="px-2 py-1.5 font-mono text-stone-500">
                      {article.publishedAt ? article.publishedAt.slice(0, 16).replace('T', ' ') : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 px-3 py-2">
            <input
              value={splitTitle}
              onChange={(changeEvent) => setSplitTitle(changeEvent.target.value)}
              placeholder="新事件标题（可留空，取所选第一篇标题）"
              className="w-72 border border-stone-300 px-2 py-1 text-[11px]"
            />
            <button
              onClick={() => void runSplit()}
              disabled={busy || splitIds.length === 0 || splitIds.length >= selected.articles.length}
              className="flex items-center gap-1.5 border border-orange-300 bg-orange-50 px-3 py-1.5 text-[11px] font-bold text-orange-800 hover:bg-orange-100 disabled:opacity-50"
            >
              <Scissors className="h-3 w-3" />
              拆分所选文章为新事件（{splitIds.length}）
            </button>
            <span className="text-[10px] text-stone-500">父事件至少保留一篇；拆分后父事件与子事件都留痕。</span>
          </div>
          <div className="border-t border-stone-100 px-3 py-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1 text-[11px] font-bold text-stone-700">
                <Clock className="h-3 w-3" />
                时间线（{timeline.length} 条，按真实时间升序）
              </div>
              <span className="text-[10px] text-stone-500">
                每条带明确时间来源；原文未给出事件发生时间时不做推测，因此可能没有「事件发生」条目
              </span>
            </div>
            <ul className="mt-1 max-h-56 space-y-0.5 overflow-auto">
              {timeline.map((entry) => (
                <li key={entry.id} className="flex items-baseline gap-2 text-[10px] text-stone-600">
                  <span className="w-32 shrink-0 font-mono text-stone-500">
                    {entry.at.slice(0, 16).replace('T', ' ')}
                  </span>
                  <span
                    className={`shrink-0 border px-1 py-0.5 text-[9px] ${
                      TIMELINE_KIND_STYLES[entry.kind] || 'border-stone-200 bg-stone-50 text-stone-600'
                    }`}
                  >
                    {TIMELINE_KIND_LABELS[entry.kind] || entry.kind}
                  </span>
                  <span className="truncate" title={entry.label}>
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
              {timeline.length === 0 && (
                <li className="text-[10px] text-stone-500">该事件暂无带明确来源的时间条目。</li>
              )}
            </ul>
          </div>
          <div className="border-t border-stone-100 px-3 py-2">
            <div className="flex items-center gap-1 text-[11px] font-bold text-stone-700">
              <Network className="h-3 w-3" />
              主张与证据（{claims.length} 条主张）
            </div>
            <ul className="mt-1 space-y-2">
              {claims.map((claim) => (
                <li key={claim.id} className="border border-stone-100 bg-stone-50/50 px-2 py-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-stone-800">{claim.text}</span>
                    <span className="border border-stone-300 bg-white px-1 py-0.5 text-[10px] text-stone-600">
                      {claim.verdict}
                    </span>
                    <span className="border border-stone-200 bg-stone-100 px-1 py-0.5 text-[10px] text-stone-500">
                      {claim.generatedBy === 'model' ? '模型生成' : '确定性派生'}
                    </span>
                    <span className="font-mono text-[10px] text-stone-400">{claim.evidence.length} 条证据</span>
                  </div>
                  {claim.evidence.length > 0 && (
                    <ul className="mt-1 space-y-1 border-l-2 border-stone-200 pl-2">
                      {claim.evidence.map((evidence) => (
                        <li key={evidence.id} className="text-[10px] leading-4 text-stone-600">
                          <span className="border border-stone-200 bg-white px-1 py-0.5 text-[9px] text-stone-500">
                            {evidence.relation}
                          </span>{' '}
                          {evidence.sourceName}
                          {evidence.sourceUrl && (
                            <>
                              {' · '}
                              <a href={evidence.sourceUrl} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">
                                原文
                              </a>
                            </>
                          )}
                          {evidence.independenceGroup && (
                            <span className="ml-1 font-mono text-[9px] text-stone-400">[{evidence.independenceGroup}]</span>
                          )}
                          {evidence.quote && (
                            <div className="mt-0.5 border-l border-stone-300 pl-1.5 text-stone-500">“{evidence.quote}”</div>
                          )}
                          <div className="mt-0.5 text-[9px] text-stone-400">
                            核验：{evidence.verification}
                            {evidence.note ? ` · ${evidence.note}` : ''}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
              {claims.length === 0 && (
                <li className="text-[10px] text-stone-500">该事件暂无落库主张（部分聚类可能没有可抽取的主张）。</li>
              )}
            </ul>
          </div>
          <div className="border-t border-stone-100 px-3 py-2">
            <div className="flex items-center gap-1 text-[11px] font-bold text-stone-700">
              <Clock className="h-3 w-3" />
              变更留痕（最近 {selected.edits.length} 条）
            </div>
            <ul className="mt-1 space-y-0.5 text-[10px] text-stone-500">
              {selected.edits.map((edit, index) => (
                <li key={`${edit.at}-${index}`}>
                  {edit.at.slice(0, 16).replace('T', ' ')} · {EDIT_LABELS[edit.action] || edit.action} · {edit.actor}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {overrides.length > 0 && (
        <div className="border border-stone-200 bg-white">
          <div className="border-b border-stone-100 px-3 py-2 text-xs font-bold text-stone-800">
            人工决定（最近 {overrides.length} 条，撤销后按派生结果恢复）
          </div>
          <ul className="divide-y divide-stone-50">
            {overrides.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-[11px]">
                <span className="font-mono text-stone-500">#{row.id}</span>
                <span className="text-stone-800">{renameOverride(row)}</span>
                <span className={`border px-1 py-0.5 ${row.active ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-stone-200 bg-stone-100 text-stone-500'}`}>
                  {row.active ? '生效中' : '已撤销'}
                </span>
                <span className="font-mono text-stone-400">{row.createdAt.slice(0, 16).replace('T', ' ')}</span>
                {row.active && (
                  <button
                    onClick={() => void undoOverride(row.id)}
                    disabled={busy}
                    className="ml-auto flex items-center gap-1 border border-stone-300 px-1.5 py-0.5 text-stone-600 hover:bg-stone-50 disabled:opacity-50"
                  >
                    <Undo2 className="h-3 w-3" />
                    撤销
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

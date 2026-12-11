import React, { useEffect, useState } from 'react';
import { X, Network, Loader2 } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useEscapeClose';
import { apiFetch } from '../../utils/apiClient';

interface EntityMentionRow {
  eventId: string;
  title: string;
  role: string;
  seenAt: string | null;
  articleCount: number;
  sourceCount: number;
}

interface EntityRelationEvidenceRow {
  eventId: string;
  title: string;
  seenAt: string | null;
  sourceCount: number;
}

interface EntityRelationRow {
  entityId: string;
  entityName: string;
  coMentionEvents: number;
  status: 'candidate';
  evidenceEventIds: string[];
  evidence?: EntityRelationEvidenceRow[];
}

interface EntityDetailPayload {
  ok: boolean;
  entity: {
    id: string;
    name: string;
    totalMentions: number;
    firstSeenAt: string | null;
    lastSeenAt: string | null;
  };
  mentions: EntityMentionRow[];
  relations: EntityRelationRow[];
  note: string;
}

interface EntityDossierModalProps {
  /** 已知实体 id；为空时按 entityName 在服务端索引里查。 */
  entityId: string;
  entityName?: string;
  onClose: () => void;
  /** 点事件行回到事件库（可选；没有时只读展示）。 */
  onOpenEvent?: (eventId: string) => void;
}

function fmtDay(value: string | null): string {
  if (!value) return '—';
  const text = String(value);
  return text.length >= 10 ? text.slice(0, 10) : text;
}

/**
 * P2 实体档案：列出该实体在已入库事件里的全部提及，以及同事件共现的候选关系。
 * 关系明确标为「未确认」，点事件行可回到事件库核对。
 */
export const EntityDossierModal: React.FC<EntityDossierModalProps> = ({
  entityId,
  entityName,
  onClose,
  onOpenEvent,
}) => {
  const [currentId, setCurrentId] = useState(entityId);
  const [detail, setDetail] = useState<EntityDetailPayload | null>(null);
  const [error, setError] = useState('');
  const [resolving, setResolving] = useState(false);
  useEffect(() => {
    setCurrentId(entityId);
  }, [entityId]);
  // 只拿到名字时，先在服务端实体索引里按明确名称/别名找 id，找不到不猜。
  useEffect(() => {
    if (currentId || !entityName) return;
    let cancelled = false;
    setResolving(true);
    apiFetch(`/api/entities?q=${encodeURIComponent(entityName)}&limit=10`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((payload: { entities?: Array<{ id: string; name: string }> }) => {
        if (cancelled) return;
        const wanted = entityName.trim().toLowerCase();
        const hit = (payload.entities || []).find((item) => item.name.trim().toLowerCase() === wanted);
        if (hit) setCurrentId(hit.id);
        else setError('实体索引里还没有「' + entityName + '」的已入库事件。');
      })
      .catch(() => {
        if (!cancelled) setError('实体档案暂时取不到。');
      })
      .finally(() => {
        if (!cancelled) setResolving(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentId, entityName]);
  useEffect(() => {
    if (!currentId) return;
    let cancelled = false;
    setDetail(null);
    setError('');
    apiFetch(`/api/entities/${encodeURIComponent(currentId)}`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((payload: EntityDetailPayload) => {
        if (!cancelled) setDetail(payload);
      })
      .catch(() => {
        if (!cancelled) setError('实体档案暂时取不到。');
      });
    return () => {
      cancelled = true;
    };
  }, [currentId]);
  useEscapeClose(true, onClose);

  const title = detail?.entity.name || entityName || currentId || '实体';
  const mentions = detail?.mentions || [];
  const relations = detail?.relations || [];

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs" onClick={onClose}>
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-stone-300 bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-stone-200 bg-stone-950 px-4 py-2.5 text-white">
          <div className="flex items-center gap-2">
            <Network className="h-4 w-4 text-indigo-300" />
            <span className="font-serif text-sm font-black">实体档案 · {title}</span>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-stone-300 hover:bg-stone-800 hover:text-white" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {!detail && !error && !resolving && currentId && (
            <div className="flex items-center gap-2 py-8 text-xs text-stone-500">
              <Loader2 className="h-4 w-4 animate-spin" /> 正在取实体档案…
            </div>
          )}
          {resolving && !detail && (
            <div className="flex items-center gap-2 py-8 text-xs text-stone-500">
              <Loader2 className="h-4 w-4 animate-spin" /> 正在匹配实体…
            </div>
          )}
          {error && !detail && <p className="py-6 text-xs text-rose-700">{error}</p>}
          {detail && (
            <>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-stone-600">
                <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5">提及事件 {detail.entity.totalMentions}</span>
                <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5">首次 {fmtDay(detail.entity.firstSeenAt)}</span>
                <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5">最近 {fmtDay(detail.entity.lastSeenAt)}</span>
              </div>

              <div className="mt-3">
                <div className="text-[11px] font-bold text-stone-700">事件提及（{mentions.length} 条，按时间倒序）</div>
                <ul className="mt-1 divide-y divide-stone-100">
                  {mentions.map((row) => (
                    <li key={row.eventId} className="flex items-baseline gap-1.5 py-1 text-[11px] text-stone-600">
                      <span className="w-[4.5rem] shrink-0 font-mono text-[10px] text-stone-500">{fmtDay(row.seenAt)}</span>
                      <span className="shrink-0 rounded border border-stone-200 bg-stone-50 px-1 py-0.5 text-[9px] text-stone-500">
                        {row.role === 'subject' ? '主体' : '提及'}
                      </span>
                      <span className="min-w-0 flex-1">
                        {onOpenEvent ? (
                          <button
                            type="button"
                            className="truncate text-left hover:underline"
                            title={row.title}
                            onClick={() => onOpenEvent(row.eventId)}
                          >
                            {row.title}
                          </button>
                        ) : (
                          <span className="truncate" title={row.title}>{row.title}</span>
                        )}
                      </span>
                      <span className="shrink-0 font-mono text-[9px] text-stone-400">{row.sourceCount} 源</span>
                    </li>
                  ))}
                  {mentions.length === 0 && <li className="py-3 text-[11px] text-stone-500">没有已入库事件的提及。</li>}
                </ul>
              </div>

              {relations.length > 0 && (
                <div className="mt-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-700">
                    同事件共现 <span className="rounded border border-amber-300 bg-amber-50 px-1 py-0.5 text-[9px] font-normal text-amber-900">未确认关系</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {relations.map((relation) => (
                      <button
                        key={relation.entityId}
                        type="button"
                        onClick={() => setCurrentId(relation.entityId)}
                        className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] text-stone-700 hover:border-indigo-300 hover:text-indigo-800"
                        title={`同一事件出现 ${relation.coMentionEvents} 次；共现不代表业务关系`}
                      >
                        {relation.entityName} <span className="font-mono text-stone-400">×{relation.coMentionEvents}</span>
                      </button>
                    ))}
                  </div>
                  {relations.some((relation) => (relation.evidence?.length || 0) > 0) && (
                    <ul className="mt-1.5 space-y-1">
                      {relations
                        .filter((relation) => (relation.evidence?.length || 0) > 0)
                        .slice(0, 4)
                        .map((relation) => (
                          <li key={`evidence-${relation.entityId}`} className="rounded border border-stone-100 bg-stone-50/60 px-2 py-1">
                            <div className="text-[9px] text-stone-500">
                              共现证据：「{title}」×「{relation.entityName}」共现 {relation.coMentionEvents} 次
                            </div>
                            <ul className="mt-0.5">
                              {(relation.evidence || []).map((row) => (
                                <li key={row.eventId} className="flex items-baseline gap-1.5 py-0.5 text-[10px] text-stone-600">
                                  <span className="w-[4.2rem] shrink-0 font-mono text-[9px] text-stone-400">{fmtDay(row.seenAt)}</span>
                                  {onOpenEvent ? (
                                    <button
                                      type="button"
                                      className="min-w-0 flex-1 truncate text-left hover:underline"
                                      title={row.title}
                                      onClick={() => onOpenEvent(row.eventId)}
                                    >
                                      {row.title}
                                    </button>
                                  ) : (
                                    <span className="min-w-0 flex-1 truncate" title={row.title}>{row.title}</span>
                                  )}
                                  <span className="shrink-0 font-mono text-[9px] text-stone-400">{row.sourceCount} 源</span>
                                </li>
                              ))}
                            </ul>
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              )}

              <p className="mt-3 border-t border-stone-100 pt-2 text-[10px] leading-4 text-stone-500">{detail.note}</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

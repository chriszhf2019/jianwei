import React, { useEffect, useMemo, useState } from 'react';
import { Archive, ArrowRight, FileText, FlaskConical, RotateCcw, Trash2 } from 'lucide-react';
import {
  RESEARCH_CASES_CHANGED_EVENT,
  RESEARCH_SIGNAL_LABEL,
  loadResearchCases,
  removeResearchCase,
  updateResearchCase,
  type ResearchCase,
} from '../../utils/researchCase';

interface ResearchCasesPanelProps {
  onOpenEvent?: (eventId: string) => void;
  onOpenArticleById?: (articleId: string) => void;
  /** 研究到可以下注时，去「做判断」写一条可结算的判断 */
  onWriteJudgment?: () => void;
}

/**
 * 研究空间：保存下来的研究案，带问题、事件、证据和未知项。
 * 只显示本机保存的真实内容；没有研究案时不占位置。
 */
export const ResearchCasesPanel: React.FC<ResearchCasesPanelProps> = ({
  onOpenEvent,
  onOpenArticleById,
  onWriteJudgment,
}) => {
  const [cases, setCases] = useState<ResearchCase[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});

  useEffect(() => {
    const read = () => setCases(loadResearchCases());
    read();
    window.addEventListener(RESEARCH_CASES_CHANGED_EVENT, read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener(RESEARCH_CASES_CHANGED_EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, []);

  const active = useMemo(() => cases.filter((item) => item.status === 'active'), [cases]);
  const archived = useMemo(() => cases.filter((item) => item.status === 'archived'), [cases]);
  const visible = showArchived ? archived : active;

  if (cases.length === 0) return null;

  return (
    <section
      id="research-space"
      aria-label="研究空间"
      className="rounded-xl border-2 border-stone-800 bg-white scroll-mt-20"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-5 w-5 text-emerald-600" />
          <h3 className="text-base font-serif font-black text-stone-950">研究空间</h3>
          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
            进行中 {active.length}
          </span>
          {archived.length > 0 && (
            <button
              type="button"
              onClick={() => setShowArchived((value) => !value)}
              className="text-[11px] font-serif font-bold text-stone-500 underline decoration-dotted underline-offset-2 hover:text-stone-900"
            >
              {showArchived ? `回到进行中（${active.length}）` : `已归档 ${archived.length}`}
            </button>
          )}
        </div>
        <span className="text-[10px] text-stone-400">
          从情报中心的「开始研究」带过来 · 保存在本机浏览器
        </span>
      </div>

      {visible.length === 0 ? (
        <p className="px-4 py-4 text-xs text-stone-500">
          还没有{showArchived ? '归档' : '进行中'}的研究案。
        </p>
      ) : (
        <ul className="divide-y divide-stone-200">
          {visible.map((caseItem) => {
            const noteValue = noteDraft[caseItem.id] ?? caseItem.notes;
            return (
              <li key={caseItem.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="rounded border border-stone-300 bg-stone-50 px-1.5 py-0.5 font-serif font-bold text-stone-600">
                    {RESEARCH_SIGNAL_LABEL[caseItem.signalType]}
                  </span>
                  <span className="font-mono text-stone-400">
                    建于 {caseItem.createdAt.slice(0, 10)} · {caseItem.articleIds.length} 篇 · {caseItem.sources.length} 个信源
                  </span>
                  {caseItem.unknowns.length > 0 && (
                    <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-serif font-bold text-amber-900">
                      待核验 {caseItem.unknowns.length}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm font-serif font-black leading-snug text-stone-950">{caseItem.title}</p>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-stone-700">
                  <span className="font-serif font-bold text-stone-500">研究问题：</span>
                  {caseItem.question}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-500">
                  <span>
                    <span className="font-serif font-bold">为什么：</span>
                    {caseItem.explanation.why}
                  </span>
                  <span>
                    <span className="font-serif font-bold text-amber-700">还缺：</span>
                    {caseItem.explanation.missing}
                  </span>
                </div>

                <details className="mt-1.5 text-[11px] text-stone-600">
                  <summary className="cursor-pointer font-serif font-bold text-stone-500">
                    下一步与研究记录（{caseItem.evidence.length} 条证据）
                  </summary>
                  <p className="mt-1">
                    <span className="font-serif font-bold text-sky-700">下一步：</span>
                    {caseItem.explanation.next}
                  </p>
                  {caseItem.evidence.length > 0 && (
                    <ul className="mt-1 space-y-0.5">
                      {caseItem.evidence.slice(0, 5).map((item) => (
                        <li key={`${item.articleId}-${item.title}`} className="line-clamp-1">
                          <span className="font-mono text-stone-400">{item.publishedAt.slice(5, 10) || '—'}</span>
                          <span className="mx-1 text-stone-300">·</span>
                          {item.sourceName || '未知来源'}：{onOpenArticleById && item.articleId ? (
                            <button
                              type="button"
                              onClick={() => onOpenArticleById(item.articleId)}
                              className="text-left underline decoration-dotted underline-offset-2 hover:text-stone-900"
                            >
                              {item.title}
                            </button>
                          ) : (
                            item.title
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-1.5">
                    <textarea
                      value={noteValue}
                      onChange={(event) =>
                        setNoteDraft((current) => ({ ...current, [caseItem.id]: event.target.value }))
                      }
                      rows={2}
                      placeholder="记下这一轮查到的结论、下次要看什么…"
                      className="w-full resize-none rounded-lg border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-[12px] leading-relaxed text-stone-800 focus:border-stone-800 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => updateResearchCase(caseItem.id, { notes: noteValue })}
                      className="mt-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-serif font-bold text-stone-600 hover:border-stone-800"
                    >
                      保存记录
                    </button>
                  </div>
                </details>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {caseItem.eventId && onOpenEvent && (
                    <button
                      type="button"
                      onClick={() => onOpenEvent(caseItem.eventId as string)}
                      className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-serif font-bold text-stone-600 hover:border-stone-800 hover:text-stone-900"
                    >
                      <FileText className="h-3 w-3" />
                      打开事件档案 <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof navigator === 'undefined' || !navigator.clipboard) return;
                      void navigator.clipboard.writeText(caseItem.question);
                    }}
                    className="rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-serif font-bold text-stone-500 hover:border-stone-600"
                  >
                    复制问题
                  </button>
                  {onWriteJudgment && (
                    <button
                      type="button"
                      onClick={onWriteJudgment}
                      className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-serif font-bold text-emerald-900 hover:border-emerald-600"
                      title="研究到可以下注时，把结论写成到期可结算的判断"
                    >
                      去写判断
                    </button>
                  )}
                  {caseItem.status === 'active' ? (
                    <button
                      type="button"
                      onClick={() => updateResearchCase(caseItem.id, { status: 'archived' })}
                      className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-serif font-bold text-stone-500 hover:border-stone-600"
                    >
                      <Archive className="h-3 w-3" />
                      归档
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => updateResearchCase(caseItem.id, { status: 'active' })}
                        className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-serif font-bold text-stone-500 hover:border-stone-600"
                      >
                        <RotateCcw className="h-3 w-3" />
                        恢复
                      </button>
                      <button
                        type="button"
                        onClick={() => removeResearchCase(caseItem.id)}
                        className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-serif font-bold text-red-700 hover:border-red-500"
                      >
                        <Trash2 className="h-3 w-3" />
                        删除
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, FlaskConical, X } from 'lucide-react';
import {
  RESEARCH_SIGNAL_LABEL,
  createResearchCaseFromDraft,
  findResearchCaseForEvent,
  saveResearchCase,
  type ResearchCase,
  type ResearchCaseDraft,
} from '../../utils/researchCase';

interface ResearchCaseModalProps {
  draft: ResearchCaseDraft | null;
  onClose: () => void;
  onOpenSpace: () => void;
}

/**
 * 「开始研究」：确认研究问题并保存到研究空间。
 * 草稿里的每条上下文都来自真实事件/文章字段，不补编内容。
 */
export const ResearchCaseModal: React.FC<ResearchCaseModalProps> = ({
  draft,
  onClose,
  onOpenSpace,
}) => {
  const [question, setQuestion] = useState('');
  const [saved, setSaved] = useState<ResearchCase | null>(null);
  const [existing, setExisting] = useState<ResearchCase | null>(null);

  useEffect(() => {
    if (!draft) return;
    setQuestion(draft.question);
    setSaved(null);
    setExisting(draft.eventId ? findResearchCaseForEvent(draft.eventId) || null : null);
  }, [draft]);

  useEffect(() => {
    if (!draft) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, onClose]);

  if (!draft) return null;

  const start = () => {
    const finalQuestion = question.trim() || draft.question;
    const caseItem = createResearchCaseFromDraft({ ...draft, question: finalQuestion });
    saveResearchCase(caseItem);
    setSaved(caseItem);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-stone-950/60 p-3 sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="开始研究"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border-2 border-stone-800 bg-[#FAF8F5] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b-2 border-stone-900 bg-stone-900 px-5 py-4 text-stone-100">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-emerald-400">
              <FlaskConical className="h-3.5 w-3.5" />
              开始研究 · {RESEARCH_SIGNAL_LABEL[draft.signalType]}
            </div>
            <h2 className="mt-1 line-clamp-2 font-serif text-lg font-black leading-snug text-white">
              {draft.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="shrink-0 rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div>
            <label htmlFor="research-question" className="text-[11px] font-serif font-bold uppercase tracking-wider text-stone-500">
              我要弄清的研究问题
            </label>
            <textarea
              id="research-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              rows={2}
              className="mt-1 w-full resize-none rounded-lg border border-stone-300 bg-white px-3 py-2 font-serif text-sm leading-relaxed text-stone-900 focus:border-stone-900 focus:outline-none"
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">涉及事件</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-stone-900">
                {draft.eventIds.length > 0 ? `${draft.eventIds.length} 个` : '共现候选'}
              </div>
            </div>
            <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">文章 / 信源</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-stone-900">
                {draft.articleIds.length} 篇 · {draft.sources.length} 个信源
              </div>
            </div>
            <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">时间范围（按发布）</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-stone-900">
                {draft.timeRange
                  ? `${draft.timeRange.from.slice(5, 10)} → ${draft.timeRange.to.slice(5, 10)}`
                  : '未标时间'}
              </div>
            </div>
          </div>

          <div className="space-y-1.5 rounded-lg border border-stone-200 bg-white px-3 py-2.5 text-[12px] leading-relaxed">
            <p>
              <span className="font-serif font-bold text-stone-500">为什么出现：</span>
              <span className="text-stone-800">{draft.explanation.why}</span>
            </p>
            <p>
              <span className="font-serif font-bold text-amber-700">还缺什么：</span>
              <span className="text-stone-800">{draft.explanation.missing}</span>
            </p>
            <p>
              <span className="font-serif font-bold text-sky-700">下一步：</span>
              <span className="text-stone-800">{draft.explanation.next}</span>
            </p>
          </div>

          {draft.evidence.length > 0 && (
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">
                随研究一起保存的证据（{draft.evidence.length} 篇，最多 12 篇）
              </div>
              <ul className="mt-1 space-y-1">
                {draft.evidence.slice(0, 4).map((item) => (
                  <li key={`${item.articleId}-${item.title}`} className="line-clamp-1 text-[12px] text-stone-700">
                    <span className="font-mono text-stone-400">{item.publishedAt.slice(5, 10) || '—'}</span>
                    <span className="mx-1 text-stone-300">·</span>
                    {item.sourceName || '未知来源'}：{item.title}
                  </li>
                ))}
                {draft.evidence.length > 4 && (
                  <li className="text-[11px] text-stone-400">另有 {draft.evidence.length - 4} 篇，保存后可在研究空间查看</li>
                )}
              </ul>
            </div>
          )}

          {existing && !saved && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
              这个事件已经有一个进行中的研究案，继续保存会新建一份，两份都保留。
            </p>
          )}

          {saved ? (
            <div className="flex flex-col gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex items-center gap-1.5 text-sm font-serif font-bold text-emerald-900">
                <CheckCircle2 className="h-4 w-4" />
                已存入研究空间，问题和证据都带过去了
              </span>
              <button
                type="button"
                onClick={onOpenSpace}
                className="inline-flex items-center gap-1 self-start rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-serif font-bold text-white hover:bg-[#E3120B] sm:self-auto"
              >
                去研究空间继续 <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-stone-200 pt-3">
              <span className="mr-auto text-[10px] text-stone-400">研究案保存在本机浏览器，不上传服务器</span>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-serif font-bold text-stone-600 hover:border-stone-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={start}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E3120B] px-3.5 py-1.5 text-xs font-serif font-bold text-white hover:bg-red-700"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                保存并开始研究
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

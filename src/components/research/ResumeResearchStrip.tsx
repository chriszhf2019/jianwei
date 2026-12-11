import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, FlaskConical, RefreshCw } from 'lucide-react';
import {
  RESEARCH_CASES_CHANGED_EVENT,
  loadResearchCases,
  type ResearchCase,
} from '../../utils/researchCase';

interface ResumeResearchStripProps {
  onOpenSpace: () => void;
  onOpenEvent?: (eventId: string) => void;
}

/**
 * 回访时先把上次没做完的研究案递到手上。
 * 只读本机保存的真实研究案；没有就不占位置。
 */
export const ResumeResearchStrip: React.FC<ResumeResearchStripProps> = ({ onOpenSpace, onOpenEvent }) => {
  const [cases, setCases] = useState<ResearchCase[]>([]);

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

  const latest = useMemo(() => {
    const active = cases.filter((item) => item.status === 'active');
    if (active.length === 0) return null;
    return [...active].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  }, [cases]);

  const activeCount = cases.filter((item) => item.status === 'active').length;

  if (!latest) return null;

  return (
    <section
      aria-label="继续上次研究"
      className="mb-4 rounded-xl border border-emerald-300 bg-emerald-50/60 px-4 py-3 sm:mb-5"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            <span className="inline-flex items-center gap-1 font-serif font-bold text-emerald-800">
              <FlaskConical className="h-3.5 w-3.5" />
              继续上次研究
            </span>
            <span className="rounded bg-white px-1.5 py-0.5 font-mono text-emerald-700">
              进行中 {activeCount}
            </span>
            <span className="font-mono text-stone-500">
              更新于 {latest.updatedAt.slice(0, 10)} · {latest.evidence.length} 条证据 · {latest.sources.length} 个信源
            </span>
          </div>
          <p className="mt-1 line-clamp-2 font-serif text-sm font-black text-stone-950">{latest.title}</p>
          <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-stone-700">{latest.question}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
          {latest.eventId && onOpenEvent && (
            <button
              type="button"
              onClick={() => onOpenEvent(latest.eventId as string)}
              className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] font-serif font-bold text-emerald-900"
            >
              打开事件
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSpace}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-800 px-3 py-1.5 text-[11px] font-serif font-bold text-white hover:bg-emerald-900"
          >
            <RefreshCw className="h-3 w-3" />
            接着研究
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      </div>
    </section>
  );
};

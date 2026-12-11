import React, { useMemo } from 'react';
import { CheckCircle2, CircleDashed, CircleAlert } from 'lucide-react';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { checklistSummary, judgmentChecklist, type CheckStatus } from '../../utils/judgmentChecklist';

interface JudgmentChecklistProps {
  bundle: EventBundle;
}

const STATUS_META: Record<CheckStatus, { label: string; cls: string; icon: React.ReactNode }> = {
  ready: {
    label: '已做',
    cls: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    icon: <CheckCircle2 className="h-3 w-3" />,
  },
  partial: {
    label: '部分',
    cls: 'border-amber-200 bg-amber-50 text-amber-900',
    icon: <CircleAlert className="h-3 w-3" />,
  },
  missing: {
    label: '缺',
    cls: 'border-stone-200 bg-stone-100 text-stone-600',
    icon: <CircleDashed className="h-3 w-3" />,
  },
};

/**
 * 判断清单：把「凭什么是这个结论」拆成六件可检查的事。
 * 只显示有没有做，不给结论打分；缺项就是下一步该研究的问题。
 */
export const JudgmentChecklist: React.FC<JudgmentChecklistProps> = ({ bundle }) => {
  const items = useMemo(() => judgmentChecklist(bundle), [bundle]);
  const summary = checklistSummary(items);

  return (
    <section aria-label="判断清单" className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h4 className="text-[12.5px] font-serif font-black text-stone-900">判断清单 · 六项有没有做</h4>
        <span className="font-mono text-[12px] text-stone-400">
          已做 {summary.ready} · 部分 {summary.partial} · 缺 {summary.missing}
        </span>
      </div>
      <p className="mt-0.5 text-[12px] leading-snug text-stone-400">
        只检查步骤有没有做，不评价结论对错；缺的项就是下一步要研究的问题。
      </p>
      <ul className="mt-1.5 grid grid-cols-1 gap-1 sm:grid-cols-2">
        {items.map((item) => {
          const meta = STATUS_META[item.status];
          return (
            <li key={item.id} className="rounded-lg border border-stone-100 bg-stone-50/60 px-2 py-1.5">
              <div className="flex items-center gap-1.5">
                <span className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.5 text-[10.5px] font-serif font-bold ${meta.cls}`}>
                  {meta.icon}
                  {meta.label}
                </span>
                <span className="text-[12.5px] font-serif font-bold text-stone-800">{item.label}</span>
              </div>
              <p className="mt-0.5 text-[12px] leading-snug text-stone-600">{item.detail}</p>
              {item.status !== 'ready' && (
                <p className="mt-0.5 text-[12px] leading-snug text-amber-800">下一步：{item.next}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

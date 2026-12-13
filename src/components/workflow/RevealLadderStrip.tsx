import React, { useMemo } from 'react';
import { ArrowRight, HelpCircle, Lock, Search } from 'lucide-react';
import type { EventBundle } from '../../utils/decisionWorkflow';
import type { EvidenceAssessment } from '../../utils/evidenceGrade';
import { REVEAL_STATE_LABEL, revealLadder, type RevealState } from '../../utils/revealLadder';

/**
 * 案卷的「揭开到第几层」阶梯。
 *
 * 判据全在 utils/revealLadder.ts（纯函数、可单测），这里只负责呈现：
 * 三层状态各有明确外观，**查不到（empty）刻意不用琥珀色**——
 * 琥珀是"差一步就能推进"的颜色，把"还不知道"涂成琥珀就等于假装还有进度可刷。
 *
 * 动作词沿用缺口词表（查来源 / 核对原文 / 记下判断），落点与事件卡上的
 * 缺口提示一致：证据画布里有逐条「核验」按钮，判断走画布里的判断流程。
 */
const STATE_CLS: Record<RevealState, { chip: string; dot: string; icon: React.ReactNode }> = {
  done: {
    chip: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    dot: 'bg-emerald-500',
    icon: <Lock className="h-3 w-3" />,
  },
  actionable: {
    chip: 'border-amber-200 bg-amber-50 text-amber-900',
    dot: 'bg-amber-400',
    icon: <Search className="h-3 w-3" />,
  },
  empty: {
    chip: 'border-stone-200 bg-stone-100 text-stone-500',
    dot: 'bg-stone-300',
    icon: <HelpCircle className="h-3 w-3" />,
  },
};

interface RevealLadderStripProps {
  bundle: EventBundle;
  grade: EvidenceAssessment;
  /** 用户是否已在这件事上留下判断（未知就留空，第 5 层会如实说"还没记"） */
  judged?: boolean;
  onOpenJudgment?: () => void;
  onOpenEvent?: () => void;
}

export const RevealLadderStrip: React.FC<RevealLadderStripProps> = ({
  bundle,
  grade,
  judged,
  onOpenJudgment,
  onOpenEvent,
}) => {
  const ladder = useMemo(
    () =>
      revealLadder({
        bundle,
        independentSources: grade.independentSources,
        contested: grade.contested,
        judged,
      }),
    [bundle, grade.independentSources, grade.contested, judged]
  );

  return (
    <section aria-label="揭开进度" className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-serif font-black text-stone-900">
          一层层揭开
          <span className="font-mono text-[11.5px] font-normal text-stone-400">
            已揭开到第 {ladder.depth}/{ladder.total} 层
            {ladder.holes.length > 0 && (
              <span className="ml-1 text-amber-700">（第 {ladder.holes.join('、')} 层还缺）</span>
            )}
          </span>
        </span>
        <span className="inline-flex items-center gap-1" aria-hidden>
          {ladder.steps.map((step) => (
            <span
              key={step.key}
              title={`第 ${step.no} 层 · ${step.question} · ${REVEAL_STATE_LABEL[step.state]}`}
              className={`h-2 w-2 rounded-full ${STATE_CLS[step.state].dot}`}
            />
          ))}
        </span>
      </div>

      <ol className="mt-1.5 space-y-1.5">
        {ladder.steps.map((step) => {
          const tone = STATE_CLS[step.state];
          return (
            <li
              key={step.key}
              className={`rounded-lg border px-2 py-1.5 ${
                step.state === 'done' ? 'border-stone-200 bg-[#FAF8F5]' : 'border-stone-200 bg-white'
              }`}
            >
              <div className="flex items-start gap-1.5">
                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-stone-900 font-mono text-[10.5px] text-white">
                  {step.no}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-serif font-bold leading-snug text-stone-900">
                    {step.question}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-stone-600">{step.finding}</span>
                  {step.detail && (
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-stone-400">{step.detail}</span>
                  )}
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-serif font-bold ${tone.chip}`}
                >
                  {tone.icon}
                  {REVEAL_STATE_LABEL[step.state]}
                </span>
              </div>
              {step.state === 'actionable' && (
                <button
                  type="button"
                  onClick={step.action === '记下判断' ? onOpenJudgment : onOpenEvent}
                  className="mt-1 inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[12px] font-serif font-bold text-amber-900 hover:border-amber-400"
                  title={
                    step.action === '记下判断'
                      ? '进入事件画布，把这条判断记进判断账本'
                      : '在证据画布里逐条核验原文（含引文比对按钮）'
                  }
                >
                  {step.action}
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
            </li>
          );
        })}
      </ol>

      <p className="mt-1.5 text-[11.5px] leading-relaxed text-stone-400">
        「已揭开到第 N 层」指查到的最深一层，中间缺的层照样标出来，不因为查到了后面就抹掉前面的缺口；
        「查不到」是这一层没有可推进的动作，不是还没点 —— 把它画成进度就是造假。
      </p>
    </section>
  );
};

import React, { useEffect, useState } from 'react';
import { ThumbsUp } from 'lucide-react';
import {
  SIGNAL_FEEDBACK_CHANGED_EVENT,
  SIGNAL_VERDICT_LABEL,
  loadSignalFeedback,
  toggleSignalFeedback,
  type SignalVerdict,
} from '../../utils/signalFeedback';

interface SignalFeedbackBarProps {
  /** 同一信号的稳定键，如 pair:<id> 或 event:<eventId> */
  signalKey: string;
  /** 深色背景上使用 */
  tone?: 'light' | 'dark';
  compact?: boolean;
}

const VERDICTS: SignalVerdict[] = ['valuable', 'irrelevant', 'duplicate', 'weak_evidence', 'false_link'];

/**
 * 信号反馈条：把「这条信号有没有用」记在本机。
 * 文案如实说明反馈只保存在本机，不假装已经回传模型。
 */
export const SignalFeedbackBar: React.FC<SignalFeedbackBarProps> = ({
  signalKey,
  tone = 'light',
  compact = false,
}) => {
  const [current, setCurrent] = useState<SignalVerdict | null>(null);

  useEffect(() => {
    const read = () => setCurrent(loadSignalFeedback()[signalKey]?.verdict || null);
    read();
    window.addEventListener(SIGNAL_FEEDBACK_CHANGED_EVENT, read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener(SIGNAL_FEEDBACK_CHANGED_EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, [signalKey]);

  const dark = tone === 'dark';

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center gap-1 text-[11px] font-serif font-bold ${
          dark ? 'text-stone-400' : 'text-stone-500'
        }`}
      >
        <ThumbsUp className="h-3 w-3" />
        这条信号
      </span>
      {VERDICTS.map((verdict) => {
        const selected = current === verdict;
        return (
          <button
            key={verdict}
            type="button"
            aria-pressed={selected}
            onClick={() => setCurrent(toggleSignalFeedback(signalKey, verdict)[signalKey]?.verdict || null)}
            className={`rounded border px-1.5 py-0.5 text-[11px] font-serif transition-colors ${
              selected
                ? verdict === 'valuable'
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500 bg-amber-500/15 text-amber-300'
                : dark
                  ? 'border-stone-700 text-stone-400 hover:border-stone-500 hover:text-stone-200'
                  : 'border-stone-300 text-stone-600 hover:border-stone-600 hover:text-stone-900'
            }`}
            title={selected ? '再点一次撤回' : '记下你的评价（只保存在本机）'}
          >
            {SIGNAL_VERDICT_LABEL[verdict]}
          </button>
        );
      })}
      {!compact && (
        <span className={`text-[10px] ${dark ? 'text-stone-600' : 'text-stone-400'}`}>
          只保存在本机，用来回看哪些信号被证明没用
        </span>
      )}
    </div>
  );
};

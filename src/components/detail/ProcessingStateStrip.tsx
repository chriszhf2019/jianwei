import React, { useEffect, useState } from 'react';
import { Check, Circle, Loader2, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';

interface StageRow {
  key: string;
  label: string;
  done: boolean;
  basis: string;
}

interface ArticleProcessingState {
  stage: string;
  stageIndex: number;
  stages: StageRow[];
  blockedAt: string | null;
  blockedReason: string;
  nextAction: string;
  retryable: boolean;
}

/**
 * 文章详情页的处理状态条：这一篇现在走到哪一级、依据是什么、卡在哪。
 * 数据来自 /api/processing/article/:id（与情报中心同一套推导规则）。
 */
export const ProcessingStateStrip: React.FC<{ articleId: string; compact?: boolean }> = ({ articleId, compact }) => {
  const [state, setState] = useState<ArticleProcessingState | null>(null);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryNote, setRetryNote] = useState('');

  const load = React.useCallback(async () => {
    try {
      const res = await apiFetch(`/api/processing/article/${encodeURIComponent(articleId)}`);
      const data = await res.json();
      if (data?.ok && data.article?.state) {
        setState(data.article.state as ArticleProcessingState);
        setFailed(false);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    }
  }, [articleId]);

  useEffect(() => {
    void load();
  }, [load]);

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryNote('');
    try {
      const res = await apiFetch('/api/processing/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ articleId }),
      });
      const data = await res.json();
      setRetryNote(String(data?.message || (data?.ok ? '已完成。' : '抓取失败。')));
      if (data?.ok) await load();
    } catch {
      setRetryNote('抓取请求失败，请稍后再试。');
    } finally {
      setRetrying(false);
    }
  };

  if (failed) return null;
  if (!state) {
    return (
      <div className="flex items-center gap-1.5 font-mono text-[10px] text-stone-400">
        <Loader2 className="w-3 h-3 animate-spin" /> 读取处理状态…
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1" title={`卡在「${state.blockedReason || '无'}」；下一步：${state.nextAction}`}>
        <span className="font-mono text-[10px] text-stone-500 mr-1">处理状态</span>
        {state.stages.map((stage, index) => (
          <span
            key={stage.key}
            title={`${stage.label}${stage.done ? `：${stage.basis}` : '：未达成'}`}
            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border font-mono text-[10px] ${
              stage.done
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : index === state.stageIndex + 1
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-stone-200 bg-stone-50 text-stone-400'
            }`}
          >
            {stage.done ? <Check className="w-2.5 h-2.5" /> : <Circle className="w-2.5 h-2.5" />}
            {stage.label}
          </span>
        ))}
        {state.retryable && (
          <button
            type="button"
            onClick={() => void retry()}
            disabled={retrying}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-stone-800 bg-stone-900 text-white font-mono text-[10px] hover:bg-stone-700 disabled:opacity-50"
            title="重新抓取原文正文（只补正文，不做 AI 分析）"
          >
            {retrying ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <RefreshCw className="w-2.5 h-2.5" />}
            {retrying ? '抓取中' : '补正文'}
          </button>
        )}
      </div>
      {!compact && state.blockedReason && (
        <p className="font-mono text-[10px] text-stone-500 leading-relaxed">
          卡在「{state.blockedAt ? state.stages.find((s) => s.key === state.blockedAt)?.label : ''}」：{state.blockedReason}。下一步：{state.nextAction}
        </p>
      )}
      {retryNote && <p className="font-mono text-[10px] text-stone-700">{retryNote}</p>}
    </div>
  );
};

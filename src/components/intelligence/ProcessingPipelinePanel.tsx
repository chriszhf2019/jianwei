import React, { useCallback, useEffect, useState } from 'react';
import { GitBranch, RefreshCw, Loader2, AlertTriangle, CheckCircle2, Circle } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';

interface SummaryStage {
  key: string;
  label: string;
  hint: string;
  nextAction: string;
  count: number;
  reachedCount: number;
}

interface ProcessingSummary {
  generatedAt: string;
  totalArticles: number;
  stages: SummaryStage[];
  rssOnlyCount: number;
  crossSourceCount: number;
  note: string;
}

interface QueueItem {
  id: string;
  title: string;
  sourceName: string;
  publishedAt: string | null;
  sourceUrl: string;
  stageLabel: string;
  blockedReason: string;
  retryable: boolean;
}

interface ProcessingPipelinePanelProps {
  onOpenArticleById?: (id: string) => void;
}

/**
 * 处理流水线（3.0.2）：把七级处理状态摆在明面上——
 * 每一级有多少篇、卡住的文章是什么、能不能一键补正文。
 * 所有数字来自 /api/processing/summary 的实时推导，不使用估算。
 */
export const ProcessingPipelinePanel: React.FC<ProcessingPipelinePanelProps> = ({ onOpenArticleById }) => {
  const [summary, setSummary] = useState<ProcessingSummary | null>(null);
  const [loadError, setLoadError] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [totalPending, setTotalPending] = useState(0);
  const [coolingDown, setCoolingDown] = useState(0);
  const [shortBody, setShortBody] = useState(0);
  const [queueNote, setQueueNote] = useState('');
  const [retryingId, setRetryingId] = useState<string>('');
  const [retryMessage, setRetryMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string>('');
  const batchStopRef = React.useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [summaryRes, queueRes] = await Promise.all([
        apiFetch('/api/processing/summary'),
        apiFetch('/api/processing/queue?limit=12'),
      ]);
      const summaryData = await summaryRes.json();
      if (summaryData?.ok && summaryData.summary) {
        setSummary(summaryData.summary as ProcessingSummary);
      } else {
        setLoadError(String(summaryData?.message || '处理状态暂时读不出来。'));
      }
      const queueData = await queueRes.json();
      if (queueData?.ok) {
        setQueue(Array.isArray(queueData.items) ? queueData.items : []);
        setTotalPending(Number(queueData.totalPending || 0));
        setCoolingDown(Number(queueData.coolingDown || 0));
        setShortBody(Number(queueData.shortBody || 0));
        setQueueNote(String(queueData.note || ''));
      }
    } catch {
      setLoadError('处理状态暂时读不出来（网络或服务未响应）。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const retry = async (item: QueueItem) => {
    if (retryingId) return;
    setRetryingId(item.id);
    setRetryMessage(null);
    try {
      const res = await apiFetch('/api/processing/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ articleId: item.id }),
      });
      const data = await res.json();
      setRetryMessage({ ok: Boolean(data?.ok), text: String(data?.message || (data?.ok ? '已完成。' : '抓取失败。')) });
      if (data?.ok) await load();
    } catch {
      setRetryMessage({ ok: false, text: '抓取请求失败，请稍后再试。' });
    } finally {
      setRetryingId('');
    }
  };

  // 批量补正文：前端按小批次循环调用，每批最多 5 篇、服务端 40 秒预算；
  // 随时可停，单批失败不中断，结束后统一刷新统计。
  const runBatch = async () => {
    if (batchRunning) return;
    batchStopRef.current = false;
    setBatchRunning(true);
    setRetryMessage(null);
    let ok = 0;
    let failed = 0;
    let rounds = 0;
    try {
      while (!batchStopRef.current && rounds < 20) {
        rounds += 1;
        const res = await apiFetch('/api/processing/backfill', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ limit: 5, budgetMs: 40000 }),
        });
        const data = await res.json();
        if (!data?.ok) {
          setBatchProgress(`第 ${rounds} 批失败：${String(data?.message || '服务未响应')}`);
          break;
        }
        ok += Number(data.succeeded || 0);
        failed += Number(data.failed || 0);
        setBatchProgress(`已处理 ${ok + failed} 篇：成功 ${ok}，失败 ${failed}，队列剩余约 ${Number(data.remaining || 0).toLocaleString()} 篇`);
        if (!data.attempted || Number(data.remaining || 0) <= 0) break;
      }
    } catch {
      setBatchProgress(`已处理 ${ok + failed} 篇（成功 ${ok}），请求中断。`);
    } finally {
      setBatchRunning(false);
      await load();
      setRetryMessage({
        ok: ok > 0,
        text: `批量补正文结束：成功 ${ok} 篇，失败 ${failed} 篇${batchStopRef.current ? '（已手动停止）' : ''}。`,
      });
    }
  };

  const maxCount = Math.max(...(summary?.stages.map((stage) => stage.count) || [1]), 1);

  return (
    <div className="bg-white border-2 border-stone-800 rounded-xl p-6 shadow-xs font-sans space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-stone-200 pb-3">
        <div className="flex items-start space-x-2">
          <GitBranch className="w-5 h-5 text-indigo-600 mt-0.5" />
          <div>
            <h3 className="text-base font-serif font-bold text-stone-950">处理流水线 · 七级状态</h3>
            <p className="text-xs text-stone-500">
              采集 → 正文 → 事实 → 来源 → 核验 → 解读 → 建档，每一级都按真实数据判定；没有完成的不会显示为「已完成」。
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 text-xs font-serif font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          刷新
        </button>
      </div>

      {loadError && (
        <div className="flex items-center gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
          <AlertTriangle className="w-4 h-4" />
          <span>{loadError}</span>
        </div>
      )}

      {summary && (
        <>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px] font-mono text-stone-600">
            <span>文章总数 <b className="text-stone-900">{summary.totalArticles.toLocaleString()}</b></span>
            <span>仅 RSS 摘要 <b className="text-amber-800">{summary.rssOnlyCount.toLocaleString()}</b></span>
            <span>至少两个独立来源 <b className="text-emerald-800">{summary.crossSourceCount.toLocaleString()}</b></span>
            <span className="text-stone-400">更新于 {new Date(summary.generatedAt).toLocaleTimeString('zh-CN', { hour12: false })}</span>
          </div>

          <ol className="space-y-2">
            {summary.stages.map((stage, index) => (
              <li key={stage.key} className="grid grid-cols-[auto_1fr_5.5rem] items-center gap-3">
                <div className="flex items-center gap-2 w-28">
                  {stage.count > 0 && stage.key !== 'collected' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : index === 0 ? (
                    <Circle className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-stone-300 shrink-0" />
                  )}
                  <span className={`text-xs font-serif font-bold ${stage.key === 'collected' ? 'text-stone-700' : 'text-stone-900'}`} title={stage.hint}>
                    {stage.label}
                  </span>
                </div>
                <div className="h-2.5 bg-stone-100 rounded-full overflow-hidden" title={`${stage.hint}｜卡在这一级的文章 ${stage.count} 篇`}>
                  <div
                    className={`h-full rounded-full ${index === 0 ? 'bg-amber-400' : index >= 5 ? 'bg-emerald-500' : 'bg-indigo-400'}`}
                    style={{ width: `${Math.max(1, Math.round((stage.count / maxCount) * 100))}%` }}
                  />
                </div>
                <div className="text-right text-[11px] font-mono text-stone-600">
                  <b className="text-stone-900">{stage.count.toLocaleString()}</b> 篇
                  <span className="text-stone-400"> · 累计 {stage.reachedCount.toLocaleString()}</span>
                </div>
              </li>
            ))}
          </ol>

          <p className="text-[11px] text-stone-500 font-mono leading-relaxed">
            「篇」= 当前停留在这一级的文章数；「累计」= 至少达到这一级的文章数。
            {summary.note}
          </p>
        </>
      )}

      <div className="border-t border-stone-200 pt-4 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-serif font-bold text-stone-900">
            待补正文队列
            {totalPending > 0 && <span className="ml-2 text-[11px] font-mono text-amber-800">共 {totalPending.toLocaleString()} 篇</span>}
            {coolingDown > 0 && (
              <span className="ml-1 text-[11px] font-mono text-stone-500">（{coolingDown.toLocaleString()} 篇抓取失败，24 小时内不重试）</span>
            )}
            {shortBody > 0 && (
              <span className="ml-1 text-[11px] font-mono text-stone-500">（{shortBody.toLocaleString()} 篇快讯正文过短，按「不适用」归档，不再排队）</span>
            )}
          </h4>
          {queueNote && <span className="text-[10px] text-stone-500 font-mono">{queueNote}</span>}
        </div>

        {totalPending > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            {batchRunning ? (
              <button
                type="button"
                onClick={() => {
                  batchStopRef.current = true;
                  setBatchProgress((prev) => `${prev}（正在停止…）`);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400 bg-amber-50 text-amber-900 font-serif font-bold hover:bg-amber-100"
              >
                <AlertTriangle className="w-3 h-3" /> 停止
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runBatch()}
                disabled={loading || Boolean(retryingId)}
                title="按队列顺序逐篇抓取原文正文；每批 5 篇、串行执行，可随时停止"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-700 bg-indigo-700 text-white font-serif font-bold hover:bg-indigo-600 disabled:opacity-40"
              >
                <RefreshCw className="w-3 h-3" /> 批量补正文（每次最多 100 篇）
              </button>
            )}
            {batchProgress && <span className="text-stone-600">{batchProgress}</span>}
          </div>
        )}

        {retryMessage && (
          <div
            className={`text-xs rounded-lg px-3 py-2 border ${
              retryMessage.ok
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-amber-50 border-amber-300 text-amber-900'
            }`}
          >
            {retryMessage.text}
          </div>
        )}

        {loading && !summary ? (
          <p className="text-xs text-stone-500">正在读取处理状态（全库推导需要几秒）…</p>
        ) : queue.length === 0 ? (
          <p className="text-xs text-stone-500">没有卡在「已采集」的文章。</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {queue.map((item) => (
              <li key={item.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onOpenArticleById?.(item.id)}
                    className="text-left text-[13px] font-serif font-bold text-stone-900 hover:text-[#0284C7] line-clamp-1"
                    title={item.title}
                  >
                    {item.title}
                  </button>
                  <div className="text-[11px] text-stone-500 font-mono flex flex-wrap gap-x-3">
                    <span>{item.sourceName || '未知来源'}</span>
                    <span className="text-amber-800">{item.blockedReason}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void retry(item)}
                  disabled={Boolean(retryingId) || !item.sourceUrl}
                  title={item.sourceUrl ? '重新抓取原文正文（只补正文，不做 AI 分析）' : '这篇没有原文链接，无法抓取'}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-800 bg-stone-900 text-white text-[11px] font-serif font-bold hover:bg-stone-700 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {retryingId === item.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                  {retryingId === item.id ? '抓取中' : item.sourceUrl ? '重试抓取正文' : '无原文链接'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

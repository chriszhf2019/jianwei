import React from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  Rss,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type { NewsArticle } from '../../types';
import { qualityVerdicts } from '../../shared/corpusQuality';
import { describeStaleness } from '../../shared/corpusFence';
import type { AdminStatus } from './adminTypes';

export function CorpusHealthPanel(props: {
  status: AdminStatus | null;
  corpusArticles: NewsArticle[];
  feedList: string[];
  ingesting: boolean;
  onTriggerIngest: () => void;
  onReloadCorpus?: () => void;
  reloading?: boolean;
  latestCrawlTimeFormatted: string;
  sourceDistribution: Array<{ name: string; count: number; percentage: number }>;
}) {
  const {
    status,
    corpusArticles,
    feedList,
    ingesting,
    onTriggerIngest,
    onReloadCorpus,
    reloading,
    latestCrawlTimeFormatted,
    sourceDistribution,
  } = props;
  return (

  <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 sm:p-8 shadow-xs space-y-6">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 pb-4">
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-serif font-black text-stone-950 flex items-center gap-2">
            <Activity className="w-5 h-5 text-emerald-600" />
            <span>语料健康度与全局抓取调度中枢</span>
          </h2>
          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
            (status?.corpus?.corpusSize || corpusArticles.length) > 0
              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
              : 'bg-amber-100 text-amber-900 border-amber-300'
          }`}>
            {(status?.corpus?.corpusSize || corpusArticles.length) > 0 ? '语料已加载' : '暂无语料 · 非故障化妆'}
          </span>
        </div>
        <p className="text-xs text-stone-500 mt-1">
          监控当前语料库抓取时效、各信源分布比例与管道状态，提供一键增量/全量同步。
        </p>
      </div>

      <button
        onClick={onTriggerIngest}
        disabled={ingesting}
        className="px-4 py-2.5 bg-stone-900 hover:bg-[#E3120B] text-white rounded-xl text-xs font-serif font-bold flex items-center space-x-2 transition-all shadow-xs cursor-pointer shrink-0 disabled:opacity-50"
      >
        <RefreshCw className={`w-4 h-4 ${ingesting ? 'animate-spin text-amber-300' : 'text-amber-400'}`} />
        <span>{ingesting ? '正在执行全量语料同步…' : '手动触发全量语料同步'}</span>
      </button>
    </div>

    {/* 4 Health Metrics Overview */}
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <div className="p-4 bg-stone-50 border border-stone-200 rounded-xl space-y-1">
        <div className="text-[11px] font-mono text-stone-500 uppercase flex items-center justify-between">
          <span>最新抓取/同步时间</span>
          <Clock className="w-3.5 h-3.5 text-stone-400" />
        </div>
        <div className="text-sm sm:text-base font-serif font-black text-stone-900 font-mono truncate" title={latestCrawlTimeFormatted}>
          {latestCrawlTimeFormatted}
        </div>
        <div className="text-[10px] text-emerald-700 font-mono">
          {status?.feeds?.lastIngest ? '已成功完成 RSS/REST 数据拉取' : '系统实时就绪，支持增量摄取'}
        </div>
      </div>

      <div className="p-4 bg-stone-50 border border-stone-200 rounded-xl space-y-1">
        <div className="text-[11px] font-mono text-stone-500 uppercase flex items-center justify-between">
          <span>语料库文章总数</span>
          <BookOpen className="w-3.5 h-3.5 text-stone-400" />
        </div>
        <div className="text-base font-serif font-black text-stone-900 font-mono">
          {status?.corpus?.corpusSize ?? corpusArticles.length}{' '}
          <span className="text-xs font-normal text-stone-500">篇（界面可见）</span>
        </div>
        <div className="text-[10px] text-stone-500 font-mono">
          库内归档 {status?.corpus?.quality?.articles ?? '—'} 篇（含已移出新近窗口的历史条目）· 本页抽样{' '}
          {corpusArticles.length} 篇 · 抽样内见 {sourceDistribution.length} 个来源名（≠ 订阅源数 {feedList.length}）
        </div>
      </div>

      <div className="p-4 bg-stone-50 border border-stone-200 rounded-xl space-y-1">
        <div className="text-[11px] font-mono text-stone-500 uppercase flex items-center justify-between">
          <span>配置订阅管道</span>
          <Rss className="w-3.5 h-3.5 text-purple-600" />
        </div>
        <div className="text-base font-serif font-black text-stone-900 font-mono">
          {feedList.length} <span className="text-xs font-normal text-stone-500">个订阅源</span>
        </div>
        <div className="text-[10px] text-purple-700 font-mono">
          自动定时与手动并发同步调度
        </div>
      </div>

      <div className="p-4 bg-stone-50 border border-stone-200 rounded-xl space-y-1">
        <div className="text-[11px] font-mono text-stone-500 uppercase flex items-center justify-between">
          <span>上次同步增量/去重</span>
          <Zap className="w-3.5 h-3.5 text-amber-600" />
        </div>
        <div className="text-base font-serif font-black text-stone-900 font-mono">
          +{status?.feeds?.lastIngest?.added || 0} <span className="text-xs font-normal text-stone-500">篇新增</span>
        </div>
        <div className="text-xs text-stone-500 font-mono">
          跳过 {status?.feeds?.lastIngest?.skipped || 0} 篇重复或陈旧条目
          {Number(status?.feeds?.lastIngest?.capped || 0) > 0 && (
            <span className="text-amber-700">
              {' '}· 配额丢弃 {status?.feeds?.lastIngest?.capped} 篇
            </span>
          )}
          {Number(status?.feeds?.lastIngest?.capPerSource || 0) > 0 && (
            <span className="text-stone-400">
              {' '}（每轮每源 ≤{status?.feeds?.lastIngest?.capPerSource}）
            </span>
          )}
        </div>
      </div>
    </div>

    {/* 闸门拦下落盘时必须显示：否则管理员盯着的是本进程的旧视图，
        还会以为面板上的数字与库一致。 */}
    {status?.corpus?.staleness && (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border-2 border-amber-300 bg-amber-50">
        <div className="text-xs font-mono text-amber-900">
          <span className="font-serif font-bold">语料闸门已拦下落盘</span>
          {' · '}
          {describeStaleness(status.corpus.staleness)}
        </div>
        {onReloadCorpus && (
          <button
            onClick={onReloadCorpus}
            disabled={reloading}
            className="px-3 py-1.5 rounded-lg border border-amber-500 bg-white text-amber-900 text-xs font-mono hover:bg-amber-100 disabled:opacity-50"
          >
            {reloading ? '重载中…' : '接管库内状态'}
          </button>
        )}
      </div>
    )}

    {/* 核心承诺兑现情况：把「证据可核验 / 分析非骨架 / 判断被复盘 / 信源不偏食」
        四条比值放在最显眼处，因为它们才是这个产品区别于普通 AI 摘要工具的地方。
        不达标就显示不达标——一排 0 或绿色徽章都等于自欺。 */}
    {(() => {
      const quality = status?.corpus?.quality;
      const verdicts = qualityVerdicts(quality);
      const passed = verdicts.filter((item) => item.ok).length;
      return (
        <div className="space-y-3 pt-2 border-t border-stone-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-serif font-bold text-stone-900 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
              <span>核心承诺兑现体检</span>
            </h3>
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-mono font-bold border ${
                passed === verdicts.length
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                  : passed > 0
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-rose-100 text-rose-900 border-rose-300'
              }`}
            >
              {passed}/{verdicts.length} 条达标
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {verdicts.map((verdict) => (
              <div
                key={verdict.key}
                className={`p-3 rounded-xl border space-y-1 ${
                  verdict.ok
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-stone-50 border-stone-200'
                }`}
              >
                <div className="flex items-center gap-1.5 text-sm font-serif font-bold text-stone-900">
                  {verdict.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span>{verdict.label}</span>
                </div>
                <div className="text-xs text-stone-600 font-mono leading-relaxed">{verdict.detail}</div>
              </div>
            ))}
          </div>
          {quality?.available ? (
            <div className="text-xs text-stone-400 font-mono">
              库内归档 {quality.articles} 篇 · 近 {quality.windowDays} 天窗口 {quality.windowArticles} 篇（偏食判定按此口径）
              {/* 事件数拆开说：静默的那些只是掉出派生窗口，不是有新进展 */}
              · 事件 {quality.events}
              {quality.eventsDormant > 0 ? `（${quality.eventsDormant} 个暂无新进展）` : ""} ·
              主张 {quality.claims} · 证据 {quality.evidence} · 体检时间{' '}
              {quality.measuredAt.slice(0, 16).replace('T', ' ')}
            </div>
          ) : (
            <div className="text-xs text-stone-400 font-mono">体检不可用：{quality?.reason || '状态尚未返回'}</div>
          )}
        </div>
      );
    })()}

    {/* Source Distribution */}
    <div className="space-y-3 pt-2 border-t border-stone-100">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-serif font-bold text-stone-900 flex items-center gap-1.5">
          <BarChart3 className="w-4 h-4 text-[#0284C7]" />
          <span>各源语料数量分布与占比 (%)</span>
        </h3>
        <span className="text-[10px] font-mono font-bold text-stone-800 border border-stone-300 rounded px-1.5 py-0.5">
          仅最近 {corpusArticles.length} 篇抽样 · 非全库
        </span>
      </div>

      {sourceDistribution.length === 0 ? (
        <div className="p-4 bg-stone-50 rounded-xl text-center text-xs text-stone-400 font-mono">
          正在统计各源语料数量分布…
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {sourceDistribution.map((src, idx) => (
            <div key={idx} className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-serif font-bold text-stone-900 truncate" title={src.name}>
                  {src.name}
                </span>
                <span className="font-mono font-bold text-stone-800 shrink-0">
                  {src.count} 篇 <span className="text-[10px] text-stone-400 font-normal">({src.percentage}%)</span>
                </span>
              </div>
              <div className="w-full h-1.5 bg-stone-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                  style={{ width: `${Math.max(6, src.percentage)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  </div>

  );
}

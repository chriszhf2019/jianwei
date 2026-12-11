import React, { useMemo, useState } from 'react';
import { ArrowRight, BookOpen, FileSearch, GitCompare, HelpCircle, History } from 'lucide-react';
import type { PredictionContract } from '../../types';
import {
  buildResearchJournal,
  buildWeeklyReview,
  type JournalInputs,
} from '../../utils/researchJournal';

interface ResearchJournalPanelProps {
  contracts: PredictionContract[];
  /** 输入侧：关注事件、关注词、判断签约后的新报道 */
  inputs?: JournalInputs;
  onOpenEvent?: (eventId: string) => void;
  /** 一键把研究问题的建议词加成监控关注词 */
  onTrackKeyword?: (keyword: string) => void;
}

function percent(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)}%`;
}

const fill = (value: number) => ({ width: `${Math.max(4, Math.min(100, value * 100))}%` });

/**
 * 认知成长 · 研究日志：判断记录、判断变化、与实际结果的差异、认知偏差线索、待研究问题。
 * 全部来自用户自己的预测契约与结算记录；只有事实汇总，不给能力评分。
 */
export const ResearchJournalPanel: React.FC<ResearchJournalPanelProps> = ({
  contracts,
  inputs,
  onOpenEvent,
  onTrackKeyword,
}) => {
  const journal = useMemo(
    () => buildResearchJournal(contracts, { followUps: inputs?.followUps }),
    [contracts, inputs?.followUps]
  );
  const week = useMemo(() => buildWeeklyReview(contracts), [contracts]);
  const [copiedQuestion, setCopiedQuestion] = useState<string | null>(null);
  if (contracts.length === 0) return null;
  const { records, gap, changes, questionHints } = journal;
  const overconfidence = gap.overconfidence;

  return (
    <section aria-label="研究日志" className="rounded-xl border border-stone-800 bg-stone-900/70 px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-serif text-sm font-black text-stone-100">
          <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
          认知成长 · 研究日志
        </h3>
        <span className="font-mono text-[12px] text-stone-500">只汇总你自己的判断记录，不评分、不排名</span>
      </div>

      {inputs && (
        <div
          aria-label="研究输入"
          className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-stone-800 bg-stone-950/40 px-2.5 py-1.5 font-mono text-[12px] text-stone-400"
        >
          <span className="text-stone-500">输入</span>
          <span>
            关注 {inputs.followedEvents} 个事件（本周更新 {inputs.followedUpdatedThisWeek}）· {inputs.followedTags} 个关注词
          </span>
          <span>挂在关注事件上的判断 {inputs.followedWithJudgment} 条</span>
          <span>签约后新报道 {inputs.freshArticles} 篇，涉及 {inputs.contractsWithFresh} 条判断</span>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-stone-800 bg-stone-950/40 px-2.5 py-1.5 font-mono text-[12px] text-stone-400">
        <span className="text-stone-500">本周复盘</span>
        <span>{week.startIso.slice(5, 10)}–{week.endIso.slice(5, 10)}</span>
        <span>新写判断 {week.newJudgments}</span>
        <span>结算 {week.resolved}（命中 {week.hits} / 未命中 {week.misses}）</span>
        <span>7 天内到期 {week.pendingDue}</span>
        <span>本周命中率 {percent(week.hitRate)}</span>
      </div>

      <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
        {/* 判断记录 */}
        <div className="rounded-lg border border-stone-800 bg-stone-950/50 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[12px] font-mono uppercase tracking-wider text-stone-500">
            <History className="h-3 w-3" /> 判断记录
          </div>
          <p className="mt-1 font-serif text-lg font-black text-stone-100">
            {records.total} <span className="text-xs font-normal text-stone-400">条判断</span>
          </p>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[12px] text-stone-400">
            <span>待结算 {records.pending}</span>
            <span>已结算 {records.resolved}</span>
            <span>有复评/异议 {records.revised}</span>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-stone-800">
            <div className="h-full bg-emerald-500/70" style={{ width: `${(records.resolved / Math.max(1, records.total)) * 100}%` }} />
          </div>
        </div>

        {/* 与实际结果的差异 */}
        <div className="rounded-lg border border-stone-800 bg-stone-950/50 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[12px] font-mono uppercase tracking-wider text-stone-500">
            <GitCompare className="h-3 w-3" /> 与实际结果的差异
          </div>
          <p className="mt-1 font-serif text-lg font-black text-stone-100">
            {percent(gap.hitRate)} <span className="text-xs font-normal text-stone-400">命中率（{gap.hits}/{gap.resolved}）</span>
          </p>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[12px] text-stone-400">
            <span>均信度 {gap.avgConfidence === null ? '—' : `${Math.round(gap.avgConfidence)}%`}</span>
            <span>Brier {gap.avgBrier === null ? '—' : gap.avgBrier.toFixed(2)}</span>
            <span className={overconfidence !== null && overconfidence > 0.15 ? 'text-amber-300' : ''}>
              信度－命中 {overconfidence === null ? '—' : `${overconfidence > 0 ? '+' : ''}${Math.round(overconfidence * 100)}pt`}
            </span>
          </div>
          <p className="mt-1 text-[12px] leading-snug text-stone-500">
            信度高于命中率说明偏自信，低于说明偏保守；样本少时只看方向，不当结论。
          </p>
        </div>

        {/* 判断变化 */}
        <div className="rounded-lg border border-stone-800 bg-stone-950/50 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[12px] font-mono uppercase tracking-wider text-stone-500">
            <History className="h-3 w-3" /> 判断变化
          </div>
          {changes.length === 0 ? (
            <p className="mt-1 text-[12.5px] text-stone-500">还没有结算或复评记录。到期核对后，这里会留下判断变化。</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {changes.map((change) => (
                <li key={change.id} className="flex items-start gap-1.5 text-[12px] leading-snug">
                  <span className="shrink-0 font-mono text-stone-500">{change.at.slice(5, 10)}</span>
                  <span className="min-w-0">
                    <span className="font-serif font-bold text-stone-300">{change.label}</span>
                    <span className="text-stone-500"> · </span>
                    <span className="line-clamp-1 text-stone-400">{change.question}</span>
                    {change.detail && <span className="block line-clamp-1 text-stone-500">{change.detail}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 待研究问题 */}
        <div className="rounded-lg border border-stone-800 bg-stone-950/50 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[12px] font-mono uppercase tracking-wider text-stone-500">
            <HelpCircle className="h-3 w-3" /> 待继续研究的问题
          </div>
          <ul className="mt-1 space-y-1">
            {questionHints.map((hint) => (
              <li key={hint.text} className="flex items-start gap-1.5 text-[12px] leading-snug text-stone-400">
                <span className="min-w-0 flex-1">· {hint.text}</span>
                {hint.keyword && onTrackKeyword && (
                  <button
                    type="button"
                    onClick={() => onTrackKeyword(hint.keyword as string)}
                    className="shrink-0 rounded border border-emerald-700/60 px-1 py-0.5 text-[10.5px] text-emerald-300 hover:border-emerald-500"
                    title={`把这个建议词「${hint.keyword}」加到监控雷达，之后有新报道会自动提醒`}
                  >
                    建关注词
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
                    void navigator.clipboard.writeText(hint.text).then(() => {
                      setCopiedQuestion(hint.text);
                      window.setTimeout(() => setCopiedQuestion((current) => (current === hint.text ? null : current)), 1600);
                    });
                  }}
                  className="shrink-0 rounded border border-stone-700 px-1 py-0.5 text-[10.5px] text-stone-500 hover:border-stone-500 hover:text-stone-300"
                  title="复制这个问题，带到笔记或下一次研究里"
                >
                  {copiedQuestion === hint.text ? '已复制' : '复制'}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[12px] leading-snug text-stone-600">
            这些问题由未命中、临近到期、缺少证伪条件、结算异议四类真实缺口生成；「建关注词」把问题对应的建议词加到监控雷达。
          </p>
        </div>
      </div>

      {/* 后续证据：签约后新到报道 */}
      {inputs && (
        <div aria-label="后续证据" className="mt-2 rounded-lg border border-stone-800 bg-stone-950/50 px-2.5 py-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <div className="flex items-center gap-1.5 text-[12px] font-mono uppercase tracking-wider text-stone-500">
              <FileSearch className="h-3 w-3" /> 后续证据 · 签下判断后的新报道
            </div>
            <span className="text-[12px] text-stone-600">只算发布时间晚于签约时间的报道</span>
          </div>
          {inputs.followUps.length === 0 ? (
            <p className="mt-1 text-[12px] leading-snug text-stone-500">
              当前加载的语料里，还没有判断在签约后收到新报道；关注事件更新后这里会逐条列出。
            </p>
          ) : (
            <ul className="mt-1 space-y-1">
              {inputs.followUps.slice(0, 3).map((item) => (
                <li key={`${item.contractId}-${item.eventId}`} className="flex items-start gap-1.5 text-[12px] leading-snug">
                  <span className="shrink-0 font-mono text-emerald-400/90">+{item.newArticles}</span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-1 text-stone-300">{item.question}</span>
                    <span className="line-clamp-1 text-stone-500">
                      最新 {item.latestAt.slice(5, 10)} · {item.latestTitle} · 事件现有 {item.evidenceCount} 条证据
                    </span>
                  </span>
                  {onOpenEvent && (
                    <button
                      type="button"
                      onClick={() => onOpenEvent(item.eventId)}
                      className="shrink-0 inline-flex items-center gap-0.5 rounded border border-stone-700 px-1 py-0.5 text-[10.5px] text-stone-500 hover:border-stone-500 hover:text-stone-300"
                    >
                      看事件 <ArrowRight className="h-2.5 w-2.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {inputs.unmatchedContracts > 0 && (
            <p className="mt-1 text-[12px] leading-snug text-stone-600">
              另有 {inputs.unmatchedContracts} 条判断对应的事件不在当前加载的语料窗口里，无法判断有没有新证据，未计入统计。
            </p>
          )}
        </div>
      )}

      {/* 偏差线索条 */}
      {overconfidence !== null && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-stone-800 bg-stone-950/40 px-2.5 py-1.5">
          <span className="text-[12px] font-mono uppercase tracking-wider text-stone-500">偏差线索</span>
          <div className="flex-1 h-1.5 min-w-[120px] overflow-hidden rounded-full bg-stone-800">
            <div
              className={overconfidence > 0.15 ? 'h-full bg-amber-400/80' : 'h-full bg-sky-400/70'}
              style={fill(Math.abs(overconfidence))}
            />
          </div>
          <span className="text-[12px] text-stone-400">
            {overconfidence > 0.15
              ? '平均信度明显高于命中率：下注前把概率往下调一档试试。'
              : overconfidence < -0.15
                ? '平均信度低于命中率：你可能低估了自己已经掌握的证据。'
                : '信度与命中率大致匹配；继续积累样本再判断。'}
          </span>
        </div>
      )}
    </section>
  );
};

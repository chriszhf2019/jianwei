import React, { useMemo } from 'react';
import { ArrowRight, Brain, GitBranch, Scale, Sparkles } from 'lucide-react';
import type { DecisionPacket, NewsArticle, PredictionContract } from '../../types';
import type { EventBundle } from '../../utils/decisionWorkflow';
import {
  buildCognitiveGrowth,
  buildEvidenceReasoning,
  buildEvolutionPhases,
  type ReasoningClaim,
} from '../../utils/eventEngines';

interface EventEnginePanelsProps {
  bundle: EventBundle;
  decisionPackets?: DecisionPacket[];
  /** 预测契约：与决策包一起构成用户的判断轨迹 */
  predictionContracts?: PredictionContract[];
  onOpenArticle?: (article: NewsArticle) => void;
}

const KIND_STYLE: Record<ReasoningClaim['kind'], string> = {
  fact: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  inference: 'border-sky-300 bg-sky-50 text-sky-900',
  hypothesis: 'border-amber-300 bg-amber-50 text-amber-900',
};

/**
 * 事件三引擎（3.0.10）：事件演化 / 证据推理 / 认知成长。
 * 三块都只读当前事件与用户自己的判断数据，不触发模型调用；
 * 字段缺失时如实写「未生成」，不拿推断冒充事实。
 */
export const EventEnginePanels: React.FC<EventEnginePanelsProps> = ({
  bundle,
  decisionPackets = [],
  predictionContracts = [],
  onOpenArticle,
}) => {
  const evolution = useMemo(() => buildEvolutionPhases(bundle), [bundle]);
  const reasoning = useMemo(() => buildEvidenceReasoning(bundle), [bundle]);
  const growth = useMemo(
    () => buildCognitiveGrowth(bundle, decisionPackets, predictionContracts),
    [bundle, decisionPackets, predictionContracts]
  );

  const openPhaseArticle = (articleId?: string) => {
    if (!articleId || !onOpenArticle) return;
    const article = bundle.articles.find((item) => item.id === articleId);
    if (article) onOpenArticle(article);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
      {/* 引擎一：事件演化 */}
      <section className="rounded-xl border border-stone-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-indigo-600" />
          <h3 className="font-serif text-sm font-black text-stone-950">事件演化</h3>
          <span className="ml-auto font-mono text-[10px] text-stone-500">
            {evolution.articleCount} 篇 · {evolution.independentSources} 源
            {evolution.spanDays > 0 ? ` · 跨 ${evolution.spanDays} 天` : ''}
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-stone-600">{evolution.statusText}</p>
        <ol className="mt-2 space-y-2">
          {evolution.phases.map((phase) => (
            <li key={phase.key} className="flex gap-2">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-400" />
              <div className="min-w-0">
                <p className="text-[10px] font-mono text-stone-500">
                  {phase.label}
                  {phase.date ? ` · ${new Date(phase.date).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}` : ''}
                </p>
                {phase.articleId && onOpenArticle ? (
                  <button
                    type="button"
                    onClick={() => openPhaseArticle(phase.articleId)}
                    className="text-left text-[11px] leading-relaxed text-stone-800 hover:text-[#E3120B]"
                  >
                    {phase.detail}
                  </button>
                ) : (
                  <p className="text-[11px] leading-relaxed text-stone-800">{phase.detail}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-2 border-t border-dashed border-stone-200 pt-2">
          <p className="text-[10px] font-serif font-bold text-stone-500">下一步观察点</p>
          <ul className="mt-0.5 space-y-0.5 text-[11px] leading-relaxed text-stone-700">
            {evolution.watchNext.map((item) => (
              <li key={item}>· {item}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* 引擎二：证据推理 */}
      <section className="rounded-xl border border-stone-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <Scale className="w-4 h-4 text-emerald-700" />
          <h3 className="font-serif text-sm font-black text-stone-950">证据推理</h3>
          <span className="ml-auto font-mono text-[10px] text-stone-500">{reasoning.length} 条主张</span>
        </div>
        {reasoning.length === 0 ? (
          <p className="mt-2 text-[11px] leading-relaxed text-stone-500">
            这个事件还没有可拆解的主张，暂时无法做逐条推理。
          </p>
        ) : (
          <ul className="mt-2 space-y-2.5">
            {reasoning.slice(0, 4).map((claim) => (
              <li key={claim.claimId} className="border-t border-dashed border-stone-200 pt-2 first:border-0 first:pt-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-serif font-bold ${KIND_STYLE[claim.kind]}`}>
                    {claim.kindLabel}
                  </span>
                  <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] text-stone-700">
                    {claim.verdictLabel}
                  </span>
                </div>
                <p className="mt-1 text-[11px] font-serif font-bold leading-relaxed text-stone-900">{claim.text}</p>
                <p className="mt-0.5 text-[10px] leading-relaxed text-stone-600">{claim.sentence}</p>
                <p className="mt-0.5 text-[10px] leading-relaxed text-stone-500">{claim.needToChange}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 引擎三：认知成长 */}
      <section className="rounded-xl border border-stone-200 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <Brain className="w-4 h-4 text-amber-600" />
          <h3 className="font-serif text-sm font-black text-stone-950">认知成长</h3>
          <span className="ml-auto font-mono text-[10px] text-stone-500">{growth.entries.length} 次判断</span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-stone-700">{growth.stateText}</p>
        {growth.forecasts && (
          <p className="mt-1 font-mono text-[10px] text-stone-500">
            预测 {growth.forecasts.total} 次 · 命中 {growth.forecasts.hit} · 落空 {growth.forecasts.miss} · 待结算{' '}
            {growth.forecasts.pending}
            {growth.forecasts.avgBrier !== null ? ` · 平均 Brier ${growth.forecasts.avgBrier.toFixed(2)}` : ''}
          </p>
        )}
        {growth.revisitReason && (
          <p className="mt-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] leading-relaxed text-amber-950">
            {growth.revisitReason}
          </p>
        )}
        {growth.evidenceSinceCommit && growth.evidenceSinceCommit.newEvidence > 0 && (
          <p className="mt-1 text-[10px] font-mono text-stone-500">
            最近一次判断之后新增证据 {growth.evidenceSinceCommit.newEvidence} 条
            {growth.evidenceSinceCommit.newContradictions > 0
              ? `（含相反证据 ${growth.evidenceSinceCommit.newContradictions} 条）`
              : ''}
          </p>
        )}
        {growth.entries.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {growth.entries.slice(0, 4).map((entry) => (
              <li key={entry.id} className="border-t border-dashed border-stone-200 pt-1.5 first:border-0 first:pt-0">
                <p className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-stone-500">
                  <span>{new Date(entry.at).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}</span>
                  <span>· {entry.kindLabel}</span>
                  <span>· 信心 {entry.confidence}%</span>
                  <span>· {entry.statusLabel}</span>
                  {entry.reviewLabel && (
                    <span className="rounded border border-emerald-300 bg-emerald-50 px-1 py-0 text-emerald-900">
                      {entry.reviewLabel}
                    </span>
                  )}
                  {entry.outcomeNote && <span>· {entry.outcomeNote}</span>}
                </p>
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-stone-800">{entry.thesis}</p>
              </li>
            ))}
          </ul>
        )}
        {growth.entries.length === 0 && (
          <p className="mt-2 flex items-center gap-1 text-[10px] text-stone-500">
            <Sparkles className="w-3 h-3" />
            用页面顶部的「形成预测」或「形成决策草稿」开始第一次判断
            <ArrowRight className="w-3 h-3" />
          </p>
        )}
      </section>
    </div>
  );
};

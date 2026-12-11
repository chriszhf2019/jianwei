import React, { useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Clock3,
  Eye,
  FileSearch,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { NewsArticle, UserPersona } from '../../types';
import type { NewsSkill } from '../home/HomeView';
import { formatArticleTime } from '../../utils/articleTime';
import { getLastAiSkillError } from '../../hooks/useCorpusStore';
import { deriveSmartBrief, keyFactsFromArticle } from '../../utils/smartBrief';

interface SmartBriefPanelProps {
  article: NewsArticle;
  persona: UserPersona;
  isEventFollowed: boolean;
  isShallow: boolean;
  onToggleEventFollow: () => void;
  onOpenProfessional: () => void;
  onRunSkill?: (skill: NewsSkill, article: NewsArticle) => Promise<NewsArticle | null>;
}

export const SmartBriefPanel: React.FC<SmartBriefPanelProps> = ({
  article,
  persona,
  isEventFollowed,
  isShallow,
  onToggleEventFollow,
  onOpenProfessional,
  onRunSkill,
}) => {
  const brief = deriveSmartBrief(article, persona.id);
  const facts = keyFactsFromArticle(article);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState('');

  // 01/03/对你的影响/05 必须有真实 AI 字段才展示，避免用原文摘要冒充 AI 解读。
  const needsAi =
    !brief.aiGenerated.conclusion ||
    !brief.aiGenerated.whyItMatters ||
    !brief.aiGenerated.impact ||
    !brief.aiGenerated.watchNext;

  const handleGenerate = async () => {
    if (!onRunSkill || genBusy) return;
    setGenBusy(true);
    setGenError('');
    const updated = await onRunSkill('enrich', article);
    if (!updated) {
      setGenError(getLastAiSkillError());
    } else {
      const next = deriveSmartBrief(updated, persona.id);
      if (
        !next.aiGenerated.conclusion ||
        !next.aiGenerated.whyItMatters ||
        !next.aiGenerated.impact ||
        !next.aiGenerated.watchNext
      ) {
        setGenError('AI 返回的分析不完整，本次未保存。请重试。');
      }
    }
    setGenBusy(false);
  };

  const pending = (label: string) => (
    <p className="mt-1.5 text-sm leading-relaxed text-stone-400">
      {label}尚未生成{onRunSkill ? '，点击上方「生成五分钟解读」补全。' : '。'}
    </p>
  );

  return (
    <section id="smart-brief-start" className="scroll-mt-24 overflow-hidden border-2 border-stone-900 bg-white">
      <div className="bg-stone-950 px-4 py-4 text-white sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.16em] text-stone-400">
              <span className="h-1.5 w-1.5 rounded-full bg-[#E3120B]" />
              Five-minute brief
            </div>
            <h2 className="mt-1.5 text-xl font-serif font-black sm:text-2xl">五分钟看懂这件事</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10px] text-stone-300">
            <span className="inline-flex items-center gap-1 rounded border border-stone-700 bg-stone-900 px-2 py-1">
              <Clock3 className="h-3 w-3" />
              {formatArticleTime(article)}
            </span>
            <span className="rounded border border-stone-700 bg-stone-900 px-2 py-1">
              {brief.independentSourceCount} 个独立来源
            </span>
            {isShallow && (
              <span className="rounded border border-amber-700 bg-amber-950/50 px-2 py-1 text-amber-200">
                快速事实版
              </span>
            )}
          </div>
        </div>
      </div>

      {needsAi && (
        <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 bg-amber-50 px-4 py-2.5 sm:px-6">
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={genBusy || !onRunSkill}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-600/50 bg-amber-500 px-3 py-1.5 text-[11px] font-bold text-stone-950 transition-colors hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {genBusy ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
            {genBusy ? 'AI 正在生成五分钟解读…' : '✨ 生成五分钟解读'}
          </button>
          {genError ? (
            <span className="text-[11px] text-red-600">{genError}</span>
          ) : (
            !genBusy && <span className="text-[10px] text-stone-500">未生成 · 点击才调用 AI</span>
          )}
        </div>
      )}

      <div className="border-b border-stone-200 bg-[#FAF8F5] px-4 py-5 sm:px-6">
        <p className="text-[10px] font-serif font-bold text-[#E3120B]">01 · 一句话判断</p>
        {brief.aiGenerated.conclusion ? (
          <p className="mt-2 max-w-4xl text-lg font-serif font-black leading-relaxed text-stone-950 sm:text-xl">
            {brief.conclusion}
          </p>
        ) : (
          pending('一句话判断')
        )}
      </div>

      <div className="grid grid-cols-1 divide-y divide-stone-200 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:divide-x lg:divide-y-0">
        <div className="space-y-5 p-4 sm:p-6">
          <div>
            <p className="text-[10px] font-serif font-bold text-stone-500">02 · 发生了什么</p>
            <p className="mt-1.5 text-sm leading-relaxed text-stone-800">{brief.whatChanged}</p>
            {facts.length > 0 && (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {facts.map((fact, index) => (
                  <div key={`${index}-${fact.slice(0, 12)}`} className="rounded-lg bg-stone-50 px-3 py-2 text-[11px] leading-relaxed text-stone-700">
                    {fact}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-l-2 border-amber-400 pl-3">
            <p className="text-[10px] font-serif font-bold text-amber-800">03 · 为什么重要</p>
            {brief.aiGenerated.whyItMatters ? (
              <p className="mt-1.5 text-sm leading-relaxed text-stone-800">{brief.whyItMatters}</p>
            ) : (
              pending('重要性解读')
            )}
          </div>

          <div className="border-l-2 border-emerald-500 pl-3">
            <p className="text-[10px] font-serif font-bold text-emerald-800">对你的影响 · {persona.name}</p>
            {brief.aiGenerated.impact ? (
              <p className="mt-1.5 text-sm leading-relaxed text-stone-800">{brief.impact}</p>
            ) : (
              pending('身份影响')
            )}
          </div>
        </div>

        <div className="space-y-5 p-4 sm:p-6">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5">
            <p className="flex items-center gap-1.5 text-[10px] font-serif font-bold text-amber-900">
              <FileSearch className="h-3.5 w-3.5" />
              04 · 不同看法与待确认
            </p>
            {brief.aiGenerated.uncertainty ? (
              <p className="mt-1.5 text-xs leading-relaxed text-amber-950">{brief.uncertainty}</p>
            ) : (
              <p className="mt-1.5 text-xs leading-relaxed text-amber-950/70">
                {brief.uncertainty}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-sky-200 bg-sky-50 p-3.5">
            <p className="flex items-center gap-1.5 text-[10px] font-serif font-bold text-sky-900">
              <Eye className="h-3.5 w-3.5" />
              05 · 接下来关注什么
            </p>
            {brief.aiGenerated.watchNext ? (
              <p className="mt-1.5 text-xs leading-relaxed text-sky-950">{brief.watchNext}</p>
            ) : (
              pending('后续观察点')
            )}
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={onOpenProfessional}
              className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-serif font-bold text-white transition-colors hover:bg-[#E3120B]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              展开证据与专业分析
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleEventFollow}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-serif font-bold transition-colors ${
                isEventFollowed
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isEventFollowed ? 'fill-amber-600 text-amber-600' : ''}`} />
              {isEventFollowed ? '正在关注事件' : '关注后续变化'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};

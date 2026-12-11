import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Compass,
  Database,
  ExternalLink,
  FileText,
  Layers,
  Search,
  Target,
} from 'lucide-react';
import type { NewsArticle } from '../../types';
import { matchScenarioEvidence } from '../../utils/scenarioEvidence';
import { sourceGroupInfo, sourceGroupKey } from '../../utils/sourceGrouping';
import { MethodBadge } from '../common/MethodBadge';
import { EditorialNotice } from '../common/EditorialNotice';

interface CompetitorDynamicRadarProps {
  articles?: NewsArticle[];
  onSelectArticleTitle?: (title: string) => void;
  onOpenArticleById?: (articleId: string) => void;
  onLensSelected?: (lensId: string) => void;
  onEvidenceOpened?: (articleId: string) => void;
}

interface CompetitorLens {
  id: string;
  name: string;
  aliases: string[];
  sector: string;
  researchQuestion: string;
}

const COMPETITOR_LENSES: CompetitorLens[] = [
  {
    id: 'nvidia',
    name: '英伟达',
    aliases: ['NVIDIA', '英伟达'],
    sector: 'AI 算力与半导体',
    researchQuestion: '近期语料集中在技术、供应链还是资本动作？',
  },
  {
    id: 'tsmc',
    name: '台积电',
    aliases: ['TSMC', '台积电'],
    sector: '晶圆代工与先进封装',
    researchQuestion: '产能、制程和客户结构分别被哪些证据提到？',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    aliases: ['OpenAI'],
    sector: '基础模型与 AI 产品',
    researchQuestion: '模型发布、企业落地和监管压力是否同时出现？',
  },
  {
    id: 'catl',
    name: '宁德时代',
    aliases: ['CATL', '宁德时代'],
    sector: '动力电池与储能',
    researchQuestion: '技术路线、海外建厂和原材料依赖如何分布？',
  },
  {
    id: 'tesla',
    name: '特斯拉',
    aliases: ['Tesla', '特斯拉'],
    sector: '智能汽车与机器人',
    researchQuestion: '自动驾驶、制造扩张和机器人进展是否有交叉证据？',
  },
];

const SIGNAL_BUCKETS = [
  {
    id: 'technology',
    label: '技术与产品',
    terms: ['发布', '研发', '技术', '芯片', '模型', '算法', '架构', '电池', '制程', '封装', '自动驾驶', '机器人'],
  },
  {
    id: 'supply',
    label: '供应链与产能',
    terms: ['供应链', '供应', '产能', '工厂', '交付', '扩产', '封装', '晶圆', '电池', '建厂'],
  },
  {
    id: 'capital',
    label: '资本与并购',
    terms: ['投资', '收购', '并购', '融资', '资本', '支出', '入股', '估值', '营收', '利润'],
  },
  {
    id: 'policy',
    label: '政策与合规',
    terms: ['政策', '监管', '关税', '合规', '出口管制', '调查', '政府', '欧盟', '美国'],
  },
  {
    id: 'people',
    label: '组织与人才',
    terms: ['人才', '招聘', '研究员', '高管', '离职', '加入', '团队', '组织'],
  },
] as const;

export const CompetitorDynamicRadar: React.FC<CompetitorDynamicRadarProps> = ({
  articles = [],
  onSelectArticleTitle,
  onOpenArticleById,
  onLensSelected,
  onEvidenceOpened,
}) => {
  const [selectedCompetitorId, setSelectedCompetitorId] = useState(COMPETITOR_LENSES[0].id);
  const activeLens = COMPETITOR_LENSES.find((item) => item.id === selectedCompetitorId) || COMPETITOR_LENSES[0];

  const evidenceByLens = useMemo(
    () => new Map(COMPETITOR_LENSES.map((lens) => [lens.id, matchScenarioEvidence(articles, lens.aliases)])),
    [articles]
  );
  const evidence = evidenceByLens.get(activeLens.id) || [];

  const sourceGroups = useMemo(() => {
    const groups = new Map<string, { label: string; count: number }>();
    for (const hit of evidence) {
      const info = sourceGroupInfo(hit.article.sourceName, hit.article.sourceUrl);
      const key = sourceGroupKey(hit.article.sourceName, hit.article.sourceUrl);
      const current = groups.get(key) || { label: info.label, count: 0 };
      groups.set(key, { ...current, count: current.count + 1 });
    }
    return Array.from(groups.values()).sort((a, b) => b.count - a.count);
  }, [evidence]);

  const signalBuckets = useMemo(
    () => SIGNAL_BUCKETS.map((bucket) => ({
      ...bucket,
      hits: evidence.filter((hit) => matchScenarioEvidence([hit.article], [...bucket.terms]).length > 0),
    })),
    [evidence]
  );
  const populatedSignals = signalBuckets.filter((bucket) => bucket.hits.length > 0);
  const missingSignals = signalBuckets.filter((bucket) => bucket.hits.length === 0);
  const maxSignalCount = Math.max(1, ...signalBuckets.map((bucket) => bucket.hits.length));

  const openArticle = (article: NewsArticle) => {
    onEvidenceOpened?.(article.id);
    if (onOpenArticleById) onOpenArticleById(article.id);
    else onSelectArticleTitle?.(article.title);
  };

  return (
    <div className="space-y-6 rounded-2xl border-2 border-stone-900 bg-white p-5 font-sans shadow-sm sm:p-7">
      <div className="flex flex-col justify-between gap-4 border-b-2 border-stone-900 pb-4 lg:flex-row lg:items-start">
        <div className="max-w-3xl space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-stone-900 p-1.5 text-amber-400">
              <Compass className="h-5 w-5" />
            </span>
            <h2 className="font-serif text-lg font-black text-stone-950 sm:text-xl">竞对语料雷达</h2>
            <MethodBadge methodId="editorial_template" compact />
          </div>
          <p className="text-xs leading-relaxed text-stone-600">
            先回答“最近语料是否提到这家公司、集中在哪些议题、能否回到原文”，不把语料命中包装成竞争力评分。
          </p>
          <EditorialNotice title="研究索引，不是企业事实库">
            公司名单和研究问题由产品维护；下方数字只来自当前近窗语料的逐字命中。系统未接入工商、专利、人才流动或完整资本支出数据库。
          </EditorialNotice>
        </div>

        <div className="rounded-xl border border-stone-300 bg-stone-50 px-4 py-3 text-[11px] leading-relaxed text-stone-600 lg:max-w-xs">
          <div className="mb-2 flex items-center gap-1.5 font-serif font-bold text-stone-900">
            <Target className="h-3.5 w-3.5 text-[#E3120B]" /> 本次要回答
          </div>
          <p>{activeLens.researchQuestion}</p>
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar" role="tablist" aria-label="竞对研究索引">
        {COMPETITOR_LENSES.map((lens) => {
          const selected = lens.id === activeLens.id;
          const count = evidenceByLens.get(lens.id)?.length || 0;
          return (
            <button
              key={lens.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                setSelectedCompetitorId(lens.id);
                onLensSelected?.(lens.id);
              }}
              className={`min-w-[10rem] shrink-0 rounded-xl border px-4 py-3 text-left transition-colors ${
                selected
                  ? 'border-stone-900 bg-stone-900 text-white'
                  : 'border-stone-300 bg-stone-50 text-stone-700 hover:border-stone-500 hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-serif text-sm font-bold">{lens.name}</span>
                <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                  selected ? 'bg-amber-400 text-stone-950' : 'bg-stone-200 text-stone-700'
                }`}>
                  {count} 篇
                </span>
              </div>
              <div className={`mt-1 text-[10px] ${selected ? 'text-stone-300' : 'text-stone-500'}`}>
                {lens.sector}
              </div>
            </button>
          );
        })}
      </div>

      {evidence.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/70 px-5 py-10 text-center">
          <Search className="mx-auto h-7 w-7 text-amber-700" />
          <h3 className="mt-3 font-serif text-base font-black text-stone-950">
            当前近窗语料未提及 {activeLens.name}
          </h3>
          <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-stone-600">
            这不是“没有发生动作”，只表示当前窗口没有可跳转的原文证据。可切换更长窗口，或把公司名加入关注对象后再观察变化。
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-stone-300 bg-white p-3.5">
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-stone-500">
                <FileText className="h-3 w-3" /> 语料命中
              </div>
              <div className="mt-1 font-mono text-2xl font-black text-stone-950">{evidence.length}</div>
              <div className="text-[10px] text-stone-500">篇可回到原文</div>
            </div>
            <div className="rounded-xl border border-stone-300 bg-white p-3.5">
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-stone-500">
                <Database className="h-3 w-3" /> 独立来源组
              </div>
              <div className="mt-1 font-mono text-2xl font-black text-stone-950">{sourceGroups.length}</div>
              <div className="text-[10px] text-stone-500">按可确认归属去重</div>
            </div>
            <div className="rounded-xl border border-stone-300 bg-white p-3.5">
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-stone-500">
                <Layers className="h-3 w-3" /> 命中信号类
              </div>
              <div className="mt-1 font-mono text-2xl font-black text-stone-950">{populatedSignals.length}</div>
              <div className="text-[10px] text-stone-500">规则标签可重复计数</div>
            </div>
            <div className="rounded-xl border border-stone-300 bg-white p-3.5">
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-stone-500">
                <Building2 className="h-3 w-3" /> 最近命中
              </div>
              <div className="mt-1 line-clamp-1 font-serif text-sm font-black text-stone-950">
                {evidence[0]?.article.date || '日期未知'}
              </div>
              <div className="text-[10px] text-stone-500">以文章日期排序</div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <section className="rounded-xl border border-stone-300 bg-stone-50 p-4 xl:col-span-5">
              <div className="flex items-center justify-between gap-2 border-b border-stone-200 pb-2">
                <h3 className="font-serif text-sm font-black text-stone-950">信号分布</h3>
                <span className="font-mono text-[10px] text-stone-500">逐字规则 · 非互斥</span>
              </div>
              <div className="mt-3 space-y-3">
                {signalBuckets.map((bucket) => (
                  <div key={bucket.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-serif font-bold text-stone-800">{bucket.label}</span>
                      <span className="font-mono text-stone-500">{bucket.hits.length} 篇</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-stone-200">
                      <div
                        className="h-full rounded-full bg-[#E3120B]"
                        style={{ width: `${(bucket.hits.length / maxSignalCount) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[10px] leading-relaxed text-stone-500">
                同一篇可同时命中技术、供应链和政策；这里的条数表示语料议题分布，不表示影响强度。
              </p>
            </section>

            <section className="rounded-xl border border-stone-300 bg-white p-4 xl:col-span-7">
              <div className="flex items-center justify-between gap-2 border-b border-stone-200 pb-2">
                <h3 className="font-serif text-sm font-black text-stone-950">来源覆盖</h3>
                <span className="font-mono text-[10px] text-stone-500">来源组去重</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {sourceGroups.map((source) => (
                  <span
                    key={source.label}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-[11px] text-stone-700"
                  >
                    <Database className="h-3 w-3 text-stone-500" />
                    <span className="font-serif font-bold">{source.label}</span>
                    <span className="font-mono text-stone-500">×{source.count}</span>
                  </span>
                ))}
              </div>
              <div className={`mt-4 rounded-lg border p-3 text-[11px] leading-relaxed ${
                sourceGroups.length <= 1
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}>
                {sourceGroups.length <= 1
                  ? '当前只覆盖一个来源组。先核对原文和引述来源，不要把单源重复稿当作多源确认。'
                  : `当前覆盖 ${sourceGroups.length} 个来源组；仍不等于事实已获独立验证，需逐篇核对其原始消息来源。`}
              </div>
            </section>
          </div>

          <section className="rounded-xl border-2 border-stone-800 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
              <div>
                <h3 className="font-serif text-sm font-black text-stone-950">可核对的最新线索</h3>
                <p className="mt-0.5 text-[10px] text-stone-500">显示命中词与来源，打开原文后再判断事实是否支持结论。</p>
              </div>
              <span className="font-mono text-[10px] text-stone-500">近窗 {evidence.length} 篇</span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {evidence.slice(0, 6).map((hit) => (
                <button
                  key={hit.article.id}
                  type="button"
                  onClick={() => openArticle(hit.article)}
                  className="group rounded-xl border border-stone-200 bg-stone-50 p-3 text-left transition-colors hover:border-stone-700 hover:bg-white"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="line-clamp-2 font-serif text-xs font-bold leading-snug text-stone-950">
                        {hit.article.title}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-stone-500">
                        <span>{hit.article.sourceName || '来源未知'}</span>
                        <span>·</span>
                        <span>{hit.article.date || '日期未知'}</span>
                      </div>
                    </div>
                    <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400 group-hover:text-stone-800" />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {hit.matchedTerms.map((term) => (
                      <span key={term} className="rounded bg-white px-1.5 py-0.5 font-mono text-[9px] text-stone-600 ring-1 ring-stone-200">
                        {term}
                      </span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
            {evidence.length > 6 && (
              <div className="mt-3 text-right font-mono text-[10px] text-stone-500">
                另有 {evidence.length - 6} 篇；请在更具体的信号面板中继续收窄。
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-[11px] leading-relaxed text-amber-950">
              <div className="flex items-center gap-1.5 font-serif font-bold">
                <AlertTriangle className="h-3.5 w-3.5" /> 未覆盖不等于未发生
              </div>
              <p className="mt-1">
                {missingSignals.length > 0
                  ? `当前语料没有命中：${missingSignals.map((item) => item.label).join('、')}。这些维度需要外部事实库或专门访谈补证。`
                  : '五类规则信号都至少命中一篇，但规则命中仍不等于因果或影响强度。'}
              </p>
            </div>
            <div className="rounded-xl border border-stone-300 bg-stone-50 p-3.5 text-[11px] leading-relaxed text-stone-700">
              <div className="flex items-center gap-1.5 font-serif font-bold text-stone-950">
                <ArrowRight className="h-3.5 w-3.5 text-[#E3120B]" /> 下一步
              </div>
              <p className="mt-1">
                先打开最近一篇核对事实句，再把“如果什么条件出现，就采取什么动作”写成可证伪判断。不要用本页条数代替竞争力结论。
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

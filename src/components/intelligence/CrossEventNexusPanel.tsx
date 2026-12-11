import React, { useMemo, useState } from 'react';
import { NewsArticle } from '../../types';
import { FlaskConical, GitMerge, ShieldAlert, Sparkles, Layers, PlusCircle, Radio } from 'lucide-react';
import { EvidenceBadge } from '../common/EvidenceBadge';
import { MethodBadge } from '../common/MethodBadge';
import { SignalFeedbackBar } from '../common/SignalFeedbackBar';
import { analyzePair, deriveCrossEventTop, type CrossEventSnapshot } from '../../utils/arrivalPanels';
import { RESONANCE_WEIGHTS } from '../../shared/resonance';
import { buildPairResearchDraft, type ResearchCaseDraft } from '../../utils/researchCase';

interface CrossEventNexusPanelProps {
  articles: NewsArticle[];
  crossEvent?: CrossEventSnapshot;
  onSelectArticleTitle?: (title: string) => void;
  onOpenArticleById?: (articleId: string) => void;
  /** 把这对共现候选连同两篇文章、信源和时间范围带进研究空间 */
  onStartResearch?: (draft: ResearchCaseDraft) => void;
}

export const CrossEventNexusPanel: React.FC<CrossEventNexusPanelProps> = ({
  articles,
  crossEvent,
  onSelectArticleTitle,
  onOpenArticleById,
  onStartResearch,
}) => {
  const [isCustomMode, setIsCustomMode] = useState(false);
  const [customArticleIdA, setCustomArticleIdA] = useState<string>('');
  const [customArticleIdB, setCustomArticleIdB] = useState<string>('');
  const [selectedPairKey, setSelectedPairKey] = useState<string>('');

  const topPairs = useMemo(
    () => crossEvent?.pairs ?? deriveCrossEventTop(articles).pairs,
    [articles, crossEvent],
  );

  const customPair = useMemo(() => {
    const a = articles.find((x) => x.id === customArticleIdA);
    const b = articles.find((x) => x.id === customArticleIdB);
    if (!a || !b || a.id === b.id) return null;
    return analyzePair(a, b);
  }, [articles, customArticleIdA, customArticleIdB]);

  const activePair =
    (isCustomMode ? customPair : topPairs.find((p) => p.id === selectedPairKey)) || null;

  const renderArticleCard = (art: NewsArticle) => (
    <div
      key={art.id}
      onClick={() => onSelectArticleTitle && onSelectArticleTitle(art.title)}
      className="p-3.5 bg-stone-50 border border-stone-200 hover:border-stone-400 rounded-xl cursor-pointer transition-all space-y-1"
    >
      <div className="flex items-center justify-between text-[10px]">
        <span className="font-serif font-bold text-[#E3120B]">{art.category}</span>
        <EvidenceBadge article={art} corpus={articles} compact />
      </div>
      <h5 className="text-xs font-serif font-bold text-stone-900 line-clamp-2">{art.title}</h5>
    </div>
  );

  return (
    <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 sm:p-8 shadow-md space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 pb-4">
        <div className="space-y-1">
          <div className="flex items-center space-x-2 text-[#E3120B] text-xs font-serif font-bold uppercase tracking-wider">
            <GitMerge className="w-4 h-4" />
            <span>跨主题共现与关联候选 · 语料信号交汇雷达 (Cross-Event Nexus)</span>
          </div>
          <h3 className="text-xl sm:text-2xl font-serif font-black text-stone-950">
            跨主题共现与关联候选
          </h3>
          <p className="text-[11px] leading-relaxed text-stone-500">
            这里回答的是「哪些主题在语料里同时出现」，不是「谁导致了谁」。每条候选都要先核验机制与信源，再进入研究。
          </p>
          <MethodBadge methodId="title_similarity" />
          <p className="text-xs text-stone-600">
            基于<strong>当前运行时语料（{crossEvent?.corpusSize ?? articles.length} 篇）</strong>计算共享标签、文本重叠和深层字段覆盖。共振分是加权统计，不是因果强度。
            {crossEvent ? `自动发现来自服务端快照（参与比对 ${crossEvent.poolSize} 篇）。自由双事件对比在本机按同一公式计算。` : '自动发现按本机已加载语料计算。'}
          </p>
        </div>

        <div className="flex items-center bg-stone-100 p-1 rounded-xl border border-stone-300 shrink-0">
          <button
            onClick={() => setIsCustomMode(false)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-serif font-bold transition-all ${
              !isCustomMode ? 'bg-stone-900 text-white shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            语料自动发现 TOP
          </button>
          <button
            onClick={() => setIsCustomMode(true)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-serif font-bold flex items-center space-x-1.5 transition-all ${
              isCustomMode ? 'bg-[#E3120B] text-white shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>自由双事件对比</span>
          </button>
        </div>
      </div>

      {/* Mode 1: auto-discovered top pairs */}
      {!isCustomMode && (
        <div className="space-y-2">
          <div className="text-xs font-serif font-bold text-stone-600 flex items-center space-x-1.5">
            <Radio className="w-4 h-4 text-emerald-600" />
            <span>按语料信号自动发现的共现候选（共振分=共享标签×30% + 文本相似×40% + 深层字段×15% + 同分类×10%）</span>
          </div>
          {topPairs.length > 0 ? (
            <div className="space-y-2">
              {topPairs.map((p) => {
                const isSelected = p.id === selectedPairKey;
                return (
                  <button
                    key={p.id}
                    onClick={() => setSelectedPairKey(p.id)}
                    className={`w-full p-3.5 rounded-xl border-2 text-left transition-all ${
                      isSelected
                        ? 'border-[#E3120B] bg-[#FAF8F5] shadow-xs'
                        : 'border-stone-200 hover:border-stone-400 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="font-mono px-2 py-0.5 rounded bg-red-100 text-red-700 font-bold">
                        {p.resonanceLevel}
                      </span>
                      <span className="font-mono font-bold text-amber-700">
                        共振分 {p.resonanceScore}/100
                      </span>
                    </div>
                    <div className="text-sm font-serif font-bold text-stone-950 leading-snug">{p.title}</div>
                    <div className="mt-1 text-[11px] text-stone-500 line-clamp-1">
                      交汇信号：{p.signal.sharedTags.length > 0
                        ? p.signal.sharedTags.join('、')
                        : `文本相似度 ${Math.round(p.signal.contentSimilarity * 100)}%`}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="py-6 text-center text-stone-400 text-xs">
              当前语料未发现足够的跨篇重叠信号（可先摄取更多信源或刷新语料）。
            </div>
          )}
        </div>
      )}

      {/* Mode 2: custom pair */}
      {isCustomMode && (
        <div className="bg-stone-50 border-2 border-stone-300 rounded-xl p-4 space-y-4">
          <div className="text-xs font-serif font-bold text-stone-800">
            选择两篇新闻做信号比对（结果即时计算）
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-mono text-stone-600">
                <span className="w-2 h-2 rounded-full bg-blue-600 inline-block mr-1" />
                事件 A
              </label>
              <select
                value={customArticleIdA}
                onChange={(e) => setCustomArticleIdA(e.target.value)}
                className="w-full text-xs font-serif p-2.5 bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-hidden focus:border-stone-900"
              >
                <option value="">请选择…</option>
                {articles.map((art) => (
                  <option key={art.id} value={art.id} disabled={art.id === customArticleIdB}>
                    [{art.isExternal ? '外部' : '深度'}] {art.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-mono text-stone-600">
                <span className="w-2 h-2 rounded-full bg-red-600 inline-block mr-1" />
                事件 B
              </label>
              <select
                value={customArticleIdB}
                onChange={(e) => setCustomArticleIdB(e.target.value)}
                className="w-full text-xs font-serif p-2.5 bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-hidden focus:border-stone-900"
              >
                <option value="">请选择…</option>
                {articles.map((art) => (
                  <option key={art.id} value={art.id} disabled={art.id === customArticleIdA}>
                    [{art.isExternal ? '外部' : '深度'}] {art.title}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Detail */}
      {activePair ? (
        <div className="space-y-6 pt-2">
          <div className="bg-stone-900 text-stone-100 rounded-xl p-5 border border-stone-950 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-800 pb-3">
              <div className="flex items-center space-x-2">
                <span className="px-2 py-0.5 bg-red-600 text-white text-[11px] font-bold rounded font-mono">
                  {activePair.resonanceLevel}
                </span>
                <span className="text-sm sm:text-base font-serif font-bold text-white">
                  {activePair.hiddenNexusTheme}
                </span>
              </div>
              <div className="flex items-center space-x-2 shrink-0">
                <span className="text-xs text-stone-400 font-mono">共振分（信号重叠算法）</span>
                <span className="text-lg font-mono font-black text-amber-400">{activePair.resonanceScore} / 100</span>
              </div>
            </div>

            <div className="flex items-start space-x-2 text-xs sm:text-sm text-stone-300">
              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{activePair.sharedBottleneck}</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px] font-mono">
              <div className="p-2.5 bg-stone-800 rounded-lg">
                <div className="text-stone-400">共享标签</div>
                <div className="text-amber-300 font-bold">{activePair.signal.sharedTags.length}</div>
              </div>
              <div className="p-2.5 bg-stone-800 rounded-lg">
                <div className="text-stone-400">文本相似度</div>
                <div className="text-amber-300 font-bold">{Math.round(activePair.signal.contentSimilarity * 100)}%</div>
              </div>
              <div className="p-2.5 bg-stone-800 rounded-lg">
                <div className="text-stone-400">双方含深层字段</div>
                <div className="text-amber-300 font-bold">{activePair.signal.bothDeep ? '是' : '否'}</div>
              </div>
              <div className="p-2.5 bg-stone-800 rounded-lg">
                <div className="text-stone-400">来源</div>
                <div className="text-stone-200 font-bold truncate" title={activePair.signal.sources.join(' × ')}>
                  {activePair.signal.sources[0]} × {activePair.signal.sources[1]}
                </div>
              </div>
            </div>

            {/* 共振分拆解：各项得分与满分，合计四舍五入后即上方总分（权重定义见 src/shared/resonance.ts） */}
            <div className="pt-2 border-t border-stone-700/60">
              <div className="text-[10px] text-stone-400 font-mono mb-1.5">
                共振分拆解（合计 {activePair.resonanceScore}/100；加权统计量，非因果强度）
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-mono">
                {[
                  { label: '共享标签', value: activePair.resonanceBreakdown.tag, max: RESONANCE_WEIGHTS.tag },
                  { label: '文本相似', value: activePair.resonanceBreakdown.content, max: RESONANCE_WEIGHTS.content },
                  { label: '深层字段', value: activePair.resonanceBreakdown.deep, max: RESONANCE_WEIGHTS.deep },
                  { label: '同分类', value: activePair.resonanceBreakdown.category, max: RESONANCE_WEIGHTS.sameCategory },
                ].map((item) => (
                  <div key={item.label} className="p-2 bg-stone-800/70 rounded-lg space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-stone-400">{item.label}</span>
                      <span className="text-amber-300 font-bold">
                        {Math.round(item.value * 10) / 10}/{item.max}
                      </span>
                    </div>
                    <div className="h-1 bg-stone-700 rounded overflow-hidden">
                      <div
                        className="h-full bg-amber-400/80"
                        style={{ width: `${item.max > 0 ? Math.min(100, (item.value / item.max) * 100) : 0}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          {/* 研究判断三件事：为什么出现 / 还缺什么 / 下一步，全部由真实字段拼出 */}
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">为什么出现</div>
              <p className="mt-1 text-[12px] leading-relaxed text-stone-800">
                两篇报道
                {activePair.signal.sharedTags.length > 0
                  ? `共享标签「${activePair.signal.sharedTags.join('、')}」`
                  : '主题相近'}
                ，文本相似度 {Math.round(activePair.signal.contentSimilarity * 100)}%
                {activePair.signal.bothDeep ? '，双方都有深层字段' : ''}
                {activePair.resonanceBreakdown.category > 0 ? '，属于同一分类' : ''}。
                合计 {activePair.resonanceScore} 分，是加权统计，不代表现实因果。
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-amber-700">还缺什么</div>
              <p className="mt-1 text-[12px] leading-relaxed text-amber-950">
                还没核验两件事是否有同一主体、同一时间点或机制联系；目前
                {new Set(activePair.signal.sources.filter(Boolean)).size} 个独立信源。
                要从「主题相近」走到「现实变化」，还缺原文细节和第二来源。
              </p>
            </div>
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-sky-700">下一步</div>
              <p className="mt-1 text-[12px] leading-relaxed text-sky-950">
                先打开两篇原文找共同主体与时间线；若确实指向同一变化，再写成一条可结算的判断，并约定什么信号会推翻它。
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <SignalFeedbackBar signalKey={`pair:${activePair.id}`} />
            {onStartResearch && (
              <button
                type="button"
                onClick={() => onStartResearch(buildPairResearchDraft(activePair, articles))}
                className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-serif font-bold text-emerald-900 hover:bg-emerald-100 sm:self-auto"
                title="把这对候选、两篇文章、信源和时间范围带进研究空间"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                开始研究这对候选
              </button>
            )}
          </div>

          <div className="space-y-3">
            <div className="text-xs font-serif font-bold text-stone-600 uppercase tracking-wider flex items-center space-x-1.5">
              <Layers className="w-4 h-4 text-stone-500" />
              <span>比对链路</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {activePair.synergyChain.map((s, idx) => (
                <div key={idx} className="p-3.5 bg-stone-50 border border-stone-200 rounded-xl space-y-1.5">
                  <span className="text-[11px] font-mono font-bold text-[#E3120B]">{s.step}</span>
                  <div className="text-xs font-serif font-bold text-stone-900 line-clamp-2">{s.sourceArticle}</div>
                  <p className="text-[11px] text-stone-600 line-clamp-3 leading-relaxed">{s.mechanism}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Verdict */}
          <div className="p-4 bg-stone-900 rounded-xl space-y-3">
            <div className="text-xs font-serif font-bold text-amber-300 flex items-center space-x-1.5">
              <Sparkles className="w-4 h-4" />
              <span>自动信号比对结论（可复核，非因果断言）</span>
            </div>
            <p className="text-xs text-stone-200 leading-relaxed">{activePair.aiJointVerdict}</p>
            <p className="text-[11px] text-stone-400 border-t border-stone-800 pt-2">{activePair.recommendedAction}</p>
          </div>

          {/* Involved articles */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activePair.articleIds.map((id) => {
              const art = articles.find((x) => x.id === id);
              return art ? renderArticleCard(art) : null;
            })}
          </div>
        </div>
      ) : (
        <div className="py-8 text-center text-stone-400 text-xs">
          {isCustomMode
            ? '选择事件 A 与事件 B 后即时计算信号比对。'
            : '点击上方“语料自动发现”组合，或切换到“自由双事件对比”。'}
        </div>
      )}
    </div>
  );
};

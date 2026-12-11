import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Clock,
  Flame,
  HelpCircle,
  Layers,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
  Sliders,
  TrendingDown,
  Zap,
} from 'lucide-react';
import type { NewsArticle } from '../../types';
import { matchScenarioEvidence } from '../../utils/scenarioEvidence';
import { sourceGroupInfo, sourceGroupKey } from '../../utils/sourceGrouping';
import { MethodBadge } from '../common/MethodBadge';
import { EditorialNotice } from '../common/EditorialNotice';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

interface SupplyChainStressSimulatorProps {
  articles?: NewsArticle[];
  onSelectArticleTitle?: (title: string) => void;
  onOpenArticleById?: (articleId: string) => void;
  onAssumptionChanged?: (scenarioId: string) => void;
  onEvidenceOpened?: (articleId: string) => void;
}

interface ChokepointScenario {
  id: string;
  name: string;
  category: string;
  originRegion: string;
  defaultDependencyShare: number;
  defaultBufferDays: number;
  corpusKeywords: string[];
  keyAffectedIndustries: string[];
  substitutes: Array<{
    name: string;
    source: string;
    readiness: '已量产可替代' | '在测验证中' | '早期研发未就绪';
    capacityShare: number;
    leadTimeMonths: number;
  }>;
  emergencyMeasures: string[];
}

// 这些是情景模板的默认假设，不是实时供应链数据；用户可以在页内覆盖份额和缓冲天数。
const CHOKEPOINT_SCENARIOS: ChokepointScenario[] = [
  {
    id: 'cowos_packaging',
    name: '先进封测 CoWoS / 晶圆级封装产能',
    category: '算力芯片与半导体',
    originRegion: '亚太 / 中国台湾',
    defaultDependencyShare: 88,
    defaultBufferDays: 45,
    corpusKeywords: ['CoWoS', '先进封装', '晶圆级封装', 'Chiplet', '台积电'],
    keyAffectedIndustries: ['AI 大模型训练卡', '数据中心加速器', '自动驾驶旗舰 SoC'],
    substitutes: [
      { name: 'Intel EMIB 2.5D 封装方案', source: '美国 / 欧洲', readiness: '在测验证中', capacityShare: 18, leadTimeMonths: 6 },
      { name: '国内长电 / 通富微电 2.5D 先进封测线', source: '中国大陆', readiness: '在测验证中', capacityShare: 24, leadTimeMonths: 4 },
      { name: 'Samsung I-Cube 封装方案', source: '韩国', readiness: '已量产可替代', capacityShare: 15, leadTimeMonths: 3 },
    ],
    emergencyMeasures: [
      '盘点未来一个季度的关键料号与在途订单，明确可替换和不可替换的 SKU。',
      '向候选第二供应商发出小批量验证请求，记录良率、交期与报价，不用口头承诺替代验证。',
      '把替代方案的切换成本、验证周期和停机风险写进应急决策，而不是只看名义产能。',
    ],
  },
  {
    id: 'hbm3e_memory',
    name: 'HBM3e / 超高带宽堆叠显存',
    category: '存储与核心元器件',
    originRegion: '韩国 / 日本',
    defaultDependencyShare: 92,
    defaultBufferDays: 60,
    corpusKeywords: ['HBM', '高带宽内存', '显存', '存储芯片'],
    keyAffectedIndustries: ['高性能 GPU / TPU', 'AI 边缘计算模组', '高带宽网络交换机'],
    substitutes: [
      { name: 'LPDDR5X 多通道高密度并行方案', source: '国内 / 全球', readiness: '已量产可替代', capacityShare: 35, leadTimeMonths: 2 },
      { name: '长鑫存储下一代高带宽堆叠原型', source: '中国大陆', readiness: '早期研发未就绪', capacityShare: 10, leadTimeMonths: 12 },
      { name: '美光 HBM3e 第二供应商扩产线', source: '美国 / 新加坡', readiness: '在测验证中', capacityShare: 25, leadTimeMonths: 5 },
    ],
    emergencyMeasures: [
      '按任务优先级拆分推理集群，先保核心客户和不可延迟工作负载。',
      '让算法团队测量 KV Cache 压缩、批处理与量化对真实延迟和准确率的影响。',
      '把库存、在途和在测替代料分开记录，避免把未产能化的样品计入可用供给。',
    ],
  },
  {
    id: 'solid_electrolyte',
    name: '硫化物固态电解质关键原材料',
    category: '新能源与高端材料',
    originRegion: '日本 / 德国',
    defaultDependencyShare: 75,
    defaultBufferDays: 90,
    corpusKeywords: ['固态电池', '固态电解质', '硫化锂', '半固态'],
    keyAffectedIndustries: ['全固态动力电池', 'eVTOL 航空电池', '极寒特种储能'],
    substitutes: [
      { name: '氧化物固态 / 聚合物复合电解质体系', source: '中国大陆', readiness: '已量产可替代', capacityShare: 60, leadTimeMonths: 1 },
      { name: '国内自研硫化锂中试提纯线', source: '中国大陆', readiness: '在测验证中', capacityShare: 30, leadTimeMonths: 4 },
    ],
    emergencyMeasures: [
      '把半固态过渡方案与全固态目标方案分开评估，记录各自的能量密度与量产门槛。',
      '向潜在上游伙伴索取纯度、杂质、批次稳定性和交付证据，不把研发合作当作现货供应。',
      '先确定不可替代的极寒或航空场景，再决定是否把有限材料集中到高价值产品。',
    ],
  },
  {
    id: 'photoresist_euv',
    name: 'EUV / ArFi 高端光刻胶与感光引发剂',
    category: '半导体制造材料',
    originRegion: '日本',
    defaultDependencyShare: 82,
    defaultBufferDays: 35,
    corpusKeywords: ['光刻胶', 'EUV', 'ArFi', '晶圆'],
    keyAffectedIndustries: ['7nm 及以下先进制程晶圆代工', '先进制程存储芯片'],
    substitutes: [
      { name: '国内 ArFi 光刻胶认证批次', source: '中国大陆', readiness: '在测验证中', capacityShare: 32, leadTimeMonths: 3 },
      { name: '欧洲特种配方光刻胶', source: '德国', readiness: '已量产可替代', capacityShare: 20, leadTimeMonths: 4 },
    ],
    emergencyMeasures: [
      '核对库存的温湿度、批次有效期和产线认证状态，避免把实验室样品当作量产库存。',
      '与晶圆厂明确替代胶上机验证的批次、良率门槛和失败回退流程。',
      '按产品优先级评估延迟流片与切换供应商的成本，记录可接受的最长停线时间。',
    ],
  },
  {
    id: 'heavy_rare_earth',
    name: '高纯镝 / 铽重稀土与烧结钕铁硼',
    category: '高端制造与电机材料',
    originRegion: '中国大陆',
    defaultDependencyShare: 94,
    defaultBufferDays: 120,
    corpusKeywords: ['稀土', '钕铁硼', '永磁', '镝', '铽'],
    keyAffectedIndustries: ['人形机器人关节电机', '高性能新能源驱动电机', '风电永磁发电机'],
    substitutes: [
      { name: '无重稀土晶界扩散技术钕铁硼', source: '中国 / 日本', readiness: '已量产可替代', capacityShare: 55, leadTimeMonths: 2 },
      { name: '铁氧体辅助同步磁阻电机方案', source: '欧洲 / 北美', readiness: '已量产可替代', capacityShare: 25, leadTimeMonths: 6 },
    ],
    emergencyMeasures: [
      '核对电机磁路是否真的需要重稀土，先做减量和结构替代的工程验证。',
      '建立废旧永磁材料的回收来源、分离工艺和二次提纯质量记录。',
      '为关键产品记录替代电机方案对效率、体积、重量和成本的影响。',
    ],
  },
];

export const SupplyChainStressSimulator: React.FC<SupplyChainStressSimulatorProps> = ({
  articles = [],
  onSelectArticleTitle,
  onOpenArticleById,
  onAssumptionChanged,
  onEvidenceOpened,
}) => {
  const [selectedScenarioId, setSelectedScenarioId] = useState(CHOKEPOINT_SCENARIOS[0].id);
  const [dependencyShare, setDependencyShare] = useState(CHOKEPOINT_SCENARIOS[0].defaultDependencyShare);
  const [bufferDays, setBufferDays] = useState(CHOKEPOINT_SCENARIOS[0].defaultBufferDays);
  const [durationDays, setDurationDays] = useState(90);
  const [severityLevel, setSeverityLevel] = useState<'partial' | 'strict' | 'total'>('strict');
  const usedScenarioRef = useRef(new Set<string>());

  const activeScenario = useMemo(
    () => CHOKEPOINT_SCENARIOS.find((scenario) => scenario.id === selectedScenarioId) || CHOKEPOINT_SCENARIOS[0],
    [selectedScenarioId]
  );

  useEffect(() => {
    setDependencyShare(activeScenario.defaultDependencyShare);
    setBufferDays(activeScenario.defaultBufferDays);
  }, [activeScenario]);

  const evidence = useMemo(
    () => matchScenarioEvidence(articles, activeScenario.corpusKeywords),
    [articles, activeScenario]
  );
  const evidenceSources = useMemo(() => {
    const groups = new Map<string, { label: string; count: number }>();
    for (const hit of evidence) {
      const key = sourceGroupKey(hit.article.sourceName, hit.article.sourceUrl);
      const info = sourceGroupInfo(hit.article.sourceName, hit.article.sourceUrl);
      const current = groups.get(key) || { label: info.label, count: 0 };
      groups.set(key, { ...current, count: current.count + 1 });
    }
    return Array.from(groups.values());
  }, [evidence]);

  const simulationResults = useMemo(() => {
    const severityFactor = severityLevel === 'partial' ? 0.35 : severityLevel === 'strict' ? 0.7 : 1;
    const effectiveCut = dependencyShare * severityFactor;
    const retainedSupply = Math.max(0, 100 - effectiveCut);
    const replacementCapacity = Math.min(100, activeScenario.substitutes.reduce((sum, item) => sum + item.capacityShare, 0));
    const bufferDaysRemaining = Math.max(0, Math.round(bufferDays * (1 - effectiveCut / 100)));
    const peakGap = Math.max(0, Math.round(100 - retainedSupply - replacementCapacity));
    const steps = 6;
    const timeline = Array.from({ length: steps + 1 }, (_, index) => {
      const day = Math.round((durationDays / steps) * index);
      const replacementRamp = Math.min(1, day / Math.max(1, durationDays));
      const bufferSupport = effectiveCut * Math.max(0, 1 - day / Math.max(1, bufferDaysRemaining));
      const coverage = Math.min(100, retainedSupply + replacementCapacity * replacementRamp + bufferSupport);
      return {
        day: `T+${day}D`,
        coverage: Math.round(coverage),
        gap: Math.max(0, Math.round(100 - coverage)),
      };
    });

    return {
      effectiveCut,
      retainedSupply,
      replacementCapacity,
      bufferDaysRemaining,
      peakGap,
      timeline,
    };
  }, [activeScenario, bufferDays, dependencyShare, durationDays, severityLevel]);

  const resetAssumptions = () => {
    setDependencyShare(activeScenario.defaultDependencyShare);
    setBufferDays(activeScenario.defaultBufferDays);
  };
  const notifyScenarioUsed = () => {
    if (usedScenarioRef.current.has(activeScenario.id)) return;
    usedScenarioRef.current.add(activeScenario.id);
    onAssumptionChanged?.(activeScenario.id);
  };
  const openArticle = (article: NewsArticle) => {
    onEvidenceOpened?.(article.id);
    if (onOpenArticleById) onOpenArticleById(article.id);
    else onSelectArticleTitle?.(article.title);
  };

  return (
    <div className="space-y-6 rounded-2xl border-2 border-stone-900 bg-white p-5 font-sans shadow-sm sm:p-7">
      <div className="flex flex-col justify-between gap-3 border-b-2 border-stone-900 pb-4 lg:flex-row lg:items-start">
        <div className="max-w-3xl space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-rose-600 p-1.5 text-white">
              <ShieldAlert className="h-5 w-5" />
            </span>
            <h2 className="font-serif text-lg font-black text-stone-950 sm:text-xl">供应链断供情景推演</h2>
            <MethodBadge methodId="editorial_template" compact />
          </div>
          <p className="text-xs leading-relaxed text-stone-600">
            用一个可修改的情景区间，检查依赖份额、库存缓冲和替代覆盖之间的关系；它不是实时供应链监测。
          </p>
          <EditorialNotice title="默认值是情景假设">
            依赖份额、库存缓冲和替代产能均是可编辑的示例输入。推演结果只反映这组假设，不代表真实厂商产能、订单或风险评级。
          </EditorialNotice>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-[10px] font-mono font-bold text-rose-800">
          情景模板 · 非实时数据
        </div>
      </div>

      <section className={`rounded-xl border px-3.5 py-3 ${
        evidence.length > 0 ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-200 bg-amber-50/70'
      }`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`text-[11px] font-serif font-bold ${evidence.length > 0 ? 'text-emerald-900' : 'text-amber-900'}`}>
            {evidence.length > 0
              ? `当前近窗语料命中 ${evidence.length} 篇，可作为情景背景核对`
              : '当前近窗语料未命中该情景，以下只作为流程演练'}
          </span>
          <span className="font-mono text-[10px] text-stone-500">模板 × 近窗语料</span>
        </div>
        {evidence.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {evidence.slice(0, 3).map((hit) => (
              <button
                key={hit.article.id}
                type="button"
                onClick={() => openArticle(hit.article)}
                className="inline-flex max-w-full items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-1 text-left text-[10px] font-serif font-bold text-emerald-950 hover:border-emerald-700"
              >
                <ArrowRight className="h-3 w-3 shrink-0" />
                <span className="truncate">{hit.article.title}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-[10px] text-amber-800">
            未命中不代表供应链没有风险；请用外部采购、库存或供应商数据替换默认假设。
          </p>
        )}
        {evidence.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[9px] text-stone-500">
            <span>命中词：</span>
            {Array.from(new Set(evidence.flatMap((hit) => hit.matchedTerms))).slice(0, 8).map((term) => (
              <span key={term} className="rounded bg-white px-1.5 py-0.5 ring-1 ring-stone-200">{term}</span>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <section className="space-y-3 xl:col-span-5">
          <label className="flex items-center gap-1.5 font-serif text-xs font-bold text-stone-800">
            <Layers className="h-4 w-4 text-stone-700" /> 1. 选择卡脖子情景
          </label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
            {CHOKEPOINT_SCENARIOS.map((scenario) => (
              <button
                key={scenario.id}
                type="button"
                onClick={() => {
                  setSelectedScenarioId(scenario.id);
                  if (!usedScenarioRef.current.has(scenario.id)) {
                    usedScenarioRef.current.add(scenario.id);
                    onAssumptionChanged?.(scenario.id);
                  }
                }}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  scenario.id === activeScenario.id
                    ? 'border-rose-600 bg-rose-50 ring-2 ring-rose-100'
                    : 'border-stone-200 bg-stone-50 hover:border-stone-400 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-stone-500">
                  <span>{scenario.category}</span>
                  <span>{scenario.originRegion}</span>
                </div>
                <div className="mt-1 font-serif text-xs font-bold text-stone-950">{scenario.name}</div>
                <div className="mt-1 font-mono text-[10px] text-stone-500">
                  默认依赖 {scenario.defaultDependencyShare}% · 缓冲 {scenario.defaultBufferDays} 天
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-4 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 font-serif text-xs font-bold text-stone-800">
              <Sliders className="h-4 w-4 text-stone-700" /> 2. 修改情景假设
            </label>
            <button
              type="button"
              onClick={resetAssumptions}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-stone-50 px-2.5 py-1 text-[10px] font-serif font-bold text-stone-600 hover:bg-white"
            >
              <RefreshCw className="h-3 w-3" /> 恢复模板默认值
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 rounded-xl border border-stone-300 bg-stone-50 p-4 sm:grid-cols-2">
            <label className="space-y-2 text-xs text-stone-700">
              <span className="flex items-center justify-between gap-2 font-serif font-bold">
                <span>对单一来源的依赖份额</span>
                <strong className="font-mono text-stone-950">{dependencyShare}%</strong>
              </span>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={dependencyShare}
                onChange={(event) => {
                  notifyScenarioUsed();
                  setDependencyShare(Number(event.target.value));
                }}
                className="w-full accent-rose-600"
              />
              <span className="block text-[10px] leading-relaxed text-stone-500">来自采购、BOM 或供应商清单的真实占比应覆盖此默认值。</span>
            </label>

            <label className="space-y-2 text-xs text-stone-700">
              <span className="flex items-center justify-between gap-2 font-serif font-bold">
                <span>当前安全库存缓冲</span>
                <strong className="font-mono text-stone-950">{bufferDays} 天</strong>
              </span>
              <input
                type="range"
                min="0"
                max="365"
                step="5"
                value={bufferDays}
                onChange={(event) => {
                  notifyScenarioUsed();
                  setBufferDays(Number(event.target.value));
                }}
                className="w-full accent-rose-600"
              />
              <span className="block text-[10px] leading-relaxed text-stone-500">按可用库存和消耗速度估算；未在途、未验收库存不要计入。</span>
            </label>
          </div>

          <div className="space-y-3">
            <div className="text-[11px] font-mono text-stone-500">3. 选择冲击强度与持续周期</div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'partial' as const, label: '局部缩减', detail: '约 35% 削减' },
                { id: 'strict' as const, label: '许可证管制', detail: '约 70% 削减' },
                { id: 'total' as const, label: '全面断供', detail: '100% 削减' },
              ].map((level) => (
                <button
                  key={level.id}
                  type="button"
                  onClick={() => {
                    notifyScenarioUsed();
                    setSeverityLevel(level.id);
                  }}
                  className={`rounded-lg border p-2 text-left transition-colors ${
                    severityLevel === level.id
                      ? 'border-stone-900 bg-stone-900 text-white'
                      : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <div className="font-serif text-xs font-bold">{level.label}</div>
                  <div className={`mt-0.5 text-[10px] ${severityLevel === level.id ? 'text-stone-300' : 'text-stone-500'}`}>{level.detail}</div>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] text-stone-500">持续周期</span>
              {[30, 90, 180, 360].map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => {
                    notifyScenarioUsed();
                    setDurationDays(days);
                  }}
                  className={`rounded-md px-3 py-1 font-mono text-xs font-bold transition-colors ${
                    durationDays === days ? 'bg-rose-600 text-white' : 'border border-stone-200 bg-white text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  {days} 天
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
          <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-amber-800">
            <span>缓冲耗尽前可用时间</span>
            <Clock className="h-4 w-4 text-amber-700" />
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="font-mono text-3xl font-black text-stone-950">{simulationResults.bufferDaysRemaining}</span>
            <span className="text-xs text-stone-500">天</span>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-stone-600">按当前依赖份额与冲击强度折算，非真实断料日期。</p>
        </div>

        <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4">
          <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-rose-800">
            <span>峰值供需缺口</span>
            <TrendingDown className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="font-mono text-3xl font-black text-rose-700">{simulationResults.peakGap}%</span>
            <span className="text-xs text-rose-600">覆盖不足</span>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-rose-800">保留供给与替代覆盖都视为假设，尚未扣除重叠产能和验证失败。</p>
        </div>

        <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4">
          <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-sky-800">
            <span>假设替代覆盖上限</span>
            <PackageCheck className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="font-mono text-3xl font-black text-sky-700">{simulationResults.replacementCapacity}%</span>
            <span className="text-xs text-sky-600">名义上限</span>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-sky-800">来自下方模板份额相加；未验证的替代方案不能直接视为可用供给。</p>
        </div>
      </section>

      <section className="rounded-xl border-2 border-stone-800 bg-white p-4 sm:p-5">
        <div className="flex flex-col justify-between gap-2 border-b border-stone-200 pb-2 sm:flex-row sm:items-start">
          <div>
            <h3 className="flex items-center gap-1.5 font-serif text-sm font-black text-stone-950">
              <Activity className="h-4 w-4 text-rose-600" /> 供给覆盖与缺口演变
            </h3>
            <p className="mt-0.5 text-[10px] text-stone-500">绿色为情景覆盖率，红色为剩余缺口；曲线只使用上方可编辑假设。</p>
          </div>
          <span className="font-mono text-[10px] text-stone-500">
            有效削减 {Math.round(simulationResults.effectiveCut)}% · 保留供给 {Math.round(simulationResults.retainedSupply)}%
          </span>
        </div>
        <div className="mt-3 h-56 w-full select-none">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={simulationResults.timeline} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F5F5F4" />
              <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#78716C' }} axisLine={false} tickLine={false} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#78716C' }} axisLine={false} tickLine={false} />
              <Tooltip
                content={({ active, payload, label }) =>
                  active && payload && payload.length ? (
                    <div className="rounded-lg bg-stone-900 p-2.5 font-mono text-xs text-white shadow-lg">
                      <div className="border-b border-stone-700 pb-1 font-bold text-stone-200">{label}</div>
                      <div className="mt-1 text-emerald-400">供给覆盖: {payload[0]?.value}%</div>
                      <div className="text-rose-400">缺口: {payload[1]?.value}%</div>
                    </div>
                  ) : null
                }
              />
              <Area type="monotone" dataKey="coverage" stroke="#059669" fill="#10B981" fillOpacity={0.45} />
              <Area type="monotone" dataKey="gap" stroke="#E11D48" fill="#F43F5E" fillOpacity={0.35} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] leading-relaxed text-amber-900">
          <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            计算口径：有效削减 = 依赖份额 × 冲击强度；缓冲时间 = 原始缓冲 × (1 − 有效削减)；峰值缺口 = 100% − 保留供给 − 假设替代覆盖。这里没有概率、价格或供应商真实性判断。
          </span>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <section className="rounded-xl border border-stone-300 bg-stone-50 p-4 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2">
            <h3 className="flex items-center gap-1.5 font-serif text-sm font-black text-stone-950">
              <PackageCheck className="h-4 w-4 text-emerald-600" /> 替代方案假设表
            </h3>
            <span className="font-mono text-[10px] text-stone-500">{activeScenario.substitutes.length} 项</span>
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-stone-500">
            下表厂商、就绪度和份额是编辑情景示意，进入计算前请先核对；名义份额相加不等于可切换产能。
          </p>
          <div className="mt-3 space-y-2">
            {activeScenario.substitutes.map((substitute) => (
              <div key={substitute.name} className="rounded-lg border border-stone-200 bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="font-serif text-xs font-bold text-stone-950">{substitute.name}</span>
                  <span className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-bold ${
                    substitute.readiness === '已量产可替代'
                      ? 'bg-emerald-100 text-emerald-800'
                      : substitute.readiness === '在测验证中'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-stone-100 text-stone-600'
                  }`}>
                    {substitute.readiness}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-stone-500">
                  <span>产地：{substitute.source}</span>
                  <span>名义份额：{substitute.capacityShare}%</span>
                  <span>假设验证：{substitute.leadTimeMonths} 个月</span>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[10px] leading-relaxed text-amber-900">
            来源组命中：{evidenceSources.length > 0 ? evidenceSources.map((source) => `${source.label}×${source.count}`).join('、') : '当前没有语料来源'}。
          </div>
        </section>

        <section className="rounded-xl border-2 border-stone-800 bg-white p-4 xl:col-span-5">
          <h3 className="flex items-center gap-1.5 border-b border-stone-200 pb-2 font-serif text-sm font-black text-stone-950">
            <Zap className="h-4 w-4 text-amber-600" /> 应急行动检查清单
          </h3>
          <div className="mt-3 space-y-2.5">
            {activeScenario.emergencyMeasures.map((measure, index) => (
              <div key={measure} className="flex items-start gap-2 text-xs leading-relaxed text-stone-700">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-stone-900 font-mono text-[10px] font-bold text-white">
                  {index + 1}
                </span>
                <span>{measure}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-lg border border-stone-200 bg-stone-50 p-2.5 text-[10px] leading-relaxed text-stone-600">
            <div className="mb-1 flex items-center gap-1 font-serif font-bold text-stone-900">
              <Flame className="h-3 w-3 text-rose-600" /> 使用边界
            </div>
            关键受影响行业：{activeScenario.keyAffectedIndustries.join('、')}。这是待核对的影响范围，不是已确认的损失清单。
          </div>
        </section>
      </div>
    </div>
  );
};
